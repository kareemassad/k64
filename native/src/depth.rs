use super::*;

pub const DEPTHS: std::ops::RangeInclusive<usize> = 16..=30;

#[derive(Clone, Copy)]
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
    thread::available_parallelism().map_or(1, |n| n.get().saturating_sub(1).clamp(1, 4))
}

impl DepthQueue {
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
        let mut engines = Vec::new();
        loop {
            let job = {
                let mut s = self.lock();
                while s.depth.paused && !s.depth.pending.is_empty() && !self.closed() {
                    engines.clear();
                    s = self.wake.wait(s).unwrap();
                }
                let q = &mut s.depth;
                let Some(job) = q.pending.pop_front() else {
                    engines.clear();
                    q.paused = false;
                    q.running = false;
                    self.wake.notify_all();
                    return;
                };
                q.active = Some(job);
                self.cancel_depth.store(false, Ordering::Relaxed);
                job
            };
            let result = self.run_depth_job(job, &mut engines);
            let mut s = self.lock();
            s.depth.active = None;
            s.depth.done = 0;
            s.depth.total = 0;
            s.depth.cached = 0;
            if let Err(err) = result {
                engines.clear();
                if !self.cancel_depth.load(Ordering::Relaxed) && !self.closed() {
                    s.message = format!("Depth review interrupted. {err}");
                }
            }
            s.version += 1;
            self.wake.notify_all();
        }
    }
    fn run_depth_job(&self, job: Job, engines: &mut Vec<Option<engine::Engine>>) -> Result<()> {
        let mut db = db::connect(&self.path)?;
        let mut game = db::game(&db, job.id)?;
        if game["level"].as_u64().unwrap_or(0) >= job.depth as u64 {
            return Ok(());
        }
        let rows = game["data"].as_array_mut().context("Missing moves")?;
        self.lock().depth.total = rows.len();
        let cancelled = || self.closed() || self.cancel_depth.load(Ordering::Relaxed);
        self.pool.review_depth(
            rows,
            job.depth,
            job.workers,
            engines,
            &self.path,
            cancelled,
            |done, cached| {
                let mut s = self.lock();
                s.depth.done = s.depth.done.max(done);
                s.depth.cached = cached;
            },
        )?;
        ensure!(!cancelled(), "Search cancelled");
        db::save(&mut db, &game, job.depth as i64)
    }
}
