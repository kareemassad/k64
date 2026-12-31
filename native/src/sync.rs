use crate::{
    App,
    chess::{Game, Parser},
    db,
};
use anyhow::{Context, Result, bail, ensure};
use rusqlite::{Connection, params};
use serde::Deserialize;
use serde_json::{Value as V, json};
use std::{
    collections::BTreeSet,
    fs::File,
    io::{BufReader, Read},
    sync::Arc,
    thread,
    time::{Duration, Instant},
};
use ureq::{
    Agent,
    tls::{RootCerts, TlsConfig, TlsProvider},
};

const CC: &str = "Chess.com";
const LI: &str = "Lichess";
pub fn settings(db: &Connection) -> Result<V> {
    let mut result = json!({});
    for p in db::query(db, "SELECT site,user,auto,checked,status FROM accounts", [])? {
        let site = p["site"].as_str().unwrap().to_string();
        result[site] = p;
    }
    Ok(result)
}
fn valid(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 40
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}
pub fn start(app: &Arc<App>, op: &str, a: &V) -> Result<V> {
    let manual = op == "import";
    let site = a[0].as_str().unwrap_or("").to_string();
    let user = a[1].as_str().unwrap_or("").trim().to_string();
    let side = if a[2] == "b" { "b" } else { "w" };
    let limit = a[4].as_u64().unwrap_or(0);
    let files = if manual && site == "File" {
        let Some(paths) = rfd::FileDialog::new()
            .add_filter("Chess games", &["pgn", "txt"])
            .pick_files()
        else {
            return Ok(json!(false));
        };
        paths
    } else {
        vec![]
    };
    let mut db = db::connect(&app.path)?;
    let mut s = app.lock();
    if s.importing {
        return Ok(if manual {
            json!(false)
        } else {
            json!("An import is already running.")
        });
    }
    let profiles = if manual {
        if !matches!(site.as_str(), "File" | "PGN") {
            ensure!(
                matches!(site.as_str(), CC | LI) && valid(&user),
                "Check the public username."
            )
        }
        vec![json!({"site":if site=="File"{"PGN"}else{&site},"user":user})]
    } else {
        if a[0].is_object() {
            let tx = db.transaction()?;
            for service in [CC, LI] {
                let name = a[0][service].as_str().unwrap_or("").trim();
                if !name.is_empty() && !valid(name) {
                    return Ok(json!(format!("Check your {service} username.")));
                }
                tx.execute(
                    "DELETE FROM accounts WHERE site=? AND lower(user)<>lower(?)",
                    params![service, name],
                )?;
                if !name.is_empty() {
                    tx.execute("INSERT INTO accounts(site,user,auto) VALUES(?,?,?) ON CONFLICT(site) DO UPDATE SET user=excluded.user,auto=excluded.auto",params![service,name,a[1]!=false])?;
                }
            }
            tx.commit()?;
        }
        db::query(
            &db,
            "SELECT * FROM accounts WHERE auto=1 OR ?1=0",
            [op == "startup"],
        )?
    };
    if profiles.is_empty() {
        return Ok(json!(""));
    }
    let full = a[2] == true;
    let text = a[3].as_str().unwrap_or("").to_string();
    s.importing = true;
    s.single = None;
    s.message = "Checking for games…".into();
    drop(s);
    let shared = app.clone();
    thread::spawn(move || {
        let mut messages = vec![];
        let mut single = None;
        for profile in profiles {
            let site = profile["site"].as_str().unwrap();
            let user = profile["user"].as_str().unwrap();
            let started = chrono::Utc::now().timestamp_millis();
            let mut batch = Import {
                app: &shared,
                db: &mut db,
                site,
                user,
                side,
                count: 0,
                seen: 0,
                limit,
                batch: vec![],
                single: None,
            };
            let mut months: BTreeSet<String> =
                serde_json::from_str(profile["months"].as_str().unwrap_or("[]"))
                    .unwrap_or_default();
            let since = if full {
                0
            } else {
                profile["checked"].as_i64().unwrap_or_default()
            };
            let run = (|| -> Result<()> {
                if site == "PGN" {
                    if files.is_empty() {
                        batch.read(text.trim_start_matches('\u{feff}').as_bytes())?;
                    }
                    for f in &files {
                        batch.read(BufReader::new(File::open(f)?))?;
                    }
                } else {
                    batch.online(&mut months, since)?;
                }
                batch.flush()?;
                Ok(())
            })();
            let added = batch.count;
            if site == "PGN" && added == 1 {
                single = batch.single
            }
            let status = match &run {
                Ok(()) if manual => format!("{added} added · {} skipped", batch.seen - added),
                Ok(()) if added == 0 => "Up to date".into(),
                Ok(()) => format!("{added} new"),
                Err(err) => format!("{added} added · {err:.140}. Try again."),
            };
            if !manual {
                let saved = if run.is_ok() {
                    db.execute(
                        "UPDATE accounts SET checked=?,months=?,status=? WHERE site=? AND user=?",
                        params![started, json!(months).to_string(), status, site, user],
                    )
                } else {
                    db.execute(
                        "UPDATE accounts SET status=? WHERE site=? AND user=?",
                        params![status, site, user],
                    )
                };
                if saved.is_err() {
                    messages.push("Could not save sync checkpoint".into());
                }
            }
            messages.push(format!("{site} · {status}"));
            if shared.closed() {
                break;
            }
        }
        let mut s = shared.lock();
        s.single = single;
        s.importing = false;
        s.message = messages.join("    ");
        s.version += 1;
    });
    Ok(if manual { json!(true) } else { json!("") })
}
struct Import<'a> {
    app: &'a App,
    db: &'a mut Connection,
    site: &'a str,
    user: &'a str,
    side: &'a str,
    count: u64,
    seen: u64,
    limit: u64,
    batch: Vec<Game>,
    single: Option<i64>,
}
impl Import<'_> {
    fn flush(&mut self) -> Result<()> {
        if self.batch.is_empty() {
            return Ok(());
        }
        let tx = self.db.transaction()?;
        let mut added = 0;
        for g in self.batch.drain(..) {
            if let Some(id) = db::store(&tx, &g, self.site, self.user, self.side)? {
                added += 1;
                self.single = Some(id)
            }
        }
        tx.commit()?;
        self.count += added;
        let mut s = self.app.lock();
        if added != 0 {
            s.version += 1;
        }
        s.message = format!("{} · {} checked · {} new", self.site, self.seen, self.count);
        Ok(())
    }
    fn more(&self) -> bool {
        self.limit == 0 || self.seen < self.limit
    }
    fn read(&mut self, reader: impl Read) -> Result<()> {
        let mut input = pgn_reader::Reader::new(reader);
        while self.more() {
            ensure!(!self.app.closed(), "Closing");
            let Some(game) = input.read_game(&mut Parser)? else {
                break;
            };
            self.seen += 1;
            if let Some(g) = game {
                if self.site == "PGN" || matches!(g.tag("Result"), "1-0" | "0-1" | "1/2-1/2") {
                    self.batch.push(g);
                }
            }
            if self.batch.len() >= 24 {
                self.flush()?;
            }
        }
        Ok(())
    }
    fn get(&self, agent: &Agent, url: &str) -> Result<ureq::Body> {
        for attempt in 0..2 {
            loop {
                ensure!(!self.app.closed(), "Closing");
                let wait = self
                    .app
                    .lock()
                    .retry
                    .get(self.site)
                    .map(|t| t.saturating_duration_since(Instant::now()))
                    .unwrap_or_default();
                if wait.is_zero() {
                    break;
                }
                self.app.lock().message = format!(
                    "{} rate limit · retry in {}s",
                    self.site,
                    wait.as_secs() + 1
                );
                thread::sleep(wait.min(Duration::from_secs(1)));
            }
            let response = agent.get(url).call()?;
            match response.status().as_u16() {
                200 => return Ok(response.into_body()),
                404 => bail!("Account not found"),
                429 => {
                    let delay = response
                        .headers()
                        .get("Retry-After")
                        .and_then(|h| h.to_str().ok()?.parse::<u64>().ok())
                        .unwrap_or(60)
                        .clamp(60, 86400);
                    self.app.lock().retry.insert(
                        self.site.into(),
                        Instant::now() + Duration::from_secs(delay),
                    );
                    ensure!(attempt == 0 && delay <= 180, "Rate limited");
                }
                status => bail!("HTTP {status}"),
            }
        }
        bail!("Rate limited")
    }
    fn online(&mut self, months: &mut BTreeSet<String>, since: i64) -> Result<()> {
        ensure!(valid(self.user), "Invalid username");
        let agent: Agent = Agent::config_builder()
            .tls_config(
                TlsConfig::builder()
                    .provider(TlsProvider::NativeTls)
                    .root_certs(RootCerts::PlatformVerifier)
                    .build(),
            )
            .user_agent("k64/2.0 (local chess review)")
            .http_status_as_error(false)
            .timeout_connect(Some(Duration::from_secs(20)))
            .timeout_per_read(Some(Duration::from_secs(60)))
            .build()
            .into();
        if self.site == LI {
            let url = format!(
                "https://lichess.org/api/games/user/{}?clocks=true&opening=true&evals=false",
                self.user
            );
            let cut = since - 2 * 86400000;
            let queries = if self.limit > 0 {
                vec![format!(
                    "&max={}&perfType=ultraBullet,bullet,blitz,rapid,classical,correspondence",
                    self.limit
                )]
            } else if cut > 0 {
                vec![
                    format!("&since={cut}"),
                    format!("&until={}&perfType=correspondence", cut - 1),
                ]
            } else {
                vec![String::new()]
            };
            for q in queries {
                self.read(self.get(&agent, &format!("{url}{q}"))?.into_reader())?;
                self.flush()?;
            }
        } else {
            #[derive(Deserialize)]
            struct Archive {
                archives: Vec<String>,
            }
            #[derive(Deserialize)]
            struct Month {
                games: Vec<Record>,
            }
            #[derive(Deserialize)]
            struct Record {
                rules: String,
                pgn: Option<String>,
            }
            let base = format!(
                "https://api.chess.com/pub/player/{}/games/",
                self.user.to_ascii_lowercase()
            );
            let mut urls = self
                .get(&agent, &format!("{base}archives"))?
                .read_json::<Archive>()?
                .archives;
            urls.sort();
            urls.dedup();
            for (i, url) in urls.iter().rev().enumerate() {
                let lower = url.to_ascii_lowercase();
                let stamp = lower.strip_prefix(&base).context("Invalid archive link")?;
                ensure!(
                    stamp.len() == 7
                        && stamp.bytes().enumerate().all(|(j, b)| if j == 4 {
                            b == b'/'
                        } else {
                            b.is_ascii_digit()
                        }),
                    "Invalid month"
                );
                if since > 0 && i >= 2 && months.contains(stamp) {
                    continue;
                }
                thread::sleep(Duration::from_millis(500));
                // Decode only the move records for a single month. Discard API metadata immediately.
                let month: Month = serde_json::from_reader(BufReader::new(
                    self.get(&agent, url)?.into_reader().take(64 * 1024 * 1024),
                ))?;
                for game in month.games.into_iter().rev() {
                    if matches!(game.rules.as_str(), "chess" | "oddschess") {
                        if let Some(pgn) = game.pgn {
                            self.read(pgn.as_bytes())?;
                        }
                    }
                    if !self.more() {
                        break;
                    }
                }
                self.flush()?;
                months.insert(stamp.to_owned());
                if !self.more() {
                    break;
                }
            }
        }
        Ok(())
    }
}
