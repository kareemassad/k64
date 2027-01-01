use super::*;

pub const DEPTHS: std::ops::RangeInclusive<usize> = 16..=30;

#[derive(Clone, Copy, PartialEq, Eq)]
struct Job {
    id: i64,
    depth: usize,
    workers: usize,
}

#[derive(Default)]
pub(super) struct DepthQueue {
    pending: VecDeque<Job>,
    active: Option<Job>,
    done: usize,
    total: usize,
    cached: usize,
    paused: bool,
    pub(super) running: bool,
}

pub fn worker_limit() -> usize {
    thread::available_parallelism().map_or(1, |n| n.get().saturating_sub(1).clamp(1, 8))
}

impl DepthQueue {
    fn finish(&mut self) {
        self.active = None;
        self.done = 0;
        self.total = 0;
        self.cached = 0;
    }
    fn next_compatible(&self, job: Job) -> Option<Job> {
        self.pending
            .front()
            .copied()
            .filter(|j| !self.paused && j.depth == job.depth && j.workers == job.workers)
    }

    pub(super) fn status(&self, visible_game: i64) -> V {
        let Some(job) = self.active.or_else(|| self.pending.front().copied()) else {
            return V::Null;
        };
        let queued = self
            .pending
            .iter()
            .find(|j| j.id == visible_game)
            .map(|j| j.depth);
        json!({"game":job.id,"target":job.depth,"workers":job.workers,"queuedTarget":queued,
            "active":self.active.is_some(),"cached":self.cached,"paused":self.paused,"done":self.done,"total":self.total,"waiting":self.pending.len().saturating_sub(usize::from(self.active.is_none()))})
    }
    pub(super) fn clear(&mut self) {
        self.pending.clear();
        self.paused = false;
    }
}

impl App {
    pub(super) fn deepen(self: &Arc<Self>, id: i64, depth: usize, workers: usize) -> Result<V> {
        ensure!(
            id > 0 && DEPTHS.contains(&depth) && (1..=worker_limit()).contains(&workers),
            "Invalid review settings"
        );
        let db = db::connect(&self.path)?;
        let level: i64 = db.query_row("SELECT level FROM games WHERE id=?", [id], |r| r.get(0))?;
        ensure!(level > 0, "Run the first review before deepening");
        if level >= depth as i64 {
            return Ok(json!(false));
        }
        Ok(json!(self.queue_depth(vec![id], depth, workers)? > 0))
    }
    pub(super) fn queue_depth(
        self: &Arc<Self>,
        ids: Vec<i64>,
        depth: usize,
        workers: usize,
    ) -> Result<usize> {
        ensure!(
            DEPTHS.contains(&depth) && (1..=worker_limit()).contains(&workers),
            "Invalid review settings"
        );
        let mut s = self.lock();
        ensure!(!self.closed(), "Closing");
        let q = &mut s.depth;
        let mut pending: HashMap<i64, usize> = q
            .pending
            .iter()
            .enumerate()
            .map(|(i, j)| (j.id, i))
            .collect();
        let mut added = 0;
        for id in ids {
            if q.active.is_some_and(|j| j.id == id && j.depth >= depth) {
                continue;
            }
            let job = Job { id, depth, workers };
            if let Some(&i) = pending.get(&id) {
                if q.pending[i].depth >= depth {
                    continue;
                }
                q.pending[i] = job;
            } else {
                pending.insert(id, q.pending.len());
                q.pending.push_back(job);
            }
            added += 1;
        }
        if !q.running && added > 0 {
            let app = Arc::clone(self);
            if let Err(err) = thread::Builder::new()
                .name("depth-review".into())
                .spawn(move || app.run_depth_queue())
            {
                q.clear();
                return Err(err.into());
            }
            q.running = true;
        }
        Ok(added)
    }
    pub(super) fn pause_depth(&self, paused: bool) {
        let mut s = self.lock();
        s.depth.paused = paused && (s.depth.active.is_some() || !s.depth.pending.is_empty());
        self.wake.notify_all();
    }
    fn run_depth_queue(&self) {
        loop {
            let job = {
                let mut s = self.lock();
                while s.depth.paused && !s.depth.pending.is_empty() && !self.closed() {
                    s = self.wake.wait(s).unwrap();
                }
                let q = &mut s.depth;
                let Some(job) = q.pending.pop_front() else {
                    q.paused = false;
                    q.running = false;
                    self.wake.notify_all();
                    return;
                };
                q.active = Some(job);
                self.cancel_depth.store(false, Ordering::Relaxed);
                job
            };
            let result = self.run_depth_group(job);
            let mut s = self.lock();
            s.depth.finish();
            if let Err(err) = result {
                if !self.cancel_depth.load(Ordering::Relaxed) && !self.closed() {
                    s.message = format!("Depth review interrupted. {err}");
                }
            }
            s.version += 1;
            self.wake.notify_all();
        }
    }

    // One fixed pool serves consecutive jobs with the same settings. Only the
    // coordinator writes to SQLite. No worker waits for another game's final ply.
    fn run_depth_group(&self, job: Job) -> Result<()> {
        let stop = AtomicBool::new(false);
        let cancelled = || {
            self.closed()
                || self.cancel_depth.load(Ordering::Relaxed)
                || stop.load(Ordering::Relaxed)
        };
        let (send, recv) = std::sync::mpsc::channel::<(engine::ScoreKey, engine::History)>();
        let tasks = Mutex::new(recv);
        let (results, scores) = std::sync::mpsc::channel();
        thread::scope(|scope| {
            for _ in 0..job.workers {
                let tasks = &tasks;
                let results = results.clone();
                let cancelled = &cancelled;
                thread::Builder::new().spawn_scoped(scope, move || {
                    let mut sf = None;
                    loop {
                        let request = tasks.lock().unwrap().recv();
                        let Ok((key, pos)) = request else { break };
                        if cancelled() {
                            let _ = results.send((key, Err(anyhow::anyhow!("Search cancelled"))));
                            break;
                        }
                        let score = self.pool.depth_score(&mut sf, &pos, job.depth, cancelled);
                        if score.is_err() {
                            sf = None;
                        }
                        if results.send((key, score)).is_err() {
                            break;
                        }
                    }
                })?;
            }
            drop(results);
            let result = self.drive_depth(job, &send, &scores);
            stop.store(true, Ordering::Relaxed);
            drop(send);
            result
        })
    }

    fn drive_depth(
        &self,
        job: Job,
        send: &std::sync::mpsc::Sender<(engine::ScoreKey, engine::History)>,
        scores: &std::sync::mpsc::Receiver<(engine::ScoreKey, Result<V>)>,
    ) -> Result<()> {
        let mut db = db::connect(&self.path)?;
        let load = |db: &rusqlite::Connection, id| -> Result<_> {
            let game = db::game(db, id)?;
            if game["level"].as_u64().unwrap_or(0) >= job.depth as u64 {
                return Ok(None);
            }
            Ok(Some(engine::DepthReview::prepare(db, game, job.depth)?))
        };
        let Some(mut current) = load(&db, job.id)? else {
            return Ok(());
        };
        let mut in_flight = std::collections::HashSet::new();
        let mut allow_staging = true;
        let mut staged: Option<(Job, engine::DepthReview)> = None;
        let cancelled = || self.closed() || self.cancel_depth.load(Ordering::Relaxed);
        loop {
            ensure!(!cancelled(), "Search cancelled");
            let next = {
                let mut s = self.lock();
                let q = &mut s.depth;
                q.total = current.total;
                q.done = current.done();
                q.cached = current.cached;
                if allow_staging {
                    q.next_compatible(job)
                } else {
                    None
                }
            };
            if current.done() == current.total {
                current.save(&mut db, job.depth)?;
                let (expected, plan) = match staged.take() {
                    Some(pair) => pair,
                    None => {
                        let Some(next) = next else { return Ok(()) };
                        let Ok(Some(plan)) = load(&db, next.id) else {
                            return Ok(());
                        };
                        (next, plan)
                    }
                };
                let mut s = self.lock();
                if cancelled() || s.depth.next_compatible(job) != Some(expected) {
                    return Ok(());
                }
                s.depth.finish();
                s.depth.active = s.depth.pending.pop_front();
                s.version += 1;
                current = plan;
                continue;
            }

            while in_flight.len() < job.workers {
                let request = if let Some(task) = current.next()? {
                    task
                } else {
                    let Some(next) = next else { break };
                    if staged.is_none() {
                        // A bad queued game must never prevent this game being saved.
                        let Ok(Some(plan)) = load(&db, next.id) else {
                            break;
                        };
                        staged = Some((next, plan));
                    }
                    let (expected, plan) = staged.as_mut().unwrap();
                    if next != *expected {
                        break;
                    }
                    let Some(task) = plan.next()? else { break };
                    task
                };
                if in_flight.insert(request.0) {
                    send.send(request)
                        .map_err(|_| anyhow::anyhow!("Depth worker unavailable"))?;
                }
            }
            ensure!(!in_flight.is_empty(), "Incomplete depth review");
            let (key, result) = scores.recv().context("Depth worker stopped")?;
            in_flight.remove(&key);
            // A failed speculative search retries when its game reaches
            // the front. Finish the active game with the remaining workers.
            if result.is_err() && !current.needs(&key) {
                staged = None;
                allow_staging = false;
                continue;
            }
            let result = result?;
            engine::checkpoint(&db, &key, &result)?;
            current.accept(&key, &result)?;
            if let Some((_, plan)) = &mut staged {
                plan.accept(&key, &result)?;
            }
        }
    }
}
