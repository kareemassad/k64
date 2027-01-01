use crate::chess::{BOOK, Game, key};
use anyhow::{Result, ensure};
use chrono::{Days, Local};
use regex::Regex;
use rusqlite::{Connection as Db, OptionalExtension, Params, params, types::ValueRef};
use serde_json::{Value as V, json};
use sha2::{Digest, Sha256};
use std::{path::Path, sync::LazyLock, time::Duration};

const COL: &str = "id,white,black,played,opening,eco,result,source,side,level,errors";
pub fn connect(path: &Path) -> Result<Db> {
    let db = Db::open(path)?;
    db.busy_timeout(Duration::from_secs(15))?;
    db.execute_batch("PRAGMA cache_size=-2048; PRAGMA synchronous=NORMAL;")?;
    Ok(db)
}
pub fn init(path: &Path) -> Result<()> {
    let db = connect(path)?;
    db.execute_batch(include_str!("schema.sql"))?;
    if !db.column_exists(None, "games", "utc")? {
        db.execute("ALTER TABLE games ADD COLUMN utc TEXT DEFAULT ''", [])?;
    }
    db.execute_batch(include_str!("indexes.sql"))?;
    // Older PGN imports may have an indexed game URL but only a generic source.
    db.execute_batch(
        "UPDATE games SET source=CASE
       WHEN id IN (SELECT game FROM game_keys WHERE remote GLOB 'lichess/*') THEN 'Lichess'
       ELSE 'Chess.com' END
       WHERE source NOT IN ('Lichess','Chess.com') AND id IN
       (SELECT game FROM game_keys WHERE remote GLOB 'lichess/*' OR remote GLOB 'chess.com/*');",
    )?;
    Ok(())
}
pub fn query(db: &Db, sql: &str, args: impl Params) -> Result<Vec<V>> {
    let mut stmt = db.prepare(sql)?;
    let mut rows = stmt.query(args)?;
    let mut out = vec![];
    while let Some(row) = rows.next()? {
        let mut obj = json!({});
        for (i, name) in row.as_ref().column_names().enumerate() {
            obj[name] = match row.get_ref(i)? {
                ValueRef::Integer(n) => json!(n),
                ValueRef::Real(n) => json!(n),
                ValueRef::Text(t) => json!(std::str::from_utf8(t)?),
                _ => V::Null,
            };
        }
        out.push(obj);
    }
    Ok(out)
}
pub fn game(db: &Db, id: i64) -> Result<V> {
    if id == 0 {
        return Ok(
            json!({"id":0,"white":"White","black":"Black","side":"b","result":"*","played":"","opening":"Scandinavian Defense: Mieses Variation","eco":"B01","source":"Lesson","level":2,"errors":1,"data":serde_json::from_str::<V>(include_str!("../../assets/sample.json"))?}),
        );
    }
    let mut g = query(
        db,
        &format!("SELECT {COL},data,substr(pgn,1,8192) AS headers FROM games WHERE id=?"),
        [id],
    )?
    .pop()
    .ok_or_else(|| anyhow::anyhow!("Unknown game"))?;
    let headers = g["headers"].take();
    for line in headers
        .as_str()
        .unwrap_or("")
        .lines()
        .take_while(|s| s.starts_with('['))
    {
        let Some((tag, value)) = line.split_once(" \"") else {
            continue;
        };
        let Some(value) = value.strip_suffix("\"]") else {
            continue;
        };
        match tag {
            "[WhiteElo" | "[BlackElo" => {
                if let Ok(elo @ 1..=9999) = value.parse::<u16>() {
                    g[if tag == "[WhiteElo" {
                        "whiteElo"
                    } else {
                        "blackElo"
                    }] = json!(elo);
                }
            }
            "[TimeControl" => {
                let base = value.split_once('+').map_or(value, |(base, _)| base);
                if let Ok(seconds @ 1..=86400) = base.parse::<u32>() {
                    g["baseTime"] = json!(seconds);
                }
            }
            _ => {}
        }
    }
    g["data"] = serde_json::from_str(g["data"].as_str().unwrap_or(""))?;
    if let Some(rows) = g["data"].as_array_mut() {
        for r in rows.iter_mut().skip(1) {
            if r["theme"] == "Loose piece" && crate::coach::is_recapture(r) {
                r["theme"] = json!("Exchange");
                r["note"] = json!("Check the recapture and compare the move order.");
            }
        }
    }
    Ok(g)
}
pub fn recent(db: &Db) -> Result<V> {
    let id = db
        .query_row(
            "SELECT id FROM games ORDER BY played DESC,utc DESC,id DESC LIMIT 1",
            [],
            |r| r.get(0),
        )
        .optional()?
        .unwrap_or(0);
    game(db, id)
}
// Library counts, pagination and the review queue must use the same filters.
const FILTER: &str = "WHERE (?1='' OR side=?1) AND
    CASE WHEN ?2='' THEN 1
         WHEN ?2 GLOB '[A-E][0-9][0-9]' THEN eco=?2
         ELSE (white||' '||black||' '||opening||' '||eco||' '||source||' '||played) LIKE '%'||?2||'%' END
    AND (?3='' OR source=?3 OR (?3='local' AND source NOT IN ('Chess.com','Lichess')))
    AND (?4='' OR CASE WHEN level=0 THEN 'new' WHEN errors>0 THEN 'drills' ELSE 'clean' END=?4 OR (?4='done' AND level>0))
    AND (?5='' OR CASE WHEN result='1/2-1/2' THEN 'draw' WHEN result NOT IN ('0-1','1-0') THEN 'unknown'
        WHEN (side='w')=(result='1-0') THEN 'win' ELSE 'loss' END=?5)";
fn filters<'a>(side: &'a str, search: &'a str, f: &'a V) -> [&'a str; 5] {
    [
        side,
        search.trim(),
        f["site"].as_str().unwrap_or(""),
        f["status"].as_str().unwrap_or(""),
        f["result"].as_str().unwrap_or(""),
    ]
}
// One snapshot for the whole dialog. Changing a slider must not page through
// the library or start overlapping count requests.
pub fn batch_counts(db: &Db, search: &str, side: &str, f: &V) -> Result<V> {
    Ok(V::Array(query(
        db,
        &format!("SELECT level,count(*) n FROM games {FILTER} GROUP BY level"),
        filters(side, search, f),
    )?))
}
pub fn library(db: &Db, search: &str, offset: i64, side: &str, f: &V) -> Result<V> {
    let args = filters(side, search, f);
    let (total, unreviewed, below): (i64, i64, i64) = db.query_row(
        &format!("SELECT count(*),count(CASE WHEN level=0 THEN 1 END),count(CASE WHEN level<?6 THEN 1 END) FROM games {FILTER}"),
        params![args[0],args[1],args[2],args[3],args[4],f["depth"].as_u64().unwrap_or(30) as i64],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )?;
    let games = query(
        db,
        &format!(
            "SELECT {COL} FROM games {FILTER} ORDER BY played DESC,utc DESC,id DESC LIMIT 50 OFFSET ?6"
        ),
        params![args[0], args[1], args[2], args[3], args[4], offset],
    )?;
    Ok(json!({"total":total,"games":games,"unreviewed":unreviewed,"below":below}))
}
pub fn unreviewed(db: &Db, search: &str, side: &str, limit: i64, f: &V) -> Result<Vec<i64>> {
    below_depth(db, search, side, limit, f, 1)
}
pub fn below_depth(
    db: &Db,
    search: &str,
    side: &str,
    limit: i64,
    f: &V,
    target: usize,
) -> Result<Vec<i64>> {
    let args = filters(side, search, f);
    ensure!(
        matches!(limit, 0 | 1 | 10 | 50 | 100 | 500),
        "Invalid review count"
    );
    let mut stmt = db.prepare(&format!(
        "SELECT id FROM games {FILTER} AND level<?7 ORDER BY played DESC,utc DESC,id DESC LIMIT ?6"
    ))?;
    let rows = stmt.query_map(
        params![
            args[0],
            args[1],
            args[2],
            args[3],
            args[4],
            if limit == 0 { -1 } else { limit },
            target as i64
        ],
        |r| r.get(0),
    )?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}
pub fn stats(db: &Db) -> Result<V> {
    let today = Local::now().date_naive().to_string();
    Ok(query(db,"SELECT count(*) total,count(CASE WHEN level>0 THEN 1 END) done,
  (SELECT count(*) FROM drills WHERE due='') fresh,(SELECT count(*) FROM drills WHERE due<=?1) due FROM games",[today])?.remove(0))
}
pub fn insights(db: &Db, tag: &str, f: &V) -> Result<V> {
    let today = Local::now().date_naive().to_string();
    let side = f["side"].as_str().unwrap_or("");
    let eco = f["eco"].as_str().unwrap_or("");
    let mode = f["mode"].as_str().unwrap_or("");
    let offset = f["offset"].as_i64().unwrap_or(0).max(0);
    // Only untouched drills have an empty due date. Scheduled reviews
    // stay in history, even after their next review date passes.
    let scope = "FROM review_tags d JOIN games g ON g.id=d.game
        WHERE (?1='' OR side=?1) AND (?2='' OR eco=?2) AND CASE ?4
          WHEN 'new' THEN due=''
          WHEN 'missed' THEN due<>'' AND box=0
          WHEN 'solved' THEN box>0
          WHEN 'due' THEN due<=?3
          ELSE 1 END";
    let group = query(
        db,
        &format!(
            "SELECT theme,count(*) n,count(distinct game) games,
        sum(due<=?3) due, count(distinct case when side='w' then game end) white
        {scope} GROUP BY theme ORDER BY games DESC,n DESC,theme"
        ),
        params![side, eco, today, mode],
    )?;
    let filtered = format!("{scope} AND (?5='' OR theme=?5)");
    let args = params![side, eco, today, mode, tag];
    let total: i64 = db.query_row(&format!("SELECT count(*) {filtered}"), args, |r| r.get(0))?;
    // Extract only visible positions, after sorting and paging the lightweight rows.
    // Give a dashboard example priority only within the requested practice set.
    let order = "ORDER BY (game=?7 AND ply=?8) DESC,
        CASE WHEN due='' THEN 1 ELSE 0 END,due,box,dropby DESC,game DESC,ply";
    let items = query(
        db,
        &format!(
            "WITH page AS MATERIALIZED (
        SELECT d.*,white,black,played,side,opening,source,eco {filtered}
        {order} LIMIT 12 OFFSET ?6)
        SELECT p.*,json_extract(g.data,'$['||(p.ply-1)||'].fen') fen
        FROM page p JOIN games g ON g.id=p.game
        {order}"
        ),
        params![
            side,
            eco,
            today,
            mode,
            tag,
            offset,
            f["game"].as_i64(),
            f["ply"].as_i64()
        ],
    )?;
    Ok(json!({"group":group,"items":items,"total":total}))
}
pub fn matches(db: &Db, f: &str, id: i64) -> Result<V> {
    Ok(V::Array(query(
        db,
        "SELECT game,min(ply) ply,white,black,side,played,result,source FROM positions JOIN games INDEXED BY summaries ON game=id WHERE pos=? AND game<>? GROUP BY game ORDER BY played DESC LIMIT 30",
        params![key(f), id],
    )?))
}
pub fn related(db: &Db, id: i64, ply: usize) -> Result<V> {
    let g = game(db, id)?;
    let rows = g["data"].as_array().unwrap();
    ensure!(ply < rows.len(), "Move outside game");
    let r = &rows[ply];
    let book = rows
        .iter()
        .take(41)
        .enumerate()
        .skip(1)
        .filter(|(_, r)| BOOK.contains_key(key(r["fen"].as_str().unwrap())))
        .map(|(i, _)| i)
        .last()
        .unwrap_or(0);
    let family = g["opening"]
        .as_str()
        .unwrap_or("")
        .split(':')
        .next()
        .unwrap_or("");
    let drop = r["drop"].as_f64().unwrap_or(0.);
    let fields = "g.id game,g.source,g.side,g.white,g.black,g.result,g.played,g.level";
    let mut groups = vec![];
    let collect =
        |groups: &mut Vec<V>, kind: &str, label: &str, sql: String, filter: &str| -> Result<()> {
            let (n, white): (i64, Option<i64>) = db.query_row(
                &format!("SELECT count(*),sum(side='w') FROM ({sql})"),
                params![filter, id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?;
            if n == 0 {
                return Ok(());
            }
            let mut games = query(
                db,
                &format!("SELECT * FROM ({sql}) ORDER BY played DESC,game DESC LIMIT 20"),
                params![filter, id],
            )?;
            if kind == "position" {
                let mut reply = db.prepare("SELECT json_extract(data,?) FROM games WHERE id=?")?;
                for x in &mut games {
                    let idx = x["ply"].as_i64().unwrap() + 1;
                    x["reply"] =
                        json!(reply.query_row(
                            params![format!("$[{idx}].san"), x["game"].as_i64()],
                            |r| r.get::<_, Option<String>>(0)
                        )?);
                }
            }
            groups.push(json!({"kind":kind,"label":label,"n":n,"white":white,"games":games}));
            Ok(())
        };
    if ply > 0 {
        let tag = r["theme"].as_str().unwrap_or("");
        if r["white"] == (g["side"] == "w")
            && r["checked"] == true
            && drop >= 10.
            && !tag.ends_with(" decision")
            && !matches!(
                tag,
                "" | "Game over" | "Checkmate" | "Exchange" | "Capture allowed"
            )
        {
            collect(
                &mut groups,
                "theme",
                tag,
                format!(
                    "SELECT {fields},min(d.ply) ply FROM review_tags d JOIN games g ON g.id=d.game WHERE d.theme=? AND g.id<>? GROUP BY g.id"
                ),
                tag,
            )?;
        }
        let origin = ply - usize::from(drop >= 5.);
        if origin > 0 {
            collect(
                &mut groups,
                "position",
                "Same position",
                format!(
                    "SELECT {fields},min(p.ply) ply FROM positions p JOIN games g INDEXED BY summaries ON g.id=p.game WHERE p.pos=? AND p.game<>? GROUP BY p.game"
                ),
                key(rows[origin]["fen"].as_str().unwrap()),
            )?;
        }
    }
    if let Some(choice) = crate::personal::choice(db, &g, ply)? {
        groups.push(choice);
    }
    if family != "Unclassified opening" && (ply == 0 || ply == book) {
        collect(
            &mut groups,
            "opening",
            family,
            format!(
                "SELECT {fields},NULL ply FROM games g WHERE substr(opening,1,instr(opening||':',':')-1)=? AND id<>?"
            ),
            family,
        )?;
    }
    Ok(json!({"book":book,"groups":groups}))
}

// The original Python archive hashed an ASCII-escaped JSON list with spaced separators.
pub fn digest(values: &[&str]) -> String {
    let mut hash = Sha256::new();
    hash.update(b"[");
    for (i, s) in values.iter().enumerate() {
        if i > 0 {
            hash.update(b", ")
        }
        for c in serde_json::to_string(s).unwrap().chars() {
            if c < '\u{7f}' {
                hash.update([c as u8])
            } else {
                for u in c.encode_utf16(&mut [0; 2]) {
                    hash.update(format!("\\u{u:04x}"));
                }
            }
        }
    }
    hash.update(b"]");
    format!("{:x}", hash.finalize())
}
fn remote(g: &Game) -> Option<String> {
    static CC: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"^https?://(?:www\.)?chess\.com/game/(live|daily)/([\w-]+)").unwrap()
    });
    static LI: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"^https?://lichess\.org/(?:game/)?([a-zA-Z0-9]{8})(?:[/?#]|$)").unwrap()
    });
    if let Some(c) = CC.captures(g.tag("Link")) {
        return Some(format!("chess.com/{}/{}", &c[1], &c[2]));
    }
    LI.captures(g.tag("Site"))
        .map(|c| format!("lichess/{}", &c[1]))
}
pub fn store(db: &Db, g: &Game, source: &str, user: &str, side: &str) -> Result<Option<i64>> {
    let (w, b) = (g.tag("White"), g.tag("Black"));
    let found = |p: &str| user.split(',').any(|s| p.eq_ignore_ascii_case(s.trim()));
    let side = if user.is_empty() {
        side
    } else if found(w) {
        "w"
    } else if found(b) {
        "b"
    } else {
        return Ok(None);
    };
    let remote = remote(g);
    let source = match remote.as_deref() {
        Some(k) if k.starts_with("lichess/") => "Lichess",
        Some(k) if k.starts_with("chess.com/") => "Chess.com",
        _ => source,
    };
    if let Some(ref k) = remote {
        if db
            .prepare_cached("SELECT 1 FROM game_keys WHERE remote=?")?
            .exists([k])?
        {
            return Ok(None);
        }
    }
    let mut date = g
        .tags
        .get("UTCDate")
        .map_or(g.tag("Date"), String::as_str)
        .replace('.', "-");
    if date.contains('?') {
        date.clear()
    }
    let utc = g.tag("UTCTime");
    let mut parts = vec![w, b, &date, utc, g.rows[0]["fen"].as_str().unwrap()];
    parts.extend(g.rows.iter().skip(1).map(|r| r["uci"].as_str().unwrap()));
    let hash = digest(&parts);
    let old: Option<i64> = db
        .query_row("SELECT id FROM games WHERE fingerprint=?", [&hash], |r| {
            r.get(0)
        })
        .optional()?;
    let id = if let Some(id) = old {
        id
    } else {
        db.execute("INSERT INTO games(fingerprint,white,black,played,opening,eco,result,source,side,pgn,data,utc) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
    params![hash,w,b,date,g.opening,g.eco,g.tag("Result"),source,side,g.pgn(),serde_json::to_string(&g.rows)?,utc])?;
        let id = db.last_insert_rowid();
        let mut stmt = db.prepare_cached("INSERT INTO positions VALUES(?,?,?)")?;
        for (i, r) in g.rows.iter().enumerate().skip(1) {
            stmt.execute(params![key(r["fen"].as_str().unwrap()), id, i as i64])?;
        }
        id
    };
    if let Some(k) = remote {
        if old.is_some() {
            db.execute(
                "UPDATE games SET source=? WHERE id=? AND source NOT IN ('Lichess','Chess.com')",
                params![source, id],
            )?;
        }
        db.execute("INSERT INTO game_keys VALUES(?,?)", params![k, id])?;
    }
    Ok(old.is_none().then_some(id))
}
pub fn save(db: &mut Db, g: &V, level: i64) -> Result<()> {
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let id = g["id"].as_i64().unwrap();
    // Another review may have finished while this one was searching.
    let saved: i64 = tx.query_row("SELECT level FROM games WHERE id=?", [id], |r| r.get(0))?;
    if saved >= level {
        return Ok(());
    }
    let rows = g["data"].as_array().unwrap();
    let mut n = 0;
    tx.execute_batch(
        "CREATE TEMP TABLE IF NOT EXISTS kept(ply INTEGER PRIMARY KEY);DELETE FROM kept;",
    )?;
    for (ply, r) in rows.iter().enumerate().skip(1) {
        if r["checked"] == true
            && r["white"] == (g["side"] == "w")
            && r["drop"].as_f64().unwrap_or_default() >= 10.
            && !r["theme"].is_null()
            && rows[ply - 1]["pv"][0].is_string()
        {
            tx.execute("INSERT INTO drills(game,ply,theme,dropby) VALUES(?,?,?,?) ON CONFLICT(game,ply) DO UPDATE SET theme=excluded.theme,dropby=excluded.dropby",params![id,ply as i64,r["theme"].as_str(),r["drop"].as_f64()])?;
            tx.execute("INSERT INTO kept VALUES(?)", [ply as i64])?;
            n += 1;
        }
    }
    tx.execute(
        "DELETE FROM drills WHERE game=? AND ply NOT IN (SELECT ply FROM kept)",
        [id],
    )?;
    tx.execute(
        "UPDATE games SET data=?,level=?,errors=? WHERE id=?",
        params![serde_json::to_string(rows)?, level, n, id],
    )?;
    tx.commit()?;
    Ok(())
}
pub fn attempt(db: &mut Db, id: i64, ply: usize, correct: bool) -> Result<bool> {
    let today = Local::now().date_naive();
    let tx = db.transaction()?;
    let old: Option<i64> = tx
        .query_row(
            "SELECT box FROM drills WHERE game=? AND ply=? AND due<=?",
            params![id, ply as i64, today.to_string()],
            |r| r.get(0),
        )
        .optional()?;
    let Some(old) = old else { return Ok(false) };
    let bx = if correct { (old + 1).min(5) } else { 0 };
    let due = today + Days::new([0, 1, 3, 7, 14, 30][bx as usize]);
    tx.execute(
        "UPDATE drills SET box=?,due=? WHERE game=? AND ply=?",
        params![bx, due.to_string(), id, ply as i64],
    )?;
    tx.execute("INSERT INTO attempts VALUES(?,?,?,?) ON CONFLICT(day,game,ply) DO UPDATE SET correct=max(correct,excluded.correct)",params![today.to_string(),id,ply as i64,correct])?;
    tx.commit()?;
    Ok(true)
}

#[cfg(test)]
mod filter_tests {
    use super::*;
    #[test]
    fn review_scope_matches_filtered_library() -> Result<()> {
        let db = Db::open_in_memory()?;
        db.execute_batch(include_str!("schema.sql"))?;
        db.execute_batch("ALTER TABLE games ADD COLUMN utc TEXT DEFAULT '';
            WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x<60)
            INSERT INTO games (id,side,eco,level) SELECT x,'w','B01',0 FROM n;
            INSERT INTO games (id,side,eco,level) VALUES(61,'w','B01',1),(62,'b','B01',0),(63,'w','C40',0);")?;
        let page = library(&db, "B01", 50, "w", &V::Null)?;
        assert_eq!(page["total"], 61);
        assert_eq!(page["unreviewed"], 60);
        assert_eq!(page["games"].as_array().unwrap().len(), 11);
        assert_eq!(
            unreviewed(&db, "B01", "w", 10, &V::Null)?,
            (51..=60).rev().collect::<Vec<_>>()
        );
        assert_eq!(unreviewed(&db, "B01", "w", 50, &V::Null)?.len(), 50);
        assert_eq!(unreviewed(&db, "B01", "b", 0, &V::Null)?, vec![62]);
        assert_eq!(unreviewed(&db, "", "", 0, &V::Null)?.len(), 62);
        assert!(unreviewed(&db, "", "", 11, &V::Null).is_err());
        Ok(())
    }
}
