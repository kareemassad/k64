use crate::{chess::*, coach};
use anyhow::{Context, Result, bail, ensure};
use serde_json::{Value as V, json};
use shakmaty::{Chess, Position, san::SanPlus};
use std::{
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{Mutex, mpsc},
    time::{Duration, Instant},
};

/// Shared process for interactive work and quick reviews.
pub struct Pool {
    path: PathBuf,
    current: Mutex<Option<(Engine, Instant)>>,
}
impl Pool {
    pub fn new(path: PathBuf) -> Self {
        Self {
            path,
            current: Mutex::new(None),
        }
    }
    pub fn run<T>(&self, f: impl FnOnce(&mut Engine) -> Result<T>) -> Result<T> {
        let mut lock = self.current.lock().unwrap_or_else(|e| e.into_inner());
        if lock.is_none() {
            *lock = Some((Engine::new(&self.path)?, Instant::now()));
        }
        let (e, time) = lock.as_mut().unwrap();
        let r = f(e);
        *time = Instant::now();
        if r.is_err() {
            lock.take();
        }
        r
    }
    pub(super) fn run_batch<T>(
        &self,
        slot: &mut Option<Engine>,
        f: impl FnOnce(&mut Engine) -> Result<T>,
    ) -> Result<T> {
        if slot.is_none() {
            *slot = Some(Engine::with_hash(&self.path, 32)?);
        }
        f(slot.as_mut().unwrap())
    }
    pub fn expire(&self) {
        if let Ok(mut lock) = self.current.try_lock() {
            if lock
                .as_ref()
                .is_some_and(|(_, t)| t.elapsed() >= Duration::from_secs(20))
            {
                lock.take();
            }
        }
    }
    pub fn close(&self) {
        if let Ok(mut lock) = self.current.lock() {
            lock.take();
        }
    }
}
pub struct Engine {
    child: Child,
    lines: mpsc::Receiver<String>,
    threads: usize,
    multi: usize,
}
impl Drop for Engine {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
impl Engine {
    pub fn new(path: &Path) -> Result<Self> {
        Self::with_hash(path, 64)
    }
    fn with_hash(path: &Path, hash_mb: usize) -> Result<Self> {
        let mut cmd = Command::new(path);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000 | 0x00004000);
        }
        let mut child = cmd
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .context("Could not launch Stockfish 19")?;
        let output = child.stdout.take().unwrap();
        let (tx, lines) = mpsc::sync_channel(32);
        std::thread::spawn(move || {
            for line in BufReader::new(output).lines().map_while(Result::ok) {
                if tx.send(line).is_err() {
                    break;
                }
            }
        });
        let mut e = Self {
            child,
            lines,
            threads: 1,
            multi: 1,
        };
        e.send("uci")?;
        e.until("uciok")?;
        e.send(&format!("setoption name Hash value {hash_mb}"))?;
        e.ready()?;
        Ok(e)
    }
    fn send(&mut self, s: &str) -> Result<()> {
        writeln!(self.child.stdin.as_mut().unwrap(), "{s}")?;
        Ok(())
    }
    fn line(&self) -> Result<String> {
        Ok(self
            .lines
            .recv_timeout(Duration::from_secs(20))
            .context("Stockfish stopped responding")?)
    }
    fn until(&self, word: &str) -> Result<()> {
        while self.line()?.trim() != word {}
        Ok(())
    }
    fn ready(&mut self) -> Result<()> {
        self.send("isready")?;
        self.until("readyok")
    }
    pub fn configure(&mut self, coach: bool, multi: usize, clear: bool) -> Result<()> {
        let threads = if coach {
            1
        } else {
            (std::thread::available_parallelism()?.get() / 3).clamp(1, 3)
        };
        if threads != self.threads {
            self.send(&format!("setoption name Threads value {threads}"))?;
            self.threads = threads;
        }
        if multi != self.multi {
            self.send(&format!("setoption name MultiPV value {multi}"))?;
            self.multi = multi;
        }
        if clear {
            self.send("setoption name Clear Hash")?;
        }
        self.ready()
    }
    pub fn search(&mut self, pos: &History, nodes: u64) -> Result<Vec<V>> {
        self.search_with_limits(pos, &format!("go nodes {nodes}"), false, &|| false, None)
    }
    // Keep the game's history and warm hash. This is an optional, single-PV
    // inspection, independent of the paired searches used to grade moves.
    pub fn focus(
        &mut self,
        pos: &History,
        depth: usize,
        cancelled: &dyn Fn() -> bool,
        report: &dyn Fn(V),
    ) -> Result<V> {
        ensure!(
            crate::depth::DEPTHS.contains(&depth),
            "Invalid search depth"
        );
        self.configure(true, 1, false)?;
        let score = self
            .search_with_limits(
                pos,
                &format!("go depth {depth}"),
                true,
                cancelled,
                Some(report),
            )?
            .remove(0);
        ensure!(
            pos.terminal() || score["depth"].as_u64().unwrap_or(0) >= depth as u64,
            "Search ended before depth {depth}"
        );
        Ok(score)
    }
    fn search_with_limits(
        &mut self,
        pos: &History,
        limits: &str,
        exact_only: bool,
        cancelled: &dyn Fn() -> bool,
        report: Option<&dyn Fn(V)>,
    ) -> Result<Vec<V>> {
        let b = &pos.board;
        let sign = if b.turn().is_white() { 1 } else { -1 };
        if pos.terminal() {
            return Ok(vec![terminal_score(b)]);
        }
        self.send(&pos.command)?;
        self.send(limits)?;
        let mut lines = vec![None; self.multi];
        loop {
            let start_wait = Instant::now();
            let s = loop {
                ensure!(!cancelled(), "Search cancelled");
                match self.lines.recv_timeout(Duration::from_millis(100)) {
                    Ok(line) => break line,
                    Err(mpsc::RecvTimeoutError::Timeout)
                        if start_wait.elapsed()
                            < Duration::from_secs(if exact_only { 1800 } else { 90 }) =>
                    {
                        continue;
                    }
                    _ => bail!("Stockfish stopped responding"),
                }
            };
            if s.starts_with("bestmove") {
                break;
            }
            if !s.starts_with("info depth ") || !s.contains(" pv ") {
                continue;
            }
            if exact_only && (s.contains(" lowerbound ") || s.contains(" upperbound ")) {
                continue;
            }
            let p: Vec<_> = s.split_ascii_whitespace().collect();
            let index = |t: &str| p.iter().position(|x| *x == t).map(|i| i + 1);
            let val = |t: &str| {
                index(t)
                    .and_then(|i| p.get(i))
                    .and_then(|x| x.parse::<usize>().ok())
            };
            let (Some(i), Some(start)) = (index("score"), index("pv")) else {
                continue;
            };
            let rank = val("multipv").unwrap_or(1);
            if rank == 0 || rank > lines.len() || start == p.len() {
                continue;
            }
            let score = p[i + 1].parse::<i64>()? * sign;
            let mate = (p[i] == "mate").then_some(score);
            let cp = if mate.is_some() {
                score.signum() * (100000 - score.abs())
            } else {
                score
            };
            let pv: Vec<_> = p[start..].iter().take(12).map(|s| json!(s)).collect();
            let mut row = json!({"cp":cp,"mate":mate,"depth":val("depth"),"pv":pv});
            if let Some(report) = report {
                row["line"] = json!(variation(b, &pv)?);
                report(row.clone());
            }
            lines[rank - 1] = Some(row);
        }
        let mut results = vec![];
        for mut row in lines.into_iter().flatten() {
            row["line"] = json!(variation(b, row["pv"].as_array().unwrap())?);
            results.push(row);
        }
        ensure!(!results.is_empty(), "Stockfish gave no valid continuation");
        Ok(results)
    }
    pub fn eval(&mut self, p: &History, nodes: u64) -> Result<V> {
        Ok(self.search(p, nodes)?.remove(0))
    }
}
pub fn variation(board: &Chess, moves: &[V]) -> Result<String> {
    let mut b = board.clone();
    let mut words = Vec::new();
    for (i, u) in moves.iter().enumerate() {
        let m = parse(&b, u.as_str().context("Missing move")?)?;
        let san = SanPlus::from_move_and_play_unchecked(&mut b, m);
        let n = b.fullmoves().get();
        words.push(if b.turn().is_black() {
            format!("{n}. {san}")
        } else if i == 0 {
            format!("{}...{san}", n - 1)
        } else {
            san.to_string()
        });
    }
    Ok(words.join(" "))
}
#[derive(Clone)]
pub struct History {
    pub board: Chess,
    pub previous: Option<(Chess, shakmaty::Move)>,
    command: String,
    seen: Vec<String>,
}
impl History {
    pub fn at(rows: &[V], ply: usize) -> Result<Self> {
        ensure!(ply < rows.len(), "Position outside game");
        let b = position(rows[0]["fen"].as_str().context("Missing start position")?)?;
        let s = fen(&b);
        let mut pos = Self {
            board: b,
            previous: None,
            command: format!("position fen {s}"),
            seen: vec![key(&s).into()],
        };
        for r in rows.iter().take(ply + 1).skip(1) {
            pos.push(r["uci"].as_str().context("Missing move")?)?;
        }
        ensure!(
            fen(&pos.board) == rows[ply]["fen"],
            "Saved position does not match moves"
        );
        Ok(pos)
    }
    pub fn push(&mut self, s: &str) -> Result<()> {
        let m = parse(&self.board, s)?;
        if self.previous.is_none() {
            self.command.push_str(" moves")
        }
        self.command.push(' ');
        self.command.push_str(&uci(m));
        self.previous = Some((self.board.clone(), m));
        self.board.play_unchecked(m);
        if self.board.halfmoves() == 0 {
            self.seen.clear()
        }
        self.seen.push(key(&fen(&self.board)).into());
        Ok(())
    }
    pub fn terminal(&self) -> bool {
        self.board.is_game_over()
            || self.board.halfmoves() >= 150
            || self
                .seen
                .iter()
                .filter(|p| Some(*p) == self.seen.last())
                .count()
                >= 5
    }
}
fn loss(p: &V, r: &V, white: bool) -> f64 {
    let chance = |x: &V| 100. / (1. + (-x["cp"].as_f64().unwrap_or(0.) / 280.).exp());
    ((chance(p) - chance(r)) * if white { 1. } else { -1. }).max(0.)
}
pub fn review(
    sf: &mut Engine,
    rows: &mut [V],
    deep: bool,
    batch: bool,
    mut progress: impl FnMut(usize, bool) -> Result<()>,
) -> Result<()> {
    // A batch uses one thread per game. Reset once per game to make
    // results independent of the worker and its previous assignments.
    sf.configure(batch, 1, batch)?;
    let (nodes, verify) = if deep {
        (140000, 550000)
    } else {
        (14000, 105000)
    };
    let mut pos = History::at(rows, 0)?;
    let mut checked = vec![false; rows.len()];
    for (i, r) in rows.iter_mut().enumerate() {
        progress(i, false)?;
        if i > 0 {
            pos.push(r["uci"].as_str().context("Invalid move")?)?;
        }
        let obj = r.as_object_mut().context("Invalid row")?;
        obj.extend(sf.eval(&pos, nodes)?.as_object().unwrap().clone());
    }
    let mut pos = History::at(rows, 0)?;
    let mut at = 0;
    for i in 1..rows.len() {
        if loss(&rows[i - 1], &rows[i], rows[i]["white"] == true) < 5. {
            continue;
        }
        for j in [i - 1, i] {
            if checked[j] {
                continue;
            }
            progress(j, true)?;
            while at < j {
                at += 1;
                pos.push(rows[at]["uci"].as_str().unwrap())?;
            }
            // The first reply determines the training theme. Avoid thread races
            // and hash entries left by unrelated games during verification.
            sf.configure(true, 1, true)?;
            rows[j]
                .as_object_mut()
                .unwrap()
                .extend(sf.eval(&pos, verify)?.as_object().unwrap().clone());
            checked[j] = true;
        }
    }
    grade(rows, &checked)
}
fn grade(rows: &mut [V], checked: &[bool]) -> Result<()> {
    for i in 1..rows.len() {
        let (before, after) = rows.split_at_mut(i);
        let p = &before[i - 1];
        let r = &mut after[0];
        let obj = r.as_object_mut().context("Invalid row")?;
        obj.remove("theme");
        obj.remove("note");
        let best = p["pv"][0] == r["uci"];
        let drop = if best {
            0.
        } else {
            loss(p, r, r["white"] == true)
        };
        let grade = if best {
            "Best"
        } else if drop < 5. {
            "Good"
        } else if drop < 10. {
            "Inaccuracy"
        } else if drop < 20. {
            "Mistake"
        } else {
            "Blunder"
        };
        r["grade"] = json!(grade);
        r["drop"] = json!((drop * 100.).round() / 100.);
        r["checked"] = json!(checked[i - 1] && checked[i]);
        if drop >= 5. {
            let (theme, note) = coach::detail(p, r)?;
            r["theme"] = json!(theme);
            r["note"] = json!(note);
        }
    }
    Ok(())
}
fn terminal_score(b: &Chess) -> V {
    let sign = if b.turn().is_white() { 1 } else { -1 };
    let mate = b.is_checkmate();
    json!({"cp":if mate{-100000*sign}else{0},"pv":[],"line":"","depth":0,"mate":mate.then_some(0)})
}
// Stockfish sees both the starting FEN and every move. Include the whole UCI
// command so two identical diagrams with different repetition histories stay separate.
fn score_key(pos: &History) -> [u8; 32] {
    use sha2::{Digest, Sha256};
    Sha256::new()
        .chain_update(b"sf19-d32-single-v1\0")
        .chain_update(pos.command.as_bytes())
        .finalize()
        .into()
}

fn cached_score(db: &rusqlite::Connection, key: &[u8; 32], depth: usize) -> Result<Option<V>> {
    use rusqlite::OptionalExtension;
    let raw: Option<String> = db
        .prepare_cached("SELECT score FROM depth_scores WHERE prefix=?1 AND depth>=?2")?
        .query_row(rusqlite::params![key.as_slice(), depth as i64], |r| {
            r.get(0)
        })
        .optional()?;
    Ok(raw
        .and_then(|s| serde_json::from_str::<V>(&s).ok())
        .filter(|v| {
            v["depth"].as_u64().is_some_and(|n| n >= depth as u64)
                && v["cp"].is_i64()
                && v["pv"][0].is_string()
        }))
}

pub(super) fn checkpoint(db: &rusqlite::Connection, key: &[u8; 32], score: &V) -> Result<()> {
    db.prepare_cached(
        "INSERT INTO depth_scores(prefix,depth,score) VALUES(?1,?2,?3)
        ON CONFLICT(prefix) DO UPDATE SET depth=excluded.depth,score=excluded.score
        WHERE excluded.depth>=depth_scores.depth",
    )?
    .execute(rusqlite::params![
        key.as_slice(),
        score["depth"].as_i64().context("Missing depth")?,
        score.to_string()
    ])?;
    Ok(())
}

pub(super) type ScoreKey = [u8; 32];

// Retain one cursor per game. The queue sends a history only when a worker
// is free, so long games don't keep a copy of every prefix in memory.
pub(super) struct DepthReview {
    game: V,
    todo: std::collections::VecDeque<(usize, ScoreKey)>,
    waiting: std::collections::HashMap<ScoreKey, usize>,
    cursor: History,
    at: usize,
    pub cached: usize,
    pub total: usize,
}
impl DepthReview {
    pub fn prepare(db: &rusqlite::Connection, mut game: V, depth: usize) -> Result<Self> {
        let rows = game["data"].as_array_mut().context("Missing moves")?;
        let total = rows.len();
        let cursor = History::at(rows, 0)?;
        let mut pos = cursor.clone();
        let mut todo = std::collections::VecDeque::new();
        let mut waiting = std::collections::HashMap::new();
        let mut cached = 0;
        for (i, r) in rows.iter_mut().enumerate() {
            if i > 0 {
                pos.push(r["uci"].as_str().context("Invalid game move")?)?;
            }
            ensure!(fen(&pos.board) == r["fen"], "Position does not match game");
            let score = if pos.terminal() {
                terminal_score(&pos.board)
            } else {
                let key = score_key(&pos);
                let Some(score) = cached_score(db, &key, depth)? else {
                    todo.push_back((i, key));
                    waiting.insert(key, i);
                    continue;
                };
                cached += 1;
                score
            };
            r.as_object_mut()
                .context("Invalid row")?
                .extend(score.as_object().unwrap().clone());
        }
        Ok(Self {
            game,
            todo,
            waiting,
            cursor,
            at: 0,
            cached,
            total,
        })
    }

    pub fn needs(&self, key: &ScoreKey) -> bool {
        self.waiting.contains_key(key)
    }

    pub fn done(&self) -> usize {
        self.total - self.waiting.len()
    }

    pub fn next(&mut self) -> Result<Option<(ScoreKey, History)>> {
        while let Some((i, key)) = self.todo.pop_front() {
            if !self.waiting.contains_key(&key) {
                continue;
            }
            while self.at < i {
                self.at += 1;
                self.cursor.push(
                    self.game["data"][self.at]["uci"]
                        .as_str()
                        .context("Missing move")?,
                )?;
            }
            return Ok(Some((key, self.cursor.clone())));
        }
        Ok(None)
    }

    pub fn accept(&mut self, key: &ScoreKey, result: &V) -> Result<()> {
        if let Some(i) = self.waiting.remove(key) {
            self.game["data"][i]
                .as_object_mut()
                .context("Invalid row")?
                .extend(result.as_object().context("Invalid score")?.clone());
        }
        Ok(())
    }

    pub fn save(mut self, db: &mut rusqlite::Connection, depth: usize) -> Result<()> {
        ensure!(self.waiting.is_empty(), "Incomplete review");
        let rows = self.game["data"].as_array_mut().context("Missing moves")?;
        grade(rows, &vec![true; self.total])?;
        crate::db::save(db, &self.game, depth as i64)
    }
}

impl Pool {
    pub(super) fn depth_score(
        &self,
        slot: &mut Option<Engine>,
        pos: &History,
        depth: usize,
        stop: &dyn Fn() -> bool,
    ) -> Result<V> {
        if slot.is_none() {
            *slot = Some(Engine::with_hash(&self.path, 32)?);
        }
        let engine = slot.as_mut().unwrap();
        engine.configure(true, 1, true)?;
        let result = engine
            .search_with_limits(pos, &format!("go depth {depth}"), true, stop, None)?
            .remove(0);
        ensure!(
            result["depth"].as_u64().unwrap_or(0) >= depth as u64,
            "Stockfish ended before depth {depth}"
        );
        Ok(result)
    }
}
// Only unreviewed alternatives and explicit extensions need a fresh search.
// Cache the score by exact history, separately from fixed-depth reviews.
fn practice_score(db: &rusqlite::Connection, pool: &Pool, pos: &History) -> Result<V> {
    use rusqlite::OptionalExtension;
    use sha2::{Digest, Sha256};
    if pos.terminal() {
        return Ok(terminal_score(&pos.board));
    }
    let key = format!(
        "practice-sf19-64m-160k-v1-{:x}",
        Sha256::digest(pos.command.as_bytes())
    );
    let cached: Option<String> = db
        .query_row("SELECT data FROM coaching WHERE cache_key=?", [&key], |r| {
            r.get(0)
        })
        .optional()?;
    if let Some(raw) = cached {
        if let Ok(value) = serde_json::from_str::<V>(&raw) {
            if value["cp"].is_i64() && value["pv"][0].is_string() {
                return Ok(value);
            }
        }
    }
    let score = pool.run(|sf| {
        sf.configure(true, 1, true)?;
        sf.eval(pos, 160_000)
    })?;
    db.execute(
        "INSERT OR REPLACE INTO coaching(cache_key,data) VALUES(?,?)",
        rusqlite::params![key, score.to_string()],
    )?;
    Ok(score)
}

pub fn continuation(
    db: &rusqlite::Connection,
    pool: &Pool,
    mut pos: History,
    seed: &[V],
) -> Result<V> {
    const LIMIT: usize = 12;
    let start = fen(&pos.board);
    let mut line = Vec::new();
    let mut moves = seed.to_vec();
    while line.len() < LIMIT && !pos.terminal() {
        if moves.is_empty() {
            let score = practice_score(db, pool, &pos)?;
            moves = score["pv"].as_array().cloned().unwrap_or_default();
            if moves.is_empty() {
                break;
            }
        }
        for token in moves.drain(..) {
            if line.len() >= LIMIT || pos.terminal() {
                break;
            }
            pos.push(token.as_str().context("Missing move")?)?;
            line.push(token);
        }
    }
    preview(&start, &line)
}

pub fn answer(
    db: &rusqlite::Connection,
    pool: &Pool,
    rows: &[V],
    ply: usize,
    token: &str,
) -> Result<V> {
    if ply == 0 || ply >= rows.len() {
        bail!("Invalid drill")
    }
    let prior = &rows[ply - 1];
    let pos = History::at(rows, ply - 1)?;
    let Ok(m) = parse(&pos.board, token) else {
        return Ok(json!({"illegal":true}));
    };
    let best = prior["pv"][0].as_str().context("No answer")?;
    let mut result =
        json!({"correct":true,"san":SanPlus::from_move(pos.board.clone(),m).to_string()});
    let mut actual = pos.clone();
    actual.push(token)?;
    let played = &rows[ply];
    let (scored, drop) = if token == best {
        // The root score evaluates this exact line. Strip the move just made.
        let score = if actual.terminal() {
            terminal_score(&actual.board)
        } else {
            let tail = &prior["pv"].as_array().context("Missing answer line")?[1..];
            let mate = prior["mate"].as_i64().map(|n| {
                if (n > 0) == pos.board.turn().is_white() {
                    n - n.signum()
                } else {
                    n
                }
            });
            json!({"cp":prior["cp"],"mate":mate,"pv":tail,"line":variation(&actual.board,tail)?})
        };
        (score, 0.)
    } else if played["uci"] == token && played["checked"] == true && played["cp"].is_i64() {
        (
            played.clone(),
            loss(prior, played, pos.board.turn().is_white()),
        )
    } else {
        let mut ideal = pos.clone();
        ideal.push(best)?;
        let reference = practice_score(db, pool, &ideal)?;
        let scored = practice_score(db, pool, &actual)?;
        let drop = loss(&reference, &scored, pos.board.turn().is_white());
        (scored, drop)
    };
    result["correct"] = json!(drop <= 2.);
    result["grade"] = json!(if token == best {
        "Best"
    } else if drop <= 2. {
        "Good"
    } else if drop < 10. {
        "Inaccuracy"
    } else if drop < 20. {
        "Mistake"
    } else {
        "Blunder"
    });
    result["reply"] = scored["line"].clone();
    result["position"] = preview(&fen(&pos.board), &[json!(token)])?[0].clone();
    for field in ["cp", "mate", "pv", "line"] {
        result["position"][field] = scored[field].clone();
    }
    result["position"]["grade"] = result["grade"].clone();
    Ok(result)
}
