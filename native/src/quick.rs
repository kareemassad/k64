use super::*;

// Each worker takes one complete game. Only IDs wait in the queue. The
// interactive engine stays available for review and coaching.
#[derive(Default)]
pub(super) struct Quick {
    pub active: HashMap<i64, String>,
    pub live: usize,
    pub limit: usize,
    started: Option<Instant>,
    completed: usize,
}

impl Quick {
    fn reset_rate(&mut self) {
        self.started = None;
        self.completed = 0;
    }

    pub fn eta(&self, waiting: usize) -> Option<u64> {
        let elapsed = self.started?.elapsed().as_secs_f64();
        if self.completed < self.limit.max(3) || waiting == 0 {
            return None;
        }
        Some((elapsed * (waiting + self.active.len()) as f64 / self.completed as f64).ceil() as u64)
    }
}

impl State {
    pub(super) fn finish_review(&mut self, id: i64, level: i64, result: Result<()>) {
        if let Err(e) = result {
            self.message = format!("Review interrupted. {e}");
        }
        if self.jobs.get(&id).is_some_and(|queued| *queued > level) {
            self.queue.push_front(id);
        } else {
            self.jobs.remove(&id);
        }
        self.version += 1;
    }
}

impl App {
    pub(super) fn queue_quick(self: &Arc<Self>, ids: Vec<i64>, workers: usize) -> Result<usize> {
        ensure!(
            (1..=depth::worker_limit()).contains(&workers),
            "Invalid worker count"
        );
        let mut s = self.lock();
        ensure!(!self.closed(), "Closing");
        let mut added = 0;
        for id in ids {
            if let std::collections::hash_map::Entry::Vacant(entry) = s.jobs.entry(id) {
                entry.insert(1);
                s.batch.push_back(id);
                added += 1;
            }
        }
        if added != 0 {
            if s.quick.limit != workers || s.quick.live == 0 {
                s.quick.reset_rate();
            }
            s.quick.limit = workers;
            self.start_batch_workers(&mut s)?;
        }
        Ok(added)
    }

    pub(super) fn pause_batch(self: &Arc<Self>, paused: bool) -> Result<bool> {
        let mut s = self.lock();
        s.paused = paused && !s.batch.is_empty();
        s.quick.reset_rate();
        if !s.paused {
            self.start_batch_workers(&mut s)?;
        }
        Ok(s.paused)
    }

    fn start_batch_workers(self: &Arc<Self>, s: &mut State) -> Result<()> {
        if s.paused || self.closed() {
            return Ok(());
        }
        let target = s.quick.limit.min(s.batch.len() + s.quick.active.len());
        while s.quick.live < target {
            let app = Arc::clone(self);
            match thread::Builder::new()
                .name("library-review".into())
                .spawn(move || app.batch_worker())
            {
                Ok(_) => s.quick.live += 1,
                Err(e) if s.quick.live == 0 => {
                    while let Some(id) = s.batch.pop_front() {
                        s.jobs.remove(&id);
                    }
                    return Err(e.into());
                }
                Err(_) => break,
            }
        }
        Ok(())
    }

    fn batch_worker(&self) {
        let mut engine = None;
        loop {
            let id = {
                let mut s = self.lock();
                if self.closed() || s.paused || s.batch.is_empty() || s.quick.live > s.quick.limit {
                    drop(engine);
                    s.quick.live -= 1;
                    self.wake.notify_all();
                    return;
                }
                let id = s.batch.pop_front().unwrap();
                s.quick.started.get_or_insert_with(Instant::now);
                s.quick.active.insert(id, "Starting Stockfish…".into());
                id
            };
            let result = self.review(id, 1, Some(&mut engine));
            if result.is_err() {
                engine = None;
            }
            let mut s = self.lock();
            if result.is_ok() && s.quick.started.is_some() {
                s.quick.completed += 1;
            }
            s.quick.active.remove(&id);
            s.finish_review(id, 1, result);
            self.wake.notify_all();
        }
    }
}
