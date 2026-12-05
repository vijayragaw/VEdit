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
fn save_project_file(path: String, json: String) -> Result<(), String> {
    project::save(&path, &json)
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

#[tauri::command]
fn default_output_dir(app: AppHandle) -> String {
    app.path().video_dir().or_else(|_| app.path().home_dir()).map(|p| p.to_string_lossy().into_owned()).unwrap_or_default()
}

#[tauri::command]
fn reveal_in_folder(path: String) {
    #[cfg(windows)]
    {
        let _ = ffmpeg::command("explorer").arg(format!("/select,{}", path.replace('/', "\\"))).spawn();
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
        .setup(|app| {
            let q = Queue::new(cache_dir(app.handle()).join("render"));
            app.manage(q);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            ffmpeg_status, probe_media, make_thumbnail, get_waveform, sound_info, make_proxy, read_lyrics_tags,
            write_overlay, write_text_file, save_project_file, load_project_file,
            autosave_write, autosave_read, session_start, session_end, files_exist,
            default_output_dir, reveal_in_folder,
            queue_add, queue_list, queue_cancel, queue_remove, queue_clear_finished
        ])
        .run(tauri::generate_context!())
        .expect("error while running V Edit");
}
