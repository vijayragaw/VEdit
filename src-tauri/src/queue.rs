//! Render queue: one job at a time, worker thread exists only while there is work.
use crate::render::{run_render, RenderRequest};
use serde::Serialize;
use std::path::PathBuf;
use std::process::Child;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct JobView {
    pub id: String,
    pub name: String,
    pub output: String,
    pub status: String, // queued | running | done | failed | cancelled
    pub progress: f64,
    pub error: String,
    pub log: String,
    pub note: String,
    pub started_at: u64,
    pub finished_at: u64,
}

struct Job {
    view: JobView,
    req: RenderRequest,
}

#[derive(Default)]
struct Inner {
    jobs: Vec<Job>,
    running: bool,
}

pub struct Queue {
    inner: Mutex<Inner>,
    cancel: AtomicBool,
    child: Arc<Mutex<Option<Child>>>,
    tmp: PathBuf,
}

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

impl Queue {
    pub fn new(tmp: PathBuf) -> Arc<Queue> {
        Arc::new(Queue { inner: Mutex::new(Inner::default()), cancel: AtomicBool::new(false), child: Arc::new(Mutex::new(None)), tmp })
    }

    pub fn list(&self) -> Vec<JobView> {
        self.inner.lock().unwrap().jobs.iter().map(|j| j.view.clone()).collect()
    }

    fn emit(&self, app: &AppHandle) {
        let _ = app.emit("queue-changed", self.list());
    }

    pub fn overlay_dir(&self, id: &str) -> PathBuf {
        self.tmp.join("overlays").join(id)
    }

    pub fn add(self: &Arc<Self>, app: &AppHandle, req: RenderRequest) -> String {
        let id = req.id.clone();
        {
            let mut g = self.inner.lock().unwrap();
            g.jobs.push(Job {
                view: JobView { id: id.clone(), name: req.name.clone(), output: req.output.clone(), status: "queued".into(), progress: 0.0, error: String::new(), log: String::new(), note: String::new(), started_at: 0, finished_at: 0 },
                req,
            });
            if !g.running {
                g.running = true;
                let me = self.clone();
                let app2 = app.clone();
                std::thread::spawn(move || me.worker(app2));
            }
        }
        self.emit(app);
        id
    }

    fn worker(self: Arc<Self>, app: AppHandle) {
        loop {
            let next = {
                let mut g = self.inner.lock().unwrap();
                match g.jobs.iter_mut().find(|j| j.view.status == "queued") {
                    Some(j) => {
                        j.view.status = "running".into();
                        j.view.started_at = now();
                        Some((j.view.id.clone(), j.req.clone()))
                    }
                    None => {
                        g.running = false;
                        None
                    }
                }
            };
            let Some((id, req)) = next else { break };
            self.cancel.store(false, Ordering::SeqCst);
            self.emit(&app);

            let mut log = String::new();
            let last_emit = Mutex::new(std::time::Instant::now() - std::time::Duration::from_secs(1));
            let result = {
                let me = &self;
                let idc = id.clone();
                let appc = app.clone();
                let on_progress = move |p: f64| {
                    {
                        let mut g = me.inner.lock().unwrap();
                        if let Some(j) = g.jobs.iter_mut().find(|j| j.view.id == idc) {
                            j.view.progress = p;
                        }
                    }
                    let mut le = last_emit.lock().unwrap();
                    if le.elapsed().as_millis() > 300 {
                        *le = std::time::Instant::now();
                        me.emit(&appc);
                    }
                };
                let mut r = run_render(&req, &self.tmp, &self.cancel, &self.child, &on_progress, &mut log);
                // A GPU encoder can be present in FFmpeg but unusable: retry once on the CPU.
                let mut note = String::new();
                if r.is_err() && !self.cancel.load(Ordering::SeqCst) && req.encoder != "libx264" && req.encoder != "" {
                    let mut req2 = req.clone();
                    req2.encoder = "libx264".into();
                    note = format!("The {} encoder failed, so this video was rendered on the CPU instead.", if req.encoder == "auto" { "GPU" } else { &req.encoder });
                    let mut log2 = String::new();
                    r = run_render(&req2, &self.tmp, &self.cancel, &self.child, &on_progress, &mut log2);
                    log.push_str("\n--- retry on CPU ---\n");
                    log.push_str(&log2);
                }
                (r, note)
            };
            let _ = std::fs::remove_dir_all(self.overlay_dir(&id));
            {
                let mut g = self.inner.lock().unwrap();
                if let Some(j) = g.jobs.iter_mut().find(|j| j.view.id == id) {
                    j.view.finished_at = now();
                    j.view.log = log;
                    j.view.note = result.1;
                    match result.0 {
                        Ok(()) => { j.view.status = "done".into(); j.view.progress = 100.0; }
                        Err(e) if e == "cancelled" => { j.view.status = "cancelled".into(); }
                        Err(e) => { j.view.status = "failed".into(); j.view.error = e; }
                    }
                }
            }
            self.emit(&app);
        }
        self.emit(&app);
    }

    pub fn cancel(&self, app: &AppHandle, id: &str) {
        let mut kill = false;
        {
            let mut g = self.inner.lock().unwrap();
            if let Some(j) = g.jobs.iter_mut().find(|j| j.view.id == id) {
                match j.view.status.as_str() {
                    "queued" => { j.view.status = "cancelled".into(); j.view.finished_at = now(); }
                    "running" => kill = true,
                    _ => {}
                }
            }
        }
        if kill {
            self.cancel.store(true, Ordering::SeqCst);
            if let Some(c) = self.child.lock().unwrap().as_mut() {
                let _ = c.kill();
            }
        }
        let _ = std::fs::remove_dir_all(self.overlay_dir(id));
        self.emit(app);
    }

    pub fn remove(&self, app: &AppHandle, id: &str) {
        {
            let mut g = self.inner.lock().unwrap();
            g.jobs.retain(|j| !(j.view.id == id && j.view.status != "running"));
        }
        let _ = std::fs::remove_dir_all(self.overlay_dir(id));
        self.emit(app);
    }

    pub fn clear_finished(&self, app: &AppHandle) {
        {
            let mut g = self.inner.lock().unwrap();
            g.jobs.retain(|j| j.view.status == "queued" || j.view.status == "running");
        }
        self.emit(app);
    }
}
