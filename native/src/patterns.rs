use crate::{db::query, personal::codes};
use anyhow::Result;
use rusqlite::{Connection, params};
use serde_json::{Value as V, json};

// Results cover the library. Only completed reviews contribute mistake evidence.
// Each theme counts once per game, regardless of how many drills it generated.
pub fn report(db: &Connection, eco: &str, side: &str, requested: &str) -> Result<V> {
    let tx = db.unchecked_transaction()?;
    let codes = codes(&tx)?;
    let scores = query(&tx, "SELECT eco,side,count(*) n,sum(level>0) reviewed,
        sum(CASE WHEN (side='w' AND result='1-0') OR (side='b' AND result='0-1') THEN 1 ELSE 0 END) wins,
        count(CASE WHEN result='1/2-1/2' THEN 1 END) draws,
        count(CASE WHEN result IN ('1-0','0-1','1/2-1/2') THEN 1 END) finished
        FROM games GROUP BY eco,side", [])?;
    let summary = query(
        &tx,
        "SELECT count(*) total, count(CASE WHEN level>0 THEN 1 END) reviewed,
        count(CASE WHEN level>0 AND date(played) IS NOT NULL THEN 1 END) dated
        FROM games WHERE (?1='' OR eco=?1) AND (?2='' OR side=?2)",
        params![eco, side],
    )?
    .remove(0);
    // Compare the same number of dated reviews on both sides of the split.
    let window = (summary["dated"].as_i64().unwrap_or_default() / 2).min(50);
    let themes = query(
        &tx,
        "WITH reviewed AS MATERIALIZED (
        SELECT id, row_number() OVER (ORDER BY date(played) DESC,utc DESC,id DESC) recency
        FROM games WHERE level>0 AND (?1='' OR eco=?1) AND (?2='' OR side=?2)
    ), per_game AS (
        SELECT d.game,d.theme,min(d.ply) first_ply,r.recency,
            sum(d.due='') fresh,sum(d.due<>'' AND d.box=0) missed
        FROM reviewed r JOIN review_tags d ON r.id=d.game
        GROUP BY d.game,d.theme
    )
    SELECT theme,count(*) games,sum(fresh) fresh,sum(missed) missed,
        sum(first_ply<=20) early,sum(first_ply BETWEEN 21 AND 40) middle,
        sum(first_ply BETWEEN 41 AND 60) late,sum(first_ply>60) long,
        sum(recency<=?3) recent,sum(recency>?3 AND recency<=2*?3) previous
    FROM per_game GROUP BY theme ORDER BY games DESC,theme",
        params![eco, side, window],
    )?;

    // Prefer a concrete recurring tactic over a generic phase label.
    let selected = themes
        .iter()
        .find(|t| t["theme"] == requested)
        .or_else(|| {
            themes.iter().find(|t| {
                t["games"].as_i64().unwrap_or(0) >= 2
                    && matches!(
                        t["theme"].as_str(),
                        Some(
                            "Mate allowed"
                                | "Missed mate"
                                | "Fork"
                                | "Loose piece"
                                | "Forcing check"
                                | "Exchange"
                        )
                    )
            })
        })
        .or_else(|| themes.first());
    let example = if let Some(t) = selected {
        // A repeated move needs both the same starting board and the same
        // resulting board. Missing pre-move keys (ply 1) stay separate.
        query(&tx,"WITH candidates AS (
            SELECT d.game,d.ply,d.due,g.played,g.utc,a.pos before,b.pos after
            FROM review_tags d JOIN games g ON g.id=d.game
            LEFT JOIN positions a ON a.game=d.game AND a.ply=d.ply-1
            LEFT JOIN positions b ON b.game=d.game AND b.ply=d.ply
            WHERE g.level>0 AND (?1='' OR g.eco=?1) AND (?2='' OR g.side=?2) AND d.theme=?3
        ), repeated AS (
            SELECT game,ply,count(DISTINCT game) repeats,
                max(printf('%d:%s:%s:%020d',due='',played,utc,game)) priority
            FROM candidates GROUP BY before,after,CASE WHEN before IS NULL OR after IS NULL THEN game END
            ORDER BY repeats DESC,priority DESC,ply LIMIT 1
        )
        SELECT r.game,r.ply,r.repeats,g.side,g.white,g.black,g.eco,g.opening,
            json_extract(g.data,'$['||r.ply||'].line') line,
            json_extract(g.data,'$['||r.ply||'].san') san,
            json_extract(g.data,'$['||r.ply||'].number') number
        FROM repeated r JOIN games g ON g.id=r.game",params![eco,side,t["theme"].as_str()])?.pop()
    } else {
        None
    };
    tx.commit()?;
    Ok(
        json!({"codes":codes,"scores":scores,"summary":summary,"window":window,
        "themes":themes,"focus":selected,"example":example}),
    )
}
