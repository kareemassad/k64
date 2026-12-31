//! Explicit local checks only. Never use a live library as a write target.
use k64::{App, chess::Parser, db};
use rusqlite::{Connection, OpenFlags};
use serde_json::Value;
use std::{
    thread,
    time::{Duration, Instant},
};

fn source() -> Connection {
    let path =
        std::env::var_os("K64_TEST_ARCHIVE").expect("Set K64_TEST_ARCHIVE to the SQLite file");
    Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap()
}

#[test]
#[ignore = "requires an existing archive"]
fn replay_archive() {
    let source = source();
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("copy.sqlite3");
    source
        .execute("VACUUM INTO ?1", [path.to_str().unwrap()])
        .unwrap();
    db::init(&path).unwrap();
    let mut dest = db::connect(&path).unwrap();
    let tx = dest.transaction().unwrap();
    let mut stmt = source
        .prepare("SELECT id,pgn,data,eco,opening FROM games")
        .unwrap();
    let mut rows = stmt.query([]).unwrap();
    let (mut games, mut positions, mut mismatches, mut duplicates) = (0, 0, 0, 0);
    while let Some(row) = rows.next().unwrap() {
        let pgn: String = row.get(1).unwrap();
        let data: Vec<Value> = serde_json::from_str(&row.get::<_, String>(2).unwrap()).unwrap();
        let mut reader = pgn_reader::Reader::new(pgn.as_bytes());
        let game = reader
            .read_game(&mut Parser)
            .unwrap()
            .unwrap()
            .expect("Missing game");
        let ok = game.rows.len() == data.len()
            && game.rows.iter().zip(&data).all(|(new, old)| {
                new.as_object()
                    .unwrap()
                    .iter()
                    .all(|(key, v)| old[key] == *v)
            })
            && game.eco == row.get::<_, String>(3).unwrap()
            && game.opening == row.get::<_, String>(4).unwrap();
        if !ok {
            mismatches += 1;
        }
        if db::store(&tx, &game, "PGN", "", "w").unwrap().is_some() {
            duplicates += 1;
        }
        games += 1;
        positions += game.rows.len() - 1;
    }
    println!("{games} games, {positions} plies, {mismatches} different, {duplicates} duplicates");
    assert_eq!((mismatches, duplicates), (0, 0));
}

#[test]
#[ignore = "contacts the saved chess sites and syncs only a disposable copy"]
fn incremental_sync() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("copy.sqlite3");
    source()
        .execute("VACUUM INTO ?1", [path.to_str().unwrap()])
        .unwrap();
    let app = App::new(path, dir.path().join("unused")).unwrap();
    let stats = || {
        app.call("stats", vec![]).unwrap()["total"]
            .as_u64()
            .unwrap()
    };
    let before = stats();
    let start = Instant::now();
    app.call("sync", vec![]).unwrap();
    while app.call("state", vec![]).unwrap()["importing"] == true {
        assert!(start.elapsed() < Duration::from_secs(210));
        thread::sleep(Duration::from_millis(100));
    }
    let profiles = app.call("accounts", vec![]).unwrap();
    for p in profiles.as_object().unwrap().values() {
        let status = p["status"].as_str().unwrap();
        println!("{} {status}", p["site"]);
        assert!(status == "Up to date" || status.ends_with(" new"));
    }
    println!("{before} games before, {} after", stats());
    app.stop();
}

#[test]
#[ignore = "requires an existing archive"]
fn import_benchmark() {
    let source = source();
    let sample:String=source.query_row("SELECT group_concat(pgn, char(10)||char(10)) FROM (SELECT pgn FROM games WHERE id % 25=0 ORDER BY id)",[],|r|r.get(0)).unwrap();
    let mut timings = vec![];
    for _ in 0..3 {
        let dir = tempfile::tempdir().unwrap();
        let app = App::new(dir.path().join("games.sqlite3"), dir.path().join("unused")).unwrap();
        let args = vec![
            "PGN".into(),
            "".into(),
            "w".into(),
            sample.clone().into(),
            0.into(),
        ];
        let t = Instant::now();
        app.call("import", args).unwrap();
        while app.call("state", vec![]).unwrap()["importing"] == true {
            assert!(t.elapsed() < Duration::from_secs(120));
            thread::sleep(Duration::from_millis(1));
        }
        timings.push(t.elapsed());
        let n = app.call("stats", vec![]).unwrap()["total"]
            .as_u64()
            .unwrap();
        println!("Imported {n} games in {:?}", timings.last().unwrap());
        app.stop();
    }
    timings.sort();
    println!("Median {:?}", timings[1]);
}
