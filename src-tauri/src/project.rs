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

/// How many saved versions are kept for each project.
pub const KEEP_VERSIONS: usize = 20;

/// The folder (inside V Edit's own data folder) that keeps the older versions of one project.
pub fn versions_dir(data: &Path, project: &str) -> PathBuf {
    use std::hash::{Hash, Hasher};
    let norm = project.replace('\\', "/").to_lowercase();
    let mut h = std::collections::hash_map::DefaultHasher::new();
    norm.hash(&mut h);
    let stem: String = Path::new(project)
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default()
        .chars()
        .map(|c| if c.is_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
        .take(40)
        .collect();
    data.join("versions").join(format!("{stem}-{:08x}", h.finish() as u32))
}

fn stamp() -> String {
    let t = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    format!("{t:015}")
}

/// Before a save replaces the project file, its old content is kept as a version (last 20 kept).
pub fn keep_version(data: &Path, project: &str) {
    let p = Path::new(project);
    let Ok(old) = fs::read(p) else { return };
    if old.is_empty() {
        return;
    }
    let dir = versions_dir(data, project);
    if fs::create_dir_all(&dir).is_err() {
        return;
    }
    // the same content twice in a row is kept once
    let mut list = version_files(&dir);
    if let Some(last) = list.last() {
        if fs::read(last).map(|b| b == old).unwrap_or(false) {
            return;
        }
    }
    let _ = fs::write(dir.join(format!("{}.vedit", stamp())), &old);
    let _ = fs::write(dir.join("source.txt"), project.as_bytes());
    list = version_files(&dir);
    while list.len() > KEEP_VERSIONS {
        let _ = fs::remove_file(list.remove(0));
    }
}

/// Saved versions, oldest first (not the autosave).
fn version_files(dir: &Path) -> Vec<PathBuf> {
    let mut v: Vec<PathBuf> = fs::read_dir(dir)
        .map(|rd| rd.flatten().map(|e| e.path()).filter(|p| {
            p.extension().map(|x| x == "vedit").unwrap_or(false)
                && p.file_stem().map(|s| s.to_string_lossy().chars().all(|c| c.is_ascii_digit())).unwrap_or(false)
        }).collect())
        .unwrap_or_default();
    v.sort();
    v
}

/// The latest unsaved work of this project (written with every autosave while it is open).
pub fn project_autosave(data: &Path, project: &str, json: &str) -> Result<(), String> {
    let dir = versions_dir(data, project);
    let _ = fs::write(dir.join("source.txt"), project.as_bytes()).or_else(|_| fs::create_dir_all(&dir).and_then(|_| fs::write(dir.join("source.txt"), project.as_bytes())));
    atomic_write(&dir.join("autosave.vedit"), json.as_bytes())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VersionInfo {
    pub file: String,
    /// milliseconds since 1970
    pub at: u64,
    pub size: u64,
    pub autosave: bool,
    /// clips, lyric lines and texts in it
    pub items: usize,
}

fn count_items(json: &str) -> usize {
    let Ok(v) = serde_json::from_str::<serde_json::Value>(json) else { return 0 };
    let n = |k: &str| v.get(k).and_then(|x| x.as_array()).map(|a| a.len()).unwrap_or(0);
    n("clips") + n("lyrics") + n("titles")
}

/// Older versions of a project, newest first (the autosave first when there is one).
pub fn list_versions(data: &Path, project: &str) -> Vec<VersionInfo> {
    let dir = versions_dir(data, project);
    let mut files = version_files(&dir);
    files.reverse();
    let auto = dir.join("autosave.vedit");
    let mut out = Vec::new();
    let info = |p: &Path, autosave: bool| -> Option<VersionInfo> {
        let m = fs::metadata(p).ok()?;
        let at = if autosave {
            m.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?.as_millis() as u64
        } else {
            p.file_stem()?.to_string_lossy().parse().ok()?
        };
        let items = fs::read_to_string(p).map(|s| count_items(&s)).unwrap_or(0);
        Some(VersionInfo { file: p.to_string_lossy().into_owned(), at, size: m.len(), autosave, items })
    };
    if auto.exists() {
        if let Some(i) = info(&auto, true) { out.push(i); }
    }
    for f in files {
        if let Some(i) = info(&f, false) { out.push(i); }
    }
    out
}

/// What is in a project file: clips + lyric lines + texts (0 for an empty project or no file).
pub fn project_items(path: &str) -> usize {
    fs::read_to_string(path).map(|s| count_items(&s)).unwrap_or(0)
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

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn keeps_twenty_versions_and_skips_repeats() {
        let d = std::env::temp_dir().join(format!("vedit-ver-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        let proj = d.join("My song.vedit").to_string_lossy().into_owned();
        for i in 0..25 {
            fs::write(&proj, format!("{{\"clips\":[{}],\"lyrics\":[],\"titles\":[]}}", "1,".repeat(i) + "1")).unwrap();
            keep_version(&d, &proj);
            keep_version(&d, &proj); // same content: not kept twice
            std::thread::sleep(std::time::Duration::from_millis(2));
        }
        project_autosave(&d, &proj, "{\"clips\":[],\"lyrics\":[1,2],\"titles\":[]}").unwrap();
        let v = list_versions(&d, &proj);
        assert_eq!(v.len(), KEEP_VERSIONS + 1);
        assert!(v[0].autosave && v[0].items == 2);
        assert_eq!(v[1].items, 25); // newest saved version first
        assert_eq!(project_items(&proj), 25);
        assert_eq!(project_items(&d.join("none.vedit").to_string_lossy()), 0);
    }
}
