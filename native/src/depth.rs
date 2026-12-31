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
            "done":self.done,"total":self.total,"waiting":self.pending.len().saturating_sub(usize::from(self.active.is_none()))})
    }
    pub(super) fn clear(&mut self) {
        self.pending.clear();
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
        let mut s = self.lock();
        ensure!(!self.closed(), "Closing");
        let q = &mut s.depth;
        if level >= depth as i64
            || q.active.is_some_and(|j| j.id == id && j.depth >= depth)
            || q.pending.iter().any(|j| j.id == id && j.depth >= depth)
        {
            return Ok(json!(false));
        }
        q.pending.retain(|j| j.id != id);
        q.pending.push_back(Job { id, depth, workers });
        if !q.running {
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
        Ok(json!(true))
    }
    fn run_depth_queue(&self) {
        loop {
            let job = {
                let mut s = self.lock();
                let q = &mut s.depth;
                let Some(job) = q.pending.pop_front() else {
                    q.running = false;
                    self.wake.notify_all();
                    return;
                };
                q.active = Some(job);
                self.cancel_depth.store(false, Ordering::Relaxed);
                job
            };
            let result = self.run_depth_job(job);
            let mut s = self.lock();
            s.depth.active = None;
            s.depth.done = 0;
            s.depth.total = 0;
            if let Err(err) = result {
                if !self.cancel_depth.load(Ordering::Relaxed) && !self.closed() {
                    s.message = format!("Depth review interrupted. {err}");
                }
            }
            s.version += 1;
            self.wake.notify_all();
        }
    }
    fn run_depth_job(&self, job: Job) -> Result<()> {
        let mut db = db::connect(&self.path)?;
        let mut game = db::game(&db, job.id)?;
        if game["level"].as_u64().unwrap_or(0) >= job.depth as u64 {
            return Ok(());
        }
        let rows = game["data"].as_array_mut().context("Missing moves")?;
        self.lock().depth.total = rows.len();
        let cancelled = || self.closed() || self.cancel_depth.load(Ordering::Relaxed);
        self.pool
            .review_depth(rows, job.depth, job.workers, cancelled, |done| {
                let mut s = self.lock();
                s.depth.done = s.depth.done.max(done);
            })?;
        ensure!(!cancelled(), "Search cancelled");
        db::save(&mut db, &game, job.depth as i64)
    }
}
