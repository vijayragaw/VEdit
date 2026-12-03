//! Project files, autosave and crash recovery. Writes are atomic (temp file + rename).
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};

fn atomic_write(path: &Path, data: &[u8]) -> Result<(), String> {
    if let Some(p) = path.parent() {
        fs::create_dir_all(p).map_err(|e| format!("Cannot create folder: {e}"))?;
    }
    let tmp = path.with_extension("tmp-write");
    fs::write(&tmp, data).map_err(|e| format!("Cannot write file: {e}"))?;
    fs::rename(&tmp, path).map_err(|e| format!("Cannot finish saving: {e}"))
}

pub fn save(path: &str, json: &str) -> Result<(), String> {
    let p = Path::new(path);
    if p.exists() {
        let _ = fs::copy(p, p.with_extension("vedit.bak"));
    }
    atomic_write(p, json.as_bytes())
}

pub fn load(path: &str) -> Result<String, String> {
    fs::read_to_string(path).map_err(|e| format!("Cannot open the project: {e}"))
}

pub fn write_text(path: &str, text: &str) -> Result<(), String> {
    atomic_write(Path::new(path), text.as_bytes())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionInfo {
    pub has_recovery: bool,
    pub saved_at: u64,
}

fn auto_path(dir: &Path) -> PathBuf {
    dir.join("autosave.vedit")
}
fn lock_path(dir: &Path) -> PathBuf {
    dir.join("session.lock")
}

pub fn autosave_write(dir: &Path, json: &str) -> Result<(), String> {
    let cur = auto_path(dir);
    if cur.exists() {
        let _ = fs::copy(&cur, dir.join("autosave.prev.vedit"));
    }
    atomic_write(&cur, json.as_bytes())
}

pub fn autosave_read(dir: &Path) -> Option<String> {
    fs::read_to_string(auto_path(dir)).ok().filter(|s| serde_json::from_str::<serde_json::Value>(s).is_ok())
        .or_else(|| fs::read_to_string(dir.join("autosave.prev.vedit")).ok())
}

/// Called at launch. A lock file left over from last time means the app did not close cleanly.
pub fn session_start(dir: &Path) -> SessionInfo {
    let _ = fs::create_dir_all(dir);
    let crashed = lock_path(dir).exists() && auto_path(dir).exists();
    let saved_at = fs::metadata(auto_path(dir))
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let _ = fs::write(lock_path(dir), b"running");
    SessionInfo { has_recovery: crashed, saved_at }
}

pub fn session_end(dir: &Path, keep_autosave: bool) {
    let _ = fs::remove_file(lock_path(dir));
    if !keep_autosave {
        let _ = fs::remove_file(auto_path(dir));
        let _ = fs::remove_file(dir.join("autosave.prev.vedit"));
    }
}
