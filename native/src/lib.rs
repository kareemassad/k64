pub mod chess;
pub mod coach;
pub mod db;
pub mod depth;
pub mod engine;
pub mod personal;
pub mod sync;

use anyhow::{Context, Result, bail, ensure};
use serde_json::{Value as V, json};
use std::{
    collections::{HashMap, VecDeque},
    path::PathBuf,
    sync::{
        Arc, Condvar, Mutex, MutexGuard,
        atomic::{AtomicBool, AtomicU64, Ordering},
    },
    thread,
    time::{Duration, Instant},
};

#[derive(Default)]
struct State {
    focus: Option<(u64, V)>,
    depth: depth::DepthQueue,
    queue: VecDeque<i64>,
    batch: VecDeque<i64>,
    paused: bool,
    jobs: HashMap<i64, i64>,
    active: i64,
    importing: bool,
    single: Option<i64>,
    message: String,
    activity: String,
    version: u64,
    retry: HashMap<String, Instant>,
}
pub struct App {
    pub path: PathBuf,
    pool: engine::Pool,
    state: Mutex<State>,
    wake: Condvar,
    closed: AtomicBool,
    cancel_depth: AtomicBool,
    cancelled_focus: AtomicU64,
}
impl App {
    pub fn new(path: PathBuf, engine: PathBuf) -> Result<Arc<Self>> {
        std::fs::create_dir_all(path.parent().context("Missing library folder")?)?;
        db::init(&path)?;
        let app = Arc::new(Self {
            path,
            pool: engine::Pool::new(engine),
            state: Mutex::default(),
            wake: Condvar::new(),
            closed: AtomicBool::new(false),
            cancel_depth: AtomicBool::new(false),
            cancelled_focus: AtomicU64::new(0),
        });
        let weak = Arc::downgrade(&app);
        thread::Builder::new()
            .name("review".into())
            .spawn(move || {
                while let Some(app) = weak.upgrade() {
                    if app.closed() {
                        break;
                    }
                    let mut s = app.lock();
                    if s.queue.is_empty() && (s.batch.is_empty() || s.paused) {
                        drop(app.wake.wait_timeout(s, Duration::from_secs(2)));
                        app.pool.expire();
                        continue;
                    }
                    let id = s.queue.pop_front().or_else(|| s.batch.pop_front()).unwrap();
                    if s.batch.is_empty() {
                        s.paused = false;
                    }
                    let level = s.jobs[&id];
                    s.active = id;
                    s.activity = "Starting Stockfish…".into();
                    drop(s);
                    let result = app.review(id, level);
                    let mut s = app.lock();
                    if let Err(e) = result {
                        s.message = format!("Review interrupted. {e}");
                    }
                    if s.jobs.get(&id).copied() == Some(level) {
                        s.jobs.remove(&id);
                    } else {
                        s.queue.push_front(id);
                    }
                    s.activity.clear();
                    s.active = 0;
                    s.version += 1;
                    app.wake.notify_all();
                }
            })?;
        Ok(app)
    }
    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }
    fn closed(&self) -> bool {
        self.closed.load(Ordering::Relaxed)
    }
    pub fn stop(&self) {
        self.closed.store(true, Ordering::Relaxed);
        {
            let mut state = self.lock();
            state.depth.clear();
            self.wake.notify_all();
            while state.depth.running {
                state = self.wake.wait(state).unwrap();
            }
        }
        self.wake.notify_all();
        self.pool.close();
    }
    fn enqueue(&self, id: i64, deep: bool) {
        if id == 0 {
            return;
        }
        let mut s = self.lock();
        let level = s.jobs.entry(id).or_default();
        *level = (*level).max(if deep { 2 } else { 1 });
        if s.active != id {
            s.batch.retain(|x| *x != id);
            if s.batch.is_empty() {
                s.paused = false;
            }
            s.queue.retain(|x| *x != id);
            s.queue.push_front(id);
        }
        self.wake.notify_all();
    }
    fn review(&self, id: i64, level: i64) -> Result<()> {
        let mut db = db::connect(&self.path)?;
        let mut game = db::game(&db, id)?;
        if game["level"].as_i64().unwrap_or(0) >= level {
            return Ok(());
        }
        let rows = game["data"].as_array_mut().context("Missing game moves")?;
        let n = rows.len();
        self.pool.run(|sf| {
            engine::review(sf, rows, level == 2, |i, check| {
                ensure!(!self.closed(), "Closing");
                self.lock().activity = format!(
                    "{} {} / {n}",
                    if check { "Checking" } else { "Analyzing" },
                    i + 1
                );
                Ok(())
            })
        })?;
        db::save(&mut db, &game, level)
    }
    pub fn call(self: &Arc<Self>, op: &str, args: Vec<V>) -> Result<V> {
        let a = V::Array(args);
        let text = |i: usize| a[i].as_str().unwrap_or("");
        let num = |i: usize| a[i].as_i64().unwrap_or_default();
        let id = num(0);
        let ply = num(1) as usize;
        match op {
            "deepen" => return self.deepen(id, ply, num(2) as usize),
            "stopFocus" => {
                ensure!(id > 0, "Missing search ID");
                self.cancelled_focus.fetch_max(id as u64, Ordering::Relaxed);
                return Ok(V::Null);
            }
            "pauseDepth" => {
                self.pause_depth(a[0] == true);
                return Ok(V::Null);
            }
            "stopDepth" => {
                let mut state = self.lock();
                state.depth.clear();
                self.cancel_depth.store(true, Ordering::Relaxed);
                self.wake.notify_all();
                return Ok(V::Null);
            }
            "state" => {
                let s = self.lock();
                return Ok(
                    json!({"depth":s.depth.status(id),"focus":s.focus,"workerLimit":depth::worker_limit(),"queued":s.jobs.len(),"waiting":s.batch.len(),"paused":s.paused,"active":s.active,"activity":s.activity,"importing":s.importing,"message":s.message,"version":s.version,"single":s.single}),
                );
            }
            "legal" => return chess::legal(text(0)),
            "preview" => return chess::preview(text(0), a[1].as_array().context("Missing line")?),
            "analyze" => {
                self.enqueue(id, a[1] == true);
                return Ok(V::Null);
            }
            "pauseBatch" => {
                let mut s = self.lock();
                s.paused = a[0] == true && !s.batch.is_empty();
                self.wake.notify_all();
                return Ok(json!(s.paused));
            }
            "clear" => {
                let mut s = self.lock();
                s.batch.clear();
                s.paused = false;
                s.queue.clear();
                let active = s.active;
                s.jobs.retain(|id, _| *id == active);
                self.wake.notify_all();
                return Ok(json!(true));
            }
            "import" | "sync" | "startup" => return sync::start(self, op, &a),
            "review" => {
                self.enqueue(id, false);
                let mut s = self.lock();
                while s.jobs.contains_key(&id) && !self.closed() {
                    s = self.wake.wait(s).unwrap();
                }
                ensure!(!self.closed(), "Closing");
            }
            _ => (),
        }
        let mut db = db::connect(&self.path)?;
        match op {
            "accounts" => sync::settings(&db),
            "batchDepth" => {
                let depth = num(4) as usize;
                let workers = num(5) as usize;
                let ids = db::below_depth(&db, text(1), text(2), id, &a[3], depth)?;
                Ok(json!(self.queue_depth(ids, depth, workers)?))
            }
            "all" => {
                let ids = db::unreviewed(&db, text(1), text(2), id, &a[3])?;
                let mut s = self.lock();
                let mut added = 0;
                for id in ids {
                    if let std::collections::hash_map::Entry::Vacant(entry) = s.jobs.entry(id) {
                        entry.insert(1);
                        s.batch.push_back(id);
                        added += 1;
                    }
                }
                self.wake.notify_all();
                Ok(json!(added))
            }
            "review" | "game" => personal::presentation(db::game(&db, id)?),
            "recent" => personal::presentation(db::recent(&db)?),
            "opening" => personal::opening(&db, text(0)),
            "examples" => personal::examples(&db, text(0), text(1), text(2)),
            "library" => db::library(&db, text(0), num(1), text(2), &a[3]),
            "stats" => db::stats(&db),
            "match" => db::matches(&db, text(0), num(1)),
            "related" => db::related(&db, id, ply),
            "insights" => db::insights(&db, text(0), &a[1]),
            "continuation" => {
                let game = db::game(&db, id)?;
                let rows = game["data"].as_array().context("Missing moves")?;
                let pos = engine::History::at(rows, ply)?;
                drop(db);
                engine::continuation(&self.pool, pos, a[2].as_array().context("Missing line")?)
            }
            "focus" => {
                let depth = num(2) as usize;
                ensure!(
                    depth::DEPTHS.contains(&depth) && num(3) > 0,
                    "Invalid position search"
                );
                let request = num(3) as u64;
                let cancelled =
                    || self.closed() || self.cancelled_focus.load(Ordering::Relaxed) >= request;
                let game = db::game(&db, id)?;
                let rows = game["data"].as_array().context("Missing game moves")?;
                let position = engine::History::at(rows, ply)?;
                let result = self.pool.run(|engine| {
                    ensure!(!cancelled(), "Search cancelled");
                    engine.focus(&position, depth, &cancelled, &|score| {
                        self.lock().focus = Some((request, score));
                    })
                });
                let mut state = self.lock();
                if state
                    .focus
                    .as_ref()
                    .is_some_and(|(token, _)| *token == request)
                {
                    state.focus = None;
                }
                result
            }
            "coach" => coach::inspect(
                &db,
                &self.pool,
                &db::game(&db, id)?,
                ply,
                a[2] == true,
                text(3),
            ),
            "answer" => {
                let game = db::game(&db, id)?;
                let answer = engine::answer(
                    &self.pool,
                    game["data"].as_array().context("Invalid game")?,
                    ply,
                    text(2),
                )?;
                if id != 0
                    && a[3] != true
                    && answer["illegal"] != true
                    && db::attempt(&mut db, id, ply, answer["correct"] == true)?
                {
                    self.lock().version += 1;
                }
                Ok(answer)
            }
            _ => bail!("Unknown operation"),
        }
    }
}
