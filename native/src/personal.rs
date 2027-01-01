use crate::{
    chess::{self, BOOK, key},
    coach,
    db::query,
};
use anyhow::{Result, ensure};
use rusqlite::{Connection, params};
use serde_json::{Value as V, json};

// Prepare short descriptions once when opening a game. Stepping never waits for
// Stockfish or for the cross-game lookup, and these fields aren't persisted.
pub fn presentation(mut game: V) -> Result<V> {
    let mut last = 0;
    if let Some(rows) = game["data"].as_array_mut() {
        for i in 1..rows.len() {
            if i <= 40 {
                if let Some([_, name]) = BOOK.get(key(rows[i]["fen"].as_str().unwrap_or(""))) {
                    last = i;
                    rows[i]["bookName"] = json!(name);
                }
            }
            let board = chess::position(rows[i - 1]["fen"].as_str().unwrap_or(""))?;
            let m = chess::parse(&board, rows[i]["uci"].as_str().unwrap_or(""))?;
            rows[i]["effect"] = json!(coach::effect(&board, m));
            // Use legal moves on the correct board, never split a formatted PV on spaces.
            if rows[i]["checked"] == true && rows[i]["drop"].as_f64().unwrap_or_default() >= 5. {
                if let Some(best) = rows[i - 1]["pv"][0]
                    .as_str()
                    .and_then(|u| chess::parse(&board, u).ok())
                {
                    rows[i]["alternative"] =
                        json!(shakmaty::san::SanPlus::from_move(board.clone(), best).to_string());
                    rows[i]["alternativeEffect"] = json!(coach::effect(&board, best));
                }
                if let Some(reply) = rows[i]["pv"][0].as_str() {
                    let after = chess::position(rows[i]["fen"].as_str().unwrap_or(""))?;
                    if let Ok(next) = chess::parse(&after, reply) {
                        rows[i]["replySan"] =
                            json!(shakmaty::san::SanPlus::from_move(after, next).to_string());
                    }
                }
            }
        }
    }
    game["book"] = json!(last);
    Ok(game)
}

// One first encounter per game, only when the player actually made a reply.
// Compare consecutive position keys, including turn, castling and en passant.
// No inference from a result, a shared opening name or a move number.
pub fn choice(db: &Connection, g: &V, i: usize) -> Result<Option<V>> {
    let id = g["id"].as_i64().unwrap_or(0);
    let side = g["side"].as_str().unwrap_or("");
    let rows = &g["data"];
    if id == 0 || i < 2 || rows[i]["white"] != (side == "w") {
        return Ok(None);
    }
    let from = key(rows[i - 1]["fen"].as_str().unwrap_or(""));
    let to = key(rows[i]["fen"].as_str().unwrap_or(""));
    let sql="WITH first AS (
      SELECT p.game,min(p.ply)+1 ply FROM positions p JOIN games g INDEXED BY summaries ON g.id=p.game
      WHERE p.pos=?1 AND p.game<>?2 AND g.side=?3 GROUP BY p.game
    ), choices AS (
      SELECT f.game,f.ply,n.pos=?4 same FROM first f
      JOIN positions n ON n.game=f.game AND n.ply=f.ply
    )";
    let args = params![from, id, side, to];
    let (total, n, flagged): (i64, i64, i64) = db.query_row(
        &format!(
            "{sql}
      SELECT count(*),coalesce(sum(same),0),count(d.game) FROM choices c
      LEFT JOIN drills d ON c.same AND d.game=c.game AND d.ply=c.ply"
        ),
        args,
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )?;
    if n == 0 {
        return Ok(None);
    }
    let games = query(
        db,
        &format!(
            "{sql}
      SELECT c.game,c.ply,g.source,g.white,g.black,g.result,g.played,g.level,g.side,d.theme
      FROM choices c JOIN games g INDEXED BY summaries ON g.id=c.game
      LEFT JOIN review_tags d ON d.game=c.game AND d.ply=c.ply
      WHERE c.same ORDER BY d.game IS NOT NULL DESC,g.played DESC,c.game DESC LIMIT 20"
        ),
        args,
    )?;
    Ok(Some(
        json!({"kind":"choice","label":rows[i]["san"],"n":n,"total":total,"flagged":flagged,
        "white":if side=="w"{n}else{0},"games":games}),
    ))
}

pub fn codes(db: &Connection) -> Result<Vec<V>> {
    query(db, "WITH names AS (
            SELECT eco,substr(opening,1,instr(opening||':',':')-1) name,count(*) freq
            FROM games WHERE eco GLOB '[A-E][0-9][0-9]' GROUP BY eco,name
        ) SELECT eco,n,name FROM (
            SELECT eco,name,sum(freq) OVER (PARTITION BY eco) n,row_number() OVER (PARTITION BY eco ORDER BY freq DESC,name) rn FROM names
        ) WHERE rn=1 ORDER BY n DESC,eco",[])
}
// Count checked errors by distinct game. Generic phase labels and captures
// alone are too ambiguous to support a training recommendation.
pub fn opening(db: &Connection, eco: &str) -> Result<V> {
    let codes = codes(db)?;
    let eco = if codes.iter().any(|x| x["eco"] == eco) {
        eco
    } else {
        codes.first().and_then(|x| x["eco"].as_str()).unwrap_or("")
    };
    let sides = query(
        db,
        "SELECT side,count(*) n,count(CASE WHEN level>0 THEN 1 END) reviewed,
        sum((side='w' AND result='1-0') OR (side='b' AND result='0-1')) wins,
        sum(result='1/2-1/2') draws,sum(result='*') unfinished
        FROM games WHERE eco=?1 GROUP BY side",
        [eco],
    )?;
    let themes = query(
        db,
        "SELECT g.side,d.theme,count(distinct d.game) games
        FROM review_tags d JOIN games g ON d.game=g.id
        WHERE g.eco=?1 AND g.level>0 AND d.ply<=24 AND d.dropby>=10
        AND d.theme IN ('Loose piece','Fork','Mate allowed','Missed mate','Forcing check')
        GROUP BY g.side,d.theme HAVING count(distinct d.game)>=2 ORDER BY games DESC,d.theme",
        [eco],
    )?;
    Ok(json!({"codes":codes,"sides":sides,"themes":themes,"eco":eco}))
}
pub fn examples(db: &Connection, eco: &str, side: &str, theme: &str) -> Result<V> {
    ensure!(matches!(side, "w" | "b"), "Invalid side");
    Ok(V::Array(query(
        db,
        "SELECT d.game,min(d.ply) ply,g.source,g.side,g.white,g.black,g.played,g.opening,d.theme
        FROM review_tags d JOIN games g ON d.game=g.id
        WHERE g.eco=?1 AND g.side=?2 AND g.level>0 AND d.ply<=24 AND d.dropby>=10 AND d.theme=?3
        GROUP BY d.game ORDER BY g.played DESC,d.game DESC LIMIT 20",
        params![eco, side, theme],
    )?))
}
