mod ffmpeg;
mod media;
mod project;
mod queue;
pub mod render;

use base64::Engine;
use queue::{JobView, Queue};
use render::RenderRequest;
use std::path::PathBuf;
use std::sync::Arc;
use tauri::{AppHandle, Manager, State};

fn cache_dir(app: &AppHandle) -> PathBuf {
    app.path().app_cache_dir().unwrap_or_else(|_| std::env::temp_dir().join("vedit"))
}
fn data_dir(app: &AppHandle) -> PathBuf {
    app.path().app_data_dir().unwrap_or_else(|_| std::env::temp_dir().join("vedit-data"))
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct FfStatus {
    ok: bool,
    version: String,
    hw: Vec<String>,
}

#[tauri::command]
async fn ffmpeg_status() -> FfStatus {
    match ffmpeg::version() {
        Some((v, _)) => FfStatus { ok: true, version: v, hw: ffmpeg::hw_encoders() },
        None => FfStatus { ok: false, version: String::new(), hw: vec![] },
    }
}

#[tauri::command]
async fn probe_media(path: String) -> Result<media::MediaInfo, String> {
    media::probe(&path)
}

#[tauri::command]
async fn make_thumbnail(app: AppHandle, path: String, kind: String, duration: f64) -> Result<String, String> {
    media::thumbnail(&path, &kind, duration, &cache_dir(&app).join("thumbs"))
}

#[tauri::command]
async fn get_waveform(app: AppHandle, path: String) -> Result<String, String> {
    media::waveform(&path, &cache_dir(&app).join("waveforms"))
}

/// Where someone sings and where the beats are (no AI; cached).
#[tauri::command]
async fn sound_info(app: AppHandle, path: String) -> Result<media::SoundInfo, String> {
    media::sound_info(&path, &cache_dir(&app).join("sound"))
}

#[tauri::command]
async fn make_proxy(app: AppHandle, path: String, kind: String) -> Result<String, String> {
    media::proxy(&path, &kind, &cache_dir(&app).join("proxies"))
}

#[tauri::command]
async fn read_lyrics_tags(path: String) -> Result<String, String> {
    media::lyrics_tag(&path)
}

/// Stores one overlay PNG (lyrics, logo, card) for a render job and returns its path.
#[tauri::command]
fn write_overlay(app: AppHandle, queue: State<'_, Arc<Queue>>, job: String, name: String, b64: String) -> Result<String, String> {
    let _ = &app;
    let dir = queue.overlay_dir(&job);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let safe: String = name.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_').collect();
    let p = dir.join(format!("{safe}.png"));
    let bytes = base64::engine::general_purpose::STANDARD.decode(b64.trim_start_matches("data:image/png;base64,")).map_err(|e| e.to_string())?;
    std::fs::write(&p, bytes).map_err(|e| e.to_string())?;
    Ok(p.to_string_lossy().into_owned())
}

#[tauri::command]
fn write_text_file(path: String, text: String) -> Result<(), String> {
    project::write_text(&path, &text)
}

#[tauri::command]
fn save_project_file(app: AppHandle, path: String, json: String) -> Result<(), String> {
    project::keep_version(&data_dir(&app), &path);
    project::save(&path, &json)
}

#[tauri::command]
fn project_autosave(app: AppHandle, path: String, json: String) -> Result<(), String> {
    project::project_autosave(&data_dir(&app), &path, &json)
}

#[tauri::command]
fn project_versions(app: AppHandle, path: String) -> Vec<project::VersionInfo> {
    project::list_versions(&data_dir(&app), &path)
}

#[tauri::command]
fn project_items(path: String) -> usize {
    project::project_items(&path)
}

#[tauri::command]
fn load_project_file(path: String) -> Result<String, String> {
    project::load(&path)
}

#[tauri::command]
fn autosave_write(app: AppHandle, json: String) -> Result<(), String> {
    project::autosave_write(&data_dir(&app), &json)
}

#[tauri::command]
fn autosave_read(app: AppHandle) -> Option<String> {
    project::autosave_read(&data_dir(&app))
}

#[tauri::command]
fn session_start(app: AppHandle) -> project::SessionInfo {
    project::session_start(&data_dir(&app))
}

#[tauri::command]
fn session_end(app: AppHandle, keep_autosave: bool) {
    project::session_end(&data_dir(&app), keep_autosave)
}

#[tauri::command]
fn files_exist(paths: Vec<String>) -> Vec<bool> {
    paths.iter().map(|p| std::path::Path::new(p).exists()).collect()
}

/// Looks for files by name inside a folder and its subfolders (5 levels). Returns the path found, or "" for each name.
#[tauri::command]
async fn find_files(dir: String, names: Vec<String>) -> Vec<String> {
    let want: Vec<String> = names.iter().map(|n| n.to_lowercase()).collect();
    let mut found = vec![String::new(); names.len()];
    let mut stack = vec![(std::path::PathBuf::from(&dir), 0u32)];
    let mut seen = 0usize;
    while let Some((d, depth)) = stack.pop() {
        let Ok(rd) = std::fs::read_dir(&d) else { continue };
        for e in rd.flatten() {
            seen += 1;
            if seen > 200_000 { return found; }
            let p = e.path();
            if p.is_dir() {
                if depth < 5 { stack.push((p, depth + 1)); }
                continue;
            }
            let nm = e.file_name().to_string_lossy().to_lowercase();
            for (i, w) in want.iter().enumerate() {
                if found[i].is_empty() && *w == nm { found[i] = p.to_string_lossy().into_owned(); }
            }
        }
        if found.iter().all(|f| !f.is_empty()) { break; }
    }
    found
}

/// Templates live in V Edit's own data folder, so they stay when V Edit is updated.
#[tauri::command]
fn templates_read(app: AppHandle) -> String {
    std::fs::read_to_string(data_dir(&app).join("templates.json")).unwrap_or_default()
}
#[tauri::command]
fn templates_write(app: AppHandle, json: String) -> Result<(), String> {
    let d = data_dir(&app);
    std::fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    let tmp = d.join("templates.json.part");
    std::fs::write(&tmp, json).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, d.join("templates.json")).map_err(|e| e.to_string())
}

/// A picture made in the editor (a frame for the thumbnail, a cut-out): kept in V Edit's own data folder.
#[tauri::command]
fn write_asset(app: AppHandle, b64: String, ext: String) -> Result<String, String> {
    use std::hash::{Hash, Hasher};
    let raw = b64.split_once(',').map(|x| x.1).unwrap_or(&b64);
    let bytes = base64::engine::general_purpose::STANDARD.decode(raw).map_err(|e| e.to_string())?;
    let mut h = std::collections::hash_map::DefaultHasher::new();
    bytes.hash(&mut h);
    let dir = data_dir(&app).join("assets");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let ext: String = ext.chars().filter(|c| c.is_ascii_alphanumeric()).take(4).collect();
    let p = dir.join(format!("{:016x}.{}", h.finish(), if ext.is_empty() { "png".into() } else { ext }));
    if !p.exists() { std::fs::write(&p, bytes).map_err(|e| e.to_string())?; }
    Ok(p.to_string_lossy().into_owned())
}

/// Saves a picture (the thumbnail) where the user chose.
#[tauri::command]
fn write_image(path: String, b64: String) -> Result<(), String> {
    let raw = b64.split_once(',').map(|x| x.1).unwrap_or(&b64);
    let bytes = base64::engine::general_purpose::STANDARD.decode(raw).map_err(|e| e.to_string())?;
    if let Some(d) = std::path::Path::new(&path).parent() { let _ = std::fs::create_dir_all(d); }
    std::fs::write(&path, bytes).map_err(|e| {
        let l = e.to_string().to_lowercase();
        if l.contains("denied") || l.contains("os error 5") { format!("Windows did not allow V Edit to save here ({e}). If this is Documents, Pictures or Desktop, allow V Edit in Windows Security › Ransomware protection, or choose another folder.") } else { e.to_string() }
    })
}

/// Copies one file (Collect project). Makes the folder first.
#[tauri::command]
async fn copy_file(from: String, to: String) -> Result<(), String> {
    if let Some(dir) = std::path::Path::new(&to).parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("Cannot make the folder {}: {e}", dir.display()))?;
    }
    std::fs::copy(&from, &to).map(|_| ()).map_err(|e| format!("Cannot copy {from}: {e}"))
}

#[tauri::command]
fn default_output_dir(app: AppHandle) -> String {
    // Videos first; if Windows blocks writing there (Controlled folder access), use a folder in the user's home.
    let home = app.path().home_dir().ok();
    let mut tries: Vec<std::path::PathBuf> = Vec::new();
    if let Ok(v) = app.path().video_dir() { tries.push(v.join("V Edit")); }
    if let Some(h) = &home { tries.push(h.join("V Edit exports")); }
    for d in &tries {
        if check_dir(d).is_ok() { return d.to_string_lossy().into_owned(); }
    }
    home.map(|p| p.to_string_lossy().into_owned()).unwrap_or_default()
}

fn check_dir(d: &std::path::Path) -> Result<(), String> {
    std::fs::create_dir_all(d).map_err(|e| e.to_string())?;
    let probe = d.join(format!(".vedit-write-test-{}", std::process::id()));
    std::fs::write(&probe, b"ok").map_err(|e| e.to_string())?;
    let _ = std::fs::remove_file(&probe);
    Ok(())
}

/// Tries to write a small file in the folder before an export. Returns "" when fine, else a plain message.
#[tauri::command]
fn check_writable(dir: String) -> String {
    match check_dir(std::path::Path::new(&dir)) {
        Ok(()) => String::new(),
        Err(e) => {
            let l = e.to_lowercase();
            if l.contains("denied") || l.contains("not permitted") || l.contains("os error 5") {
                format!("Windows did not allow V Edit to save in \"{dir}\". If this is Documents, Videos, Pictures or Desktop, Windows Security may be blocking it: open Windows Security › Virus & threat protection › Ransomware protection › Allow an app through Controlled folder access, and add V Edit. Or choose another folder.\n\n(Windows said: {e})")
            } else {
                format!("Cannot save in \"{dir}\": {e}")
            }
        }
    }
}

/// Opens a file with its default app (Play after export).
#[tauri::command]
fn open_path(path: String) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let _ = std::process::Command::new("explorer").raw_arg(format!("\"{}\"", path.replace('/', "\\"))).spawn();
    }
    #[cfg(target_os = "macos")]
    { let _ = std::process::Command::new("open").arg(&path).spawn(); }
    #[cfg(all(unix, not(target_os = "macos")))]
    { let _ = std::process::Command::new("xdg-open").arg(&path).spawn(); }
}

#[tauri::command]
fn reveal_in_folder(path: String) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let p = path.replace('/', "\\");
        let pp = std::path::Path::new(&p);
        if pp.is_file() {
            // raw_arg keeps the quotes exactly as Explorer wants them (paths with spaces)
            let _ = std::process::Command::new("explorer").raw_arg(format!("/select,\"{p}\"")).spawn();
        } else {
            let dir = if pp.is_dir() { pp.to_path_buf() } else { pp.parent().map(|x| x.to_path_buf()).unwrap_or_default() };
            let _ = std::process::Command::new("explorer").raw_arg(format!("\"{}\"", dir.to_string_lossy())).spawn();
        }
    }
    #[cfg(target_os = "macos")]
    {
        let _ = std::process::Command::new("open").args(["-R", &path]).spawn();
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let dir = std::path::Path::new(&path).parent().map(|p| p.to_string_lossy().into_owned()).unwrap_or(path);
        let _ = std::process::Command::new("xdg-open").arg(dir).spawn();
    }
}

#[tauri::command]
fn queue_add(app: AppHandle, queue: State<'_, Arc<Queue>>, req: RenderRequest) -> String {
    queue.inner().add(&app, req)
}
#[tauri::command]
fn queue_list(queue: State<'_, Arc<Queue>>) -> Vec<JobView> {
    queue.list()
}
#[tauri::command]
fn queue_cancel(app: AppHandle, queue: State<'_, Arc<Queue>>, id: String) {
    queue.cancel(&app, &id)
}
#[tauri::command]
fn queue_remove(app: AppHandle, queue: State<'_, Arc<Queue>>, id: String) {
    queue.remove(&app, &id)
}
#[tauri::command]
fn queue_clear_finished(app: AppHandle, queue: State<'_, Arc<Queue>>) {
    queue.clear_finished(&app)
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            let q = Queue::new(cache_dir(app.handle()).join("render"));
            app.manage(q);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            ffmpeg_status, probe_media, make_thumbnail, get_waveform, sound_info, make_proxy, read_lyrics_tags,
            write_overlay, write_text_file, save_project_file, load_project_file,
            autosave_write, autosave_read, session_start, session_end, files_exist,
            default_output_dir, reveal_in_folder, check_writable, open_path, find_files, copy_file, templates_read, templates_write, project_autosave, project_versions, project_items, write_asset, write_image,
            queue_add, queue_list, queue_cancel, queue_remove, queue_clear_finished
        ])
        .run(tauri::generate_context!())
        .expect("error while running V Edit");
}
