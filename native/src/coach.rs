use crate::{
    chess::*,
    engine::{Engine, History, Pool, variation},
};
use anyhow::{Context, Result, ensure};
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Value as V, json};
use sha2::{Digest, Sha256};
use shakmaty::{
    Bitboard as BB, Chess, Color, Move, Position,
    Role::{self, *},
    Square as Sq,
    attacks::{between, pawn_attacks},
    san::SanPlus,
};
use std::sync::LazyLock;

fn name(role: Role) -> &'static str {
    match role {
        Pawn => "pawn",
        Knight => "knight",
        Bishop => "bishop",
        Rook => "rook",
        Queen => "queen",
        King => "king",
    }
}
fn side(c: Color) -> &'static str {
    if c.is_white() { "White" } else { "Black" }
}
fn pieces(b: &Chess, c: Color, r: Role) -> BB {
    b.board().by_color(c) & b.board().by_role(r)
}
fn as_turn(b: &Chess, c: Color) -> Option<Chess> {
    if b.turn() == c {
        Some(b.clone())
    } else {
        b.clone().swap_turn().ok()
    }
}
fn attackers(b: &Chess, c: Color, t: Sq) -> BB {
    let mut result = BB::EMPTY;
    if let Some(pos) = as_turn(b, c) {
        for m in pos.legal_moves() {
            if m.is_capture() && m.to() == t {
                result = result.with(m.from().unwrap());
            }
        }
    }
    result
}
fn passed(b: &Chess, c: Color, p: Sq) -> bool {
    !b.board().pawns().into_iter().any(|s| {
        let ahead = if c.is_white() {
            s.rank() > p.rank()
        } else {
            s.rank() < p.rank()
        };
        ahead
            && (s.file() == p.file()
                || (b.board().color_at(s) == Some(!c)
                    && (s.file() as i32 - p.file() as i32).abs() == 1))
    })
}
fn file_type(b: &Chess, c: Color, r: Sq) -> Option<&'static str> {
    let pawns = b.board().pawns() & BB::from_file(r.file());
    if (pawns & b.board().by_color(c)).any() {
        None
    } else if pawns.any() {
        Some("half-open")
    } else {
        Some("open")
    }
}
fn labels(s: BB) -> String {
    s.into_iter()
        .map(|p| p.to_string())
        .collect::<Vec<_>>()
        .join(", ")
}
fn fact(title: &str, text: String, q: &str, squares: &[Sq], arrow: &[Sq]) -> V {
    static PRINCIPLES: LazyLock<V> =
        LazyLock::new(|| serde_json::from_str(include_str!("principles.json")).unwrap());
    let names = |s: &[Sq]| s.iter().map(|x| x.to_string()).collect::<Vec<_>>();
    json!({"title":title,"text":text,"question":q,"squares":names(squares),"arrow":names(arrow),"principle":PRINCIPLES[title].as_str().unwrap_or("")})
}
pub fn facts(pos: &History) -> Vec<V> {
    let b = &pos.board;
    let board = b.board();
    let turn = b.turn();
    let mut out = vec![];
    if pos.terminal() {
        return vec![fact(
            if b.is_checkmate() {
                "Checkmate"
            } else {
                "Draw"
            },
            "The game is over on this board.".into(),
            "",
            &[],
            &[],
        )];
    }
    if b.is_check() {
        let mut squares = vec![board.king_of(turn).unwrap()];
        squares.extend(b.checkers());
        out.push(fact(
            "King in check",
            format!("{} must answer the check.", side(turn)),
            "Can you capture the attacker, block the check or move the king?",
            &squares,
            &[],
        ));
    }
    for q in pieces(b, turn, Queen) {
        for a in attackers(b, !turn, q) {
            let mut title = "Queen under attack";
            let mut text = format!(
                "The {} on {a} attacks the queen on {q}.",
                name(board.role_at(a).unwrap())
            );
            if let Some((prev, m)) = &pos.previous {
                let f = m.from().unwrap();
                if prev.board().piece_at(a) == board.piece_at(a)
                    && prev.board().piece_at(q) == board.piece_at(q)
                    && between(a, q).contains(f)
                    && !prev.board().attacks_from(a).contains(q)
                {
                    title = "Discovered attack";
                    text = format!(
                        "{} clears {f}. {text}",
                        SanPlus::from_move(prev.clone(), *m)
                    );
                }
            }
            out.push(fact(
                title,
                text,
                "Can you save the queen while keeping your other pieces coordinated?",
                &[a, q],
                &[a, q],
            ));
        }
    }
    for c in [turn, !turn] {
        let k = board.king_of(c).unwrap();
        for p in board.by_color(c).without(k) {
            let before = board.attacks_to(k, !c, board.occupied());
            if board
                .attacks_to(k, !c, board.occupied().without(p))
                .without(before)
                .any()
            {
                out.push(fact(
                    "Pinned to the king",
                    format!(
                        "{}’s {} on {p} is pinned to the king on {k}.",
                        side(c),
                        name(board.role_at(p).unwrap())
                    ),
                    "Which moves keep the line blocked?",
                    &[p, k],
                    &[],
                ));
                break;
            }
        }
    }
    for c in [turn, !turn] {
        for q in pieces(b, !c, Queen) {
            for a in pieces(b, c, Bishop) | pieces(b, c, Rook) {
                let line = between(a, q);
                let block = line & board.occupied();
                if block.count() != 1 {
                    continue;
                }
                let x = block.first().unwrap();
                if board.color_at(x) != Some(c)
                    || !board
                        .attacks_to(q, c, board.occupied().without(x))
                        .contains(a)
                {
                    continue;
                }
                if !as_turn(b, c).is_some_and(|test| {
                    test.legal_moves()
                        .iter()
                        .any(|m| m.from() == Some(x) && m.to() != q && !line.contains(m.to()))
                }) {
                    continue;
                }
                out.push(fact(
                    "A hidden line to the queen",
                    format!(
                        "Only the {} on {x} stands between the {} on {a} and the queen on {q}.",
                        name(board.role_at(x).unwrap()),
                        name(board.role_at(a).unwrap())
                    ),
                    "What changes if that piece moves off the line?",
                    &[a, x, q],
                    &[a, q],
                ));
            }
        }
    }
    if pieces(b, Color::Black, Queen).contains(Sq::A5)
        && pieces(b, Color::Black, Pawn).contains(Sq::C6)
        && !board.occupied().contains(Sq::B6)
        && !board.occupied().contains(Sq::C7)
    {
        out.push(fact("The queen’s retreat","The c6 pawn covers b5 and d5. The diagonal from a5 through b6 to c7 is clear.".into(),"Can White develop with tempo? Before retreating to c7, check which white pieces can reach it.",&[Sq::A5,Sq::C6,Sq::B5,Sq::D5,Sq::C7],&[Sq::A5,Sq::C7]));
    }
    for m in b.legal_moves() {
        let t = m.to();
        let f = m.from().unwrap();
        if m.role() != Pawn
            || m.is_capture()
            || m.is_promotion()
            || !(2..=5).contains(&(t.file() as u8))
        {
            continue;
        }
        if let Some(x) = (pawn_attacks(turn, t) & pieces(b, !turn, Pawn)).first() {
            out.push(fact(
                "A possible pawn break",
                format!(
                    "{} would put pressure on the {x} pawn.",
                    SanPlus::from_move(b.clone(), m)
                ),
                "After a trade, which piece can use the file? Check the move before committing.",
                &[f, t, x],
                &[f, t],
            ));
        }
    }
    for c in [turn, !turn] {
        for r in pieces(b, c, Rook) {
            if let Some(kind) = file_type(b, c, r) {
                out.push(fact(
                    "Rook activity",
                    format!(
                        "{}’s rook on {r} sits on a {kind} {}-file.",
                        side(c),
                        r.file()
                    ),
                    "Where can the rook enter, and what can it attack?",
                    &[r],
                    &[],
                ));
            }
        }
        for p in pieces(b, c, Pawn) {
            if passed(b, c, p) {
                out.push(fact(
                    "Passed pawn",
                    format!("{} has a passed pawn on {p}.", side(c)),
                    "Which piece can blockade it, and which can support it?",
                    &[p],
                    &[],
                ));
            }
            if !pieces(b, c, Pawn)
                .into_iter()
                .any(|s| (s.file() as i32 - p.file() as i32).abs() == 1)
            {
                out.push(fact(
                    "Isolated pawn",
                    format!(
                        "{} has no pawn on either file next to the {p} pawn.",
                        side(c)
                    ),
                    "Can it advance with support, or will a piece have to defend it?",
                    &[p],
                    &[],
                ));
            }
        }
    }
    for m in b.legal_moves() {
        if m.role() == Pawn && m.capture() == Some(Pawn) && !m.is_en_passant() {
            let f = m.from().unwrap();
            let t = m.to();
            out.push(fact(
                "Pawn tension",
                format!("The {f} pawn can capture on {t}."),
                "Compare exchanging now with keeping the tension. Which file opens?",
                &[f, t],
                &[f, t],
            ));
        }
    }
    if b.fullmoves().get() <= 15 {
        let start = Chess::default();
        for c in [turn, !turn] {
            let home = (pieces(b, c, Knight) & pieces(&start, c, Knight))
                | (pieces(b, c, Bishop) & pieces(&start, c, Bishop));
            if home.any() {
                out.push(fact(
                    "Development",
                    format!(
                        "{} has minor pieces on their starting squares at {}.",
                        side(c),
                        labels(home)
                    ),
                    "Which piece can develop while also influencing the center?",
                    &home.into_iter().collect::<Vec<_>>(),
                    &[],
                ));
            }
        }
    }
    if out.is_empty() {
        out.push(fact(
            "Compare the plans",
            format!("{} to move against {}.", side(turn), side(!turn)),
            "Which candidate improves a piece and limits the reply? Test it on the board.",
            &[],
            &[],
        ));
    }
    out
}
pub fn effect(b: &Chess, m: Move) -> String {
    let c = b.turn();
    let f = m.from().unwrap();
    let t = m.to();
    let mut a = b.clone();
    a.play_unchecked(m);
    let piece = name(m.role());
    if a.is_checkmate() {
        return "This delivers checkmate.".into();
    }
    if m.is_castle() {
        return "Castling brings the rook toward the center.".into();
    }
    for q in pieces(b, c, Queen) {
        if attackers(b, !c, q).any() {
            let dest = if q == f { t } else { q };
            if let Some(x) = attackers(&a, !c, dest).first() {
                return format!(
                    "The {} on {x} can take the queen on {dest}.",
                    name(a.board().role_at(x).unwrap())
                );
            }
            return format!("The queen escapes the immediate attack on {q}.");
        }
    }
    if m.is_en_passant() {
        return "This captures the pawn en passant.".into();
    }
    if let Some(v) = m.capture() {
        // A checking capture next to the king can look like a free piece.
        // Explain the defender on the resulting board (including opened lines).
        if a.is_check()
            && a.board().role_at(t) == Some(m.role())
            && let Some(king) = a.board().king_of(!c)
            && a.board().attacks_from(king).contains(t)
            && a.board().attacks_from(t).contains(king)
            && let Some(guard) = a.board().attacks_to(t, c, a.board().occupied()).first()
        {
            let defender = name(a.board().role_at(guard).unwrap());
            return format!(
                "The {piece} takes on {t} with check. The {defender} on {guard} covers {t}, so the king can’t recapture."
            );
        }
        let check = if a.is_check() { " with check" } else { "" };
        return format!("The {piece} takes a {} on {t}{check}.", name(v));
    }
    for q in pieces(&a, !c, Queen) {
        if let Some(x) = attackers(&a, c, q)
            .without(b.board().attacks_to(q, c, b.board().occupied()))
            .first()
        {
            return format!(
                "The {} on {x} now attacks the queen on {q}.",
                name(a.board().role_at(x).unwrap())
            );
        }
    }
    if a.is_check() {
        return "This gives check and requires an immediate reply.".into();
    }
    if m.role() == Rook {
        if let Some(k) = file_type(&a, c, t) {
            return format!("The rook occupies the {k} {}-file.", t.file());
        }
    }
    if m.role() == Pawn {
        if let Some(x) = (a.board().attacks_from(t) & pieces(&a, !c, Pawn)).first() {
            return format!("The {t} pawn now attacks the pawn on {x}.");
        }
        if passed(&a, c, t) {
            return format!("The passed pawn is now on {t}.");
        }
    }
    let centre = BB::from(Sq::E4).with(Sq::D4).with(Sq::E5).with(Sq::D5);
    let new = a.board().attacks_from(t).without(b.board().attacks_from(f)) & centre;
    if new.any() {
        return format!("The {piece} on {t} now covers {}.", labels(new));
    }
    if matches!(m.role(), Bishop | Knight)
        && Chess::default().board().piece_at(f) == b.board().piece_at(f)
    {
        return format!("The {piece} leaves its starting square on {f} for {t}.");
    }
    for x in pieces(&a, c, Bishop) | pieces(&a, c, Rook) {
        if x != t
            && b.board().attacks_from(x).contains(f)
            && a.board().attacks_from(x).count() > b.board().attacks_from(x).count()
        {
            return format!(
                "Leaving {f} opens more squares for the {} on {x}.",
                name(a.board().role_at(x).unwrap())
            );
        }
    }
    String::new()
}
// A same-square reply to a capture may simply complete an exchange.
// Its presence alone cannot establish that a piece was hanging.
pub fn is_recapture(r: &V) -> bool {
    let target = |key: &V| key.as_str().and_then(|u| u.get(2..4)).map(str::to_owned);
    let to = target(&r["uci"]);
    r["san"].as_str().is_some_and(|m| m.contains('x')) && to.is_some() && to == target(&r["pv"][0])
}

pub fn detail(prev: &V, r: &V) -> Result<(String, String)> {
    let b = position(r["fen"].as_str().unwrap())?;
    if b.is_checkmate() {
        return Ok((
            "Checkmate".into(),
            "The king is in check and has no legal escape.".into(),
        ));
    }
    let Some(reply) = r["pv"][0].as_str() else {
        return Ok(("Game over".into(), "The position is drawn.".into()));
    };
    let m = parse(&b, reply)?;
    let t = m.to();
    let san = SanPlus::from_move(b.clone(), m);
    let sign = if b.turn().is_white() { 1 } else { -1 };
    if r["mate"].as_i64().unwrap_or(0) * sign > 0 {
        return Ok((
            "Mate allowed".into(),
            format!("{san} starts a forced mate. Check the forcing replies before committing."),
        ));
    }
    if prev["mate"].as_i64().unwrap_or(0) * sign < 0 && r["mate"].is_null() {
        return Ok((
            "Missed mate".into(),
            "There was a forced mate here. Start with checks and compare the escape squares."
                .into(),
        ));
    }
    if let Some(v) = m.capture() {
        if is_recapture(r) {
            return Ok((
                "Exchange".into(),
                format!("{san} recaptures on {t}. Compare the move order."),
            ));
        }
        if !m.is_en_passant()
            && b.board()
                .attacks_to(t, !b.turn(), b.board().occupied())
                .is_empty()
        {
            return Ok((
                "Loose piece".into(),
                format!(
                    "{san} captures your {} on {t}. No piece currently guards that square.",
                    name(v)
                ),
            ));
        }
    }
    let mut after = b.clone();
    after.play_unchecked(m);
    let targets = after.board().attacks_from(t)
        & (pieces(&after, after.turn(), Queen)
            | pieces(&after, after.turn(), King)
            | pieces(&after, after.turn(), Rook));
    if !m.is_castle() && targets.count() >= 2 {
        return Ok((
            "Fork".into(),
            format!(
                "{san} lets the {} attack {}.",
                name(m.role()),
                labels(targets)
            ),
        ));
    }
    if let Some(v) = m.capture() {
        return Ok((
            "Capture allowed".into(),
            format!(
                "Check the exchange after {san}. Your opponent can immediately take the {}.",
                name(v)
            ),
        ));
    }
    if after.is_check() {
        return Ok((
            "Forcing check".into(),
            format!("{san} gives check. Look at your legal replies before choosing this line."),
        ));
    }
    let phase = if b.board().occupied().count() <= 12 {
        "Endgame"
    } else if r["number"].as_u64().unwrap_or(0) <= 12 {
        "Opening"
    } else {
        "Middlegame"
    };
    Ok((
        format!("{phase} decision"),
        "Compare the position after this move with the alternative below.".into(),
    ))
}
fn verdict(lines: &[V], sign: i64) -> &'static str {
    let score = |v: &V| v["cp"].as_i64().unwrap() * sign;
    let first = |v: &V| v["first"].as_i64().unwrap() * sign;
    if lines.len() == 1 {
        "Only legal move"
    } else if lines
        .iter()
        .any(|l| !l["mate"].is_null() || !l["firstMate"].is_null())
    {
        "Mate line found"
    } else if lines.iter().any(|l| (score(l) - first(l)).abs() > 45) {
        "Unsettled"
    } else if score(&lines[0]) - score(&lines[1]) < 35 {
        "Close choices"
    } else if lines[1..].iter().any(|l| first(&lines[0]) - first(l) < 35) {
        "Unsettled"
    } else {
        "Consistent preference"
    }
}
fn compare(e: &mut Engine, p: &History, played: &str, candidate: &str) -> Result<V> {
    if p.terminal() {
        return Ok(json!({"lines":[],"verdict":"Game over"}));
    }
    e.configure(true, 2, true)?;
    let mut choices = Vec::new();
    for line in e.search(p, 130000)? {
        if let Some(x) = line["pv"][0].as_str() {
            choices.push(x.to_string());
        }
    }
    ensure!(!choices.is_empty(), "No engine line available");
    for x in [played, candidate] {
        if !x.is_empty() && !choices.iter().any(|s| s == x) {
            choices.push(x.into());
        }
    }
    let mut lines = vec![];
    for x in choices {
        let m = parse(&p.board, &x)?;
        let mut after = p.clone();
        after.push(&x)?;
        e.configure(true, 1, true)?;
        let a = e.eval(&after, 60000)?;
        e.configure(true, 1, true)?;
        let b = e.eval(&after, 320000)?;
        let mut pv = vec![json!(x)];
        pv.extend_from_slice(b["pv"].as_array().unwrap());
        lines.push(json!({"san":SanPlus::from_move(p.board.clone(),m).to_string(),"uci":x,"effect":effect(&p.board,m),"first":a["cp"],"firstMate":a["mate"],"cp":b["cp"],"mate":b["mate"],"depths":[a["depth"],b["depth"]],"line":variation(&p.board,&pv)?,"pv":pv}));
    }
    let sign = if p.board.turn().is_white() { 1 } else { -1 };
    lines.sort_by_key(|l| -sign * l["cp"].as_i64().unwrap());
    Ok(json!({"verdict":verdict(&lines,sign),"lines":lines,"budgets":[60000,320000]}))
}
pub fn inspect(
    db: &Connection,
    pool: &Pool,
    g: &V,
    ply: usize,
    search: bool,
    candidate: &str,
) -> Result<V> {
    let rows = g["data"].as_array().context("Invalid game")?;
    let pos = History::at(rows, ply)?;
    if !search {
        return Ok(
            json!({"facts":facts(&pos),"white":pos.board.turn().is_white(),"terminal":pos.terminal()}),
        );
    }
    let played = rows
        .get(ply + 1)
        .and_then(|r| r["uci"].as_str())
        .unwrap_or("");
    let moves: Vec<_> = rows[1..=ply].iter().map(|r| &r["uci"]).collect();
    let key = format!(
        "{:x}",
        Sha256::digest(serde_json::to_vec(&(
            "sf19-rust-v3",
            &rows[0]["fen"],
            moves,
            played,
            candidate
        ))?)
    );
    if let Some(s) = db
        .query_row("SELECT data FROM coaching WHERE cache_key=?", [&key], |r| {
            r.get::<_, String>(0)
        })
        .optional()?
    {
        return Ok(serde_json::from_str(&s)?);
    }
    let result = pool.run(|e| compare(e, &pos, played, candidate))?;
    db.execute(
        "INSERT OR REPLACE INTO coaching VALUES(?,?)",
        params![key, result.to_string()],
    )?;
    Ok(result)
}
