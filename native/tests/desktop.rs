use k64::{
    App,
    chess::{Parser, preview},
    coach, db,
    engine::History,
};
use serde_json::{Value as V, json};
use std::{
    path::PathBuf,
    sync::Arc,
    thread,
    time::{Duration, Instant},
};
const LESSON: &str = "[White \"White\"]\n[Black \"Black\"]\n\n1. e4 d5 2. exd5 Qxd5 3. Nc3 Qa5 4. d4 Nf6 5. Nf3 c6 6. Bc4 Bf5 7. Bd2 e6 8. Nd5 exd5 9. Bxa5 *";
struct Fixture {
    app: Arc<App>,
    _folder: tempfile::TempDir,
}
impl Fixture {
    fn new() -> Self {
        let tmp = tempfile::tempdir().unwrap();
        let engine = std::env::var_os("K64_TEST_ENGINE")
            .map(PathBuf::from)
            .unwrap_or_else(|| {
                PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(if cfg!(windows) {
                    "../assets/stockfish.exe"
                } else {
                    "../assets/stockfish"
                })
            });
        let app = App::new(tmp.path().join("games.sqlite3"), engine).unwrap();
        Self { app, _folder: tmp }
    }
    fn call(&self, op: &str, args: V) -> V {
        self.app.call(op, args.as_array().unwrap().clone()).unwrap()
    }
    fn idle(&self) {
        let t = Instant::now();
        loop {
            let s = self.call("state", json!([]));
            if s["importing"] == false && s["queued"] == 0 {
                return;
            }
            assert!(t.elapsed() < Duration::from_secs(60), "{s}");
            thread::sleep(Duration::from_millis(15))
        }
    }
    fn add(&self, text: &str, user: &str) {
        assert_eq!(
            self.call("import", json!(["PGN", user, "b", text, 0])),
            true
        );
        self.idle()
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        self.app.stop();
    }
}
#[test]
fn dedup_and_side() {
    let f = Fixture::new();
    f.add(LESSON, "NotInGame");
    f.add(&format!("{LESSON}\n\n{LESSON}"), "other,black");
    assert_eq!(f.call("stats", json!([]))["total"], 1);
    assert_eq!(
        f.call("library", json!(["Scandinavian", 0]))["games"][0]["side"],
        "b"
    );
    assert_eq!(f.call("opening", json!(["B01"]))["sides"][0]["n"], 1);
    assert_eq!(f.call("recent", json!([]))["level"], 0);
}
#[test]
fn remote_ids() {
    let f = Fixture::new();
    let pgn = format!("[Site \"https://lichess.org/game/1234abcd\"]\n{LESSON}");
    f.add(&pgn, "");
    f.add(&pgn.replace("/game/", "/").replace("Black", "Someone"), "");
    assert_eq!(f.call("stats", json!([]))["total"], 1);
}
#[test]
fn transpositions() {
    let f = Fixture::new();
    f.add("1. Nf3 d5 2. d4 Nf6 *\n\n1. d4 Nf6 2. Nf3 d5 *", "");
    let data = f.call("game", json!([1]));
    assert_eq!(
        f.call("match", json!([data["data"][4]["fen"], 1]))[0]["game"],
        2
    );
    assert_eq!(
        f.call("match", json!([data["data"][3]["fen"], 1])),
        json!([])
    );
    let g = f.call("related", json!([1, 4]));
    assert_eq!(g["groups"][0]["kind"], "position");
    assert_eq!(g["groups"][0]["games"][0]["ply"], 4);
}
#[test]
fn coaching_geometry() {
    let f = Fixture::new();
    for i in [13, 14] {
        let v = f.call("coach", json!([0, i]));
        assert!(v["facts"].as_array().unwrap().iter().any(|x| x["title"]
            == "A hidden line to the queen"
            && x["arrow"] == json!(["d2", "a5"])));
    }
    let v = f.call("coach", json!([0, 15]));
    assert_eq!(v["facts"][0]["title"], "Discovered attack");
    let mut data = f.call("game", json!([0]))["data"]
        .as_array()
        .unwrap()
        .clone();
    data[15]["fen"] = data[13]["fen"].clone();
    assert!(History::at(&data, 15).is_err());
}
#[test]
fn custom_positions() {
    for (fen, expected) in [
        (
            "4k3/8/2p5/8/3P3P/8/8/R3K3 w - - 0 1",
            vec![
                "Passed pawn",
                "Isolated pawn",
                "A possible pawn break",
                "Rook activity",
            ],
        ),
        (
            "4r1k1/8/8/8/8/8/4N3/4K3 w - - 0 1",
            vec!["Pinned to the king"],
        ),
    ] {
        let p = History::at(&[json!({"fen":fen})], 0).unwrap();
        let facts = coach::facts(&p);
        for title in expected {
            assert!(facts.iter().any(|x| x["title"] == title), "{title}")
        }
    }
}
#[test]
fn custom_start_promotion_and_mate() {
    let p = preview("8/6k1/8/8/8/8/1p6/4K3 b - - 0 42", &[json!("b2b1q")]).unwrap();
    assert_eq!(p[0]["san"], "b1=Q+");
    let f = Fixture::new();
    f.add("1. f3 e5 2. g4 Qh4# 0-1", "");
    assert_eq!(
        f.call("coach", json!([1, 4]))["facts"][0]["title"],
        "Checkmate"
    );
}
#[test]
fn account_validation_and_startup() {
    let f = Fixture::new();
    assert!(
        f.call("sync", json!([{"Lichess":"bad/name"},true,false]))
            .as_str()
            .unwrap()
            .contains("Lichess")
    );
    assert_eq!(f.call("accounts", json!([])), json!({}));
    let db = db::connect(&f.app.path).unwrap();
    db.execute(
        "INSERT INTO accounts(site,user,auto) VALUES('Chess.com','sample',0)",
        [],
    )
    .unwrap();
    f.call("startup", json!([]));
    assert_eq!(f.call("state", json!([]))["importing"], false);
    f.call("sync", json!([{}, true, false]));
    assert_eq!(f.call("accounts", json!([])), json!({}));
}
#[test]
fn identical_start_and_repetition() {
    let f = Fixture::new();
    f.add(
        "1.Nf3 Nf6 2.Ng1 Ng8 3.Nf3 Nf6 4.Ng1 Ng8 5.Nf3 Nf6 6.Ng1 Ng8 7.Nf3 Nf6 8.Ng1 Ng8 1/2-1/2",
        "",
    );
    assert_eq!(f.call("coach", json!([1, 12]))["terminal"], false);
    assert_eq!(f.call("coach", json!([1, 16]))["terminal"], true);
}
#[test]
fn review_and_drills() {
    let f = Fixture::new();
    f.add(LESSON, "");
    let g = f.call("review", json!([1]));
    assert_eq!(g["level"], 1);
    assert_eq!(g["data"][16]["grade"], "Blunder");
    assert_eq!(g["data"][16]["theme"], "Loose piece");
    assert_eq!(
        f.call("answer", json!([1, 16, "e6d5", false]))["correct"],
        false
    );
    assert_eq!(
        f.call("answer", json!([1, 16, "a5d8", false]))["correct"],
        true
    );
    assert_eq!(f.call("stats", json!([]))["daily"], 1);
    assert_eq!(f.call("stats", json!([]))["due"], 0);
    f.call("analyze", json!([1, true]));
    f.idle();
    assert_eq!(f.call("game", json!([1]))["level"], 2);
    assert_eq!(f.call("stats", json!([]))["due"], 0);
}
#[test]
fn comparison_cache() {
    let f = Fixture::new();
    let args = json!([0, 15, true, "e6d5"]);
    let a = f.call("coach", args.clone());
    assert_eq!(a["lines"][0]["san"], "Qd8");
    assert!(
        a["lines"]
            .as_array()
            .unwrap()
            .iter()
            .any(|l| l["san"] == "exd5")
    );
    assert_eq!(a, f.call("coach", args));
}
#[test]
fn reimport_normalized() {
    let f = Fixture::new();
    f.add(LESSON, "");
    let db = db::connect(&f.app.path).unwrap();
    let pgn: String = db
        .query_row("SELECT pgn FROM games", [], |r| r.get(0))
        .unwrap();
    let mut reader = pgn_reader::Reader::new(pgn.as_bytes());
    let game = reader.read_game(&mut Parser).unwrap().unwrap().unwrap();
    assert_eq!(game.rows.len(), 18);
    assert!(db::store(&db, &game, "PGN", "", "b").unwrap().is_none());
}

#[test]
fn same_decision_uses_color_first_occurrence_and_real_replies() {
    let f = Fixture::new();
    let games = [
        ("one", "1. Nf3 d5 2. d4 Nf6 3. c4 e6 *"),
        ("transposed", "1. d4 Nf6 2. Nf3 d5 3. c4 e6 *"),
        ("different", "1. Nf3 d5 2. d4 Nf6 3. c4 c6 *"),
        ("ended", "1. Nf3 d5 2. d4 Nf6 3. c4 *"),
        (
            "repeat",
            "1. Nf3 d5 2. d4 Nf6 3. c4 Ng8 4. Ng1 Nf6 5. Nf3 e6 *",
        ),
    ];
    for (name, line) in games {
        f.add(
            &format!("[White \"{name}\"]\n[Black \"Me\"]\n\n{line}"),
            "Me",
        );
    }
    f.add(
        "[White \"Me\"]\n[Black \"other\"]\n\n1. Nf3 d5 2. d4 Nf6 3. c4 e6 *",
        "Me",
    );
    let groups = f.call("related", json!([1, 6]));
    let record = groups["groups"]
        .as_array()
        .unwrap()
        .iter()
        .find(|x| x["kind"] == "choice")
        .unwrap();
    assert_eq!(record["total"], 3);
    assert_eq!(record["n"], 1);
    assert_eq!(record["flagged"], 0);
    assert_eq!(record["games"][0]["game"], 2);
    assert_eq!(record["games"][0]["ply"], 6);
    assert!(
        !f.call("related", json!([1, 5]))["groups"]
            .as_array()
            .unwrap()
            .iter()
            .any(|x| x["kind"] == "choice")
    );
}

#[test]
fn opening_coach_counts_distinct_checked_games_per_color() {
    let db = rusqlite::Connection::open_in_memory().unwrap();
    db.execute_batch(include_str!("../src/schema.sql")).unwrap();
    db.execute_batch(
        "INSERT INTO games(id,eco,side,level,opening,result) VALUES
       (1,'B01','w',1,'Scandinavian','0-1'),(2,'B01','w',2,'Scandinavian','1-0'),
       (3,'B01','b',1,'Scandinavian','1-0'),(4,'B01','w',0,'Scandinavian','1-0'),
       (5,'C20','w',1,'Other','1-0');
       INSERT INTO drills(game,ply,theme,dropby) VALUES
       (1,5,'Fork',16),(1,9,'Fork',15),(2,25,'Fork',23),(3,10,'Fork',13),
       (4,11,'Fork',11),(5,7,'Fork',20),(2,11,'Loose piece',9),(1,13,'Loose piece',14),
       (1,15,'Capture allowed',11),(2,17,'Capture allowed',15);",
    )
    .unwrap();
    let data = k64::personal::opening(&db, "B01").unwrap();
    assert_eq!(data["themes"], json!([]));
    assert_eq!(data["codes"][0]["n"], 4);
    db.execute(
        "INSERT INTO drills(game,ply,theme,dropby) VALUES(2,21,'Fork',12)",
        [],
    )
    .unwrap();
    let data = k64::personal::opening(&db, "B01").unwrap();
    assert_eq!(
        data["themes"],
        json!([{"games":2,"side":"w","theme":"Fork"}])
    );
    let examples = k64::personal::examples(&db, "B01", "w", "Fork").unwrap();
    assert_eq!(examples.as_array().unwrap().len(), 2);
    assert_eq!(examples[1]["ply"], 5);
}

#[test]
fn recaptures_are_not_evidence_of_hanging_pieces() {
    let f = Fixture::new();
    f.add("1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Bxc6 dxc6 *", "");
    let game = f.call("game", json!([1]));
    let mut r = game["data"][7].clone();
    r["pv"] = json!(["d7c6"]);
    assert_eq!(coach::detail(&game["data"][6], &r).unwrap().0, "Exchange");
    r["theme"] = json!("Loose piece");
    let db = rusqlite::Connection::open_in_memory().unwrap();
    db.execute_batch(include_str!("../src/schema.sql")).unwrap();
    let mut data = game["data"].clone();
    data[7] = r;
    db.execute(
        "INSERT INTO games(id,eco,data,side,level) VALUES(1,'C68',?,'w',1)",
        [data.to_string()],
    )
    .unwrap();
    db.execute(
        "INSERT INTO drills(game,ply,theme,dropby) VALUES(1,7,'Loose piece',12)",
        [],
    )
    .unwrap();
    assert_eq!(
        db.query_row("SELECT theme FROM review_tags", [], |row| row
            .get::<_, String>(0))
            .unwrap(),
        "Exchange"
    );
    assert_eq!(db::game(&db, 1).unwrap()["data"][7]["theme"], "Exchange");
}

#[test]
fn checking_capture_explains_only_a_real_defender() {
    for (rank, defended) in [("2q5", true), ("8", false)] {
        let b = k64::chess::position(&format!("4k3/{rank}/3b4/8/8/8/7P/6K1 b - - 0 1")).unwrap();
        let m = k64::chess::parse(&b, "d6h2").unwrap();
        let effect = coach::effect(&b, m);
        assert_eq!(effect.contains("queen on c7 covers h2"), defended);
        let line = preview(&k64::chess::fen(&b), &[json!("d6h2")]).unwrap();
        let legal = k64::chess::legal(line[0]["fen"].as_str().unwrap()).unwrap();
        assert_eq!(
            legal.as_array().unwrap().contains(&json!("g1h2")),
            !defended
        );
    }
}
fn depth_idle(f: &Fixture) {
    let t = Instant::now();
    loop {
        let s = f.call("state", json!([]));
        if s["depth"].is_null() {
            return;
        }
        assert!(t.elapsed() < Duration::from_secs(300), "{s}");
        thread::sleep(Duration::from_millis(25));
    }
}

#[test]
fn depth_queue_and_cancellation() {
    let f = Fixture::new();
    f.add(LESSON, "");
    let saved = f.call("review", json!([1]));
    for args in [
        vec![1, 20, 0],
        vec![1, 20, 5],
        vec![1, 15, 1],
        vec![1, 31, 1],
        vec![1, 55, 2],
        vec![0, 20, 1],
    ] {
        assert!(
            f.app
                .call("deepen", args.into_iter().map(V::from).collect())
                .is_err()
        );
    }
    assert_eq!(f.call("deepen", json!([1, 20, 1])), true);
    assert_eq!(f.call("deepen", json!([1, 20, 1])), false);
    assert_eq!(f.call("deepen", json!([1, 22, 1])), true);
    assert_eq!(f.call("state", json!([]))["depth"]["waiting"], 1);
    f.call("stopDepth", json!([]));
    depth_idle(&f);
    assert_eq!(saved, f.call("game", json!([1])));
}

#[test]
fn depth_review_respects_terminal_position() {
    let f = Fixture::new();
    f.add(
        "[SetUp \"1\"]\n[FEN \"7k/8/6K1/8/8/8/8/2Q5 w - - 0 1\"]\n\n1. Qc8# 1-0",
        "",
    );
    let first = f.call("review", json!([1]));
    for depth in [16, 21, 25, 30] {
        assert_eq!(
            f.call(
                "deepen",
                json!([1, depth, k64::depth::worker_limit().min(2)])
            ),
            true
        );
        depth_idle(&f);
        let game = f.call("game", json!([1]));
        assert_eq!(game["level"], depth, "{}", f.call("state", json!([])));
        assert_eq!(game["data"][0]["depth"], depth);
    }
    let g = f.call("game", json!([1]));
    assert_eq!(f.call("focus", json!([1, 0, 30, 1]))["depth"], 30);
    assert_eq!(g["data"][1]["depth"], 0);
    assert_eq!(g["data"][1]["mate"], 0);
    db::save(&mut db::connect(&f.app.path).unwrap(), &first, 1).unwrap();
    assert_eq!(f.call("game", json!([1]))["level"], 30);
}

#[test]
fn cancellable_position_analysis() {
    let f = Fixture::new();
    let app = f.app.clone();
    let task =
        thread::spawn(move || app.call("focus", vec![json!(0), json!(0), json!(30), json!(9)]));
    let start = Instant::now();
    loop {
        if f.call("state", json!([]))["focus"][0] == 9 {
            break;
        }
        assert!(start.elapsed() < Duration::from_secs(15));
        thread::sleep(Duration::from_millis(15));
    }
    f.call("stopFocus", json!([9]));
    assert!(task.join().unwrap().is_err());
    assert!(f.call("state", json!([]))["focus"].is_null());
    assert_eq!(f.call("focus", json!([0, 0, 16, 10]))["depth"], 16);
}

#[test]
#[ignore = "benchmarks full depth reviews with the installed engine"]
fn depth_benchmark() {
    let mut reference = None;
    for workers in [1, 2, 4] {
        if workers > k64::depth::worker_limit() {
            continue;
        }
        let f = Fixture::new();
        f.add(LESSON, "");
        f.call("review", json!([1]));
        let start = Instant::now();
        f.call("deepen", json!([1, 20, workers]));
        depth_idle(&f);
        let elapsed = start.elapsed();
        let g = f.call("game", json!([1]));
        assert_eq!(g["level"], 20, "{}", f.call("state", json!([])));
        let rows = g["data"].as_array().unwrap();
        assert!(rows.iter().all(|r| r["depth"] == 20));
        println!("workers {workers}, {} positions in {elapsed:?}", rows.len());
        if let Some(previous) = reference {
            assert!(previous == g["data"], "Results changed with worker count");
        }
        reference = Some(g["data"].clone());
    }
}

#[test]
fn batch_filters_pause_and_training() {
    let f = Fixture::new();
    let games = (0..4)
        .map(|i| {
            format!(
                "[Site \"https://lichess.org/Test000{i}\"]\n{}",
                LESSON.replace("\"White\"", &format!("\"Player{i}\""))
            )
        })
        .collect::<Vec<_>>()
        .join("\n\n");
    f.add(&games, "");
    let query = json!(["B01",0,"b",{"site":"Lichess","status":"new"}]);
    assert_eq!(f.call("library", query.clone())["total"], 4);
    assert_eq!(f.call("all", json!([0,"B01","b",{"site":"Chess.com"}])), 0);
    assert_eq!(f.call("all", json!([0,"B01","b",{"site":"Lichess"}])), 4);
    assert_eq!(f.call("pauseBatch", json!([true])), true);
    assert_eq!(f.call("all", json!([0, "B01", "b"])), 0);
    // Manual review must work even with a suspended background queue.
    f.call("review", json!([1]));
    let state = f.call("state", json!([]));
    assert_eq!(state["paused"], true);
    assert!(state["waiting"].as_i64().unwrap() >= 2);
    assert_eq!(f.call("pauseBatch", json!([false])), false);
    f.idle();
    assert_eq!(f.call("library", query)["total"], 0);
    let due = f.call(
        "insights",
        json!(["Loose piece",{"mode":"due","side":"b","eco":"B01"}]),
    );
    assert_eq!(due["total"], 4);
    assert_eq!(
        due["items"][0]["fen"],
        f.call("game", json!([1]))["data"][15]["fen"]
    );
    assert_eq!(due["items"][0]["source"], "Lichess");
    f.call("answer", json!([1, 16, "e6d5", false]));
    assert_eq!(
        f.call("insights", json!(["",{"mode":"missed"}]))["total"],
        1
    );
    f.call("answer", json!([1, 16, "a5d8", false]));
    assert_eq!(f.call("insights", json!(["",{"mode":"due"}]))["total"], 3);
    assert_eq!(f.call("insights", json!(["",{"side":"w"}]))["total"], 0);
}

const SCANDI_START: &str =
    "[SetUp \"1\"]\n[FEN \"rn2kb1r/pp2pppp/2p2n2/q4b2/2BP4/2N2N2/PPPB1PPP/R2QK2R b KQkq - 3 7\"]";
fn depth_sample(f: &Fixture, name: &str, line: &str) {
    f.add(
        &format!(
            "[White \"{name}\"]\n[Black \"Study\"]\n{SCANDI_START}\n\n7... e6 8. Nd5 {line} *"
        ),
        "",
    );
}
fn score_count(f: &Fixture) -> i64 {
    db::connect(&f.app.path)
        .unwrap()
        .query_row("SELECT count(*) FROM depth_scores", [], |r| r.get(0))
        .unwrap()
}
#[test]
fn depth_batch_reuses_only_matching_history() {
    let f = Fixture::new();
    depth_sample(&f, "Alpha", "exd5");
    depth_sample(&f, "Beta", "Qd8");
    let workers = k64::depth::worker_limit();
    let args = json!([0, "", "b", {}, 16, workers]);
    assert_eq!(f.call("batchDepth", args.clone()), 2);
    f.call("pauseDepth", json!([true]));
    let start = Instant::now();
    while f.call("state", json!([]))["depth"]["active"] == true {
        assert!(start.elapsed() < Duration::from_secs(30));
        thread::sleep(Duration::from_millis(25));
    }
    assert_eq!(f.call("state", json!([]))["depth"]["paused"], true);
    assert_eq!(f.call("batchDepth", args.clone()), 0);
    f.call("pauseDepth", json!([false]));
    depth_idle(&f);
    assert_eq!(score_count(&f), 5);
    for id in [1, 2] {
        let g = f.call("game", json!([id]));
        assert_eq!(g["level"], 16);
        assert!(
            g["data"]
                .as_array()
                .unwrap()
                .iter()
                .all(|r| r["depth"] == 16)
        );
    }
    assert_eq!(f.call("batchDepth", args), 0);
    assert_eq!(f.call("library", json!(["",0,"",{"depth":17}]))["below"], 2);
    assert_eq!(
        f.call("batchDepth", json!([0, "Alpha", "b", {}, 17, workers])),
        1
    );
    depth_idle(&f);
    assert_eq!(f.call("game", json!([1]))["level"], 17);
    assert_eq!(f.call("game", json!([2]))["level"], 16);
    assert_eq!(score_count(&f), 5);
}
#[test]
#[ignore = "measures four-worker depth 30 on synthetic overlapping game histories"]
fn benchmark_shared_depth_30() {
    let f = Fixture::new();
    let workers = k64::depth::worker_limit();
    for (name, line) in [
        ("First", "exd5"),
        ("Branch", "Qd8"),
        ("Repeat", "exd5"),
        ("Cold", "Qd8"),
    ] {
        if name == "Cold" {
            db::connect(&f.app.path)
                .unwrap()
                .execute("DELETE FROM depth_scores", [])
                .unwrap();
        }
        depth_sample(&f, name, line);
        let before = score_count(&f);
        let start = Instant::now();
        assert_eq!(
            f.call("batchDepth", json!([0, name, "", {}, 30, workers])),
            1
        );
        depth_idle(&f);
        let elapsed = start.elapsed();
        let page = f.call("library", json!([name, 0]));
        let id = page["games"][0]["id"].as_i64().unwrap();
        let g = f.call("game", json!([id]));
        assert_eq!(g["level"], 30);
        assert!(
            g["data"]
                .as_array()
                .unwrap()
                .iter()
                .all(|r| r["depth"] == 30)
        );
        println!(
            "{name} with {workers} workers, {} new scores, {elapsed:?}",
            score_count(&f) - before
        );
        if id > 2 {
            assert_eq!(g["data"], f.call("game", json!([id - 2]))["data"]);
        }
    }
}

#[test]
fn stopped_depth_batch_preserves_checkpoints_without_grading_partial_games() {
    let f = Fixture::new();
    f.add(LESSON, "");
    f.call("batchDepth", json!([0, "", "", {}, 16, 1]));
    let start = Instant::now();
    while score_count(&f) == 0 {
        assert!(start.elapsed() < Duration::from_secs(30));
        thread::sleep(Duration::from_millis(5));
    }
    f.call("stopDepth", json!([]));
    depth_idle(&f);
    let n = score_count(&f);
    assert!(n > 0 && n < 18);
    assert_eq!(f.call("game", json!([1]))["level"], 0);
    assert_eq!(f.call("stats", json!([]))["due"], 0);
    let path = f.app.path.clone();
    f.app.stop();
    let again = App::new(
        path,
        std::env::var_os("K64_TEST_ENGINE")
            .map(PathBuf::from)
            .unwrap_or_else(|| {
                PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(if cfg!(windows) {
                    "../assets/stockfish.exe"
                } else {
                    "../assets/stockfish"
                })
            }),
    )
    .unwrap();
    again
        .call(
            "batchDepth",
            vec![
                json!(0),
                json!(""),
                json!(""),
                json!({}),
                json!(16),
                json!(1),
            ],
        )
        .unwrap();
    let mut reused = 0;
    loop {
        let state = again.call("state", vec![]).unwrap();
        if state["depth"].is_null() {
            break;
        }
        reused = reused.max(state["depth"]["cached"].as_i64().unwrap());
        assert!(start.elapsed() < Duration::from_secs(60));
        thread::sleep(Duration::from_millis(10));
    }
    assert_eq!(reused, n);
    assert_eq!(f.call("game", json!([1]))["level"], 16);
    again.stop();
}
