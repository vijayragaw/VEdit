//! Media probing, thumbnails, waveforms and preview proxies (all local, via FFmpeg/FFprobe).
use crate::ffmpeg;
use base64::Engine;
use serde::Serialize;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::Stdio;

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct MediaInfo {
    pub path: String,
    pub name: String,
    pub kind: String, // video | audio | image
    pub duration: f64,
    pub width: u32,
    pub height: u32,
    pub fps: f64,
    pub has_audio: bool,
    pub codec: String,
    pub size: u64,
}

const IMAGE_EXT: &[&str] = &["jpg", "jpeg", "png", "webp", "bmp", "tif", "tiff", "gif"];
const AUDIO_EXT: &[&str] = &["mp3", "wav", "m4a", "aac", "flac", "ogg", "opus", "wma"];

fn ext_of(path: &str) -> String {
    Path::new(path).extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase()
}

fn run_probe(path: &str) -> Result<serde_json::Value, String> {
    let out = ffmpeg::command(&ffmpeg::ffprobe())
        .args(["-v", "error", "-print_format", "json", "-show_format", "-show_streams", path])
        .output()
        .map_err(|e| format!("FFprobe could not be started ({e}). Install FFmpeg or place ffprobe next to the app."))?;
    if !out.status.success() {
        return Err(format!("This file could not be read: {}", String::from_utf8_lossy(&out.stderr).trim()));
    }
    serde_json::from_slice(&out.stdout).map_err(|e| e.to_string())
}

fn parse_rate(s: &str) -> f64 {
    let mut it = s.split('/');
    let a: f64 = it.next().and_then(|x| x.parse().ok()).unwrap_or(0.0);
    let b: f64 = it.next().and_then(|x| x.parse().ok()).unwrap_or(1.0);
    if b == 0.0 { 0.0 } else { a / b }
}

pub fn probe(path: &str) -> Result<MediaInfo, String> {
    let v = run_probe(path)?;
    let streams = v["streams"].as_array().cloned().unwrap_or_default();
    let ext = ext_of(path);
    let is_attached = |s: &serde_json::Value| s["disposition"]["attached_pic"].as_i64() == Some(1);
    let vs = streams.iter().find(|s| s["codec_type"] == "video" && !is_attached(s));
    let au = streams.iter().find(|s| s["codec_type"] == "audio");
    let mut kind = if IMAGE_EXT.contains(&ext.as_str()) {
        "image"
    } else if AUDIO_EXT.contains(&ext.as_str()) {
        "audio"
    } else if vs.is_some() {
        "video"
    } else if au.is_some() {
        "audio"
    } else {
        return Err("No video, audio or image stream found in this file.".into());
    };
    if kind == "video" && vs.is_none() {
        kind = "audio";
    }
    let mut duration = v["format"]["duration"].as_str().and_then(|d| d.parse::<f64>().ok()).unwrap_or(0.0);
    if kind == "image" || !duration.is_finite() || duration <= 0.0 {
        duration = if kind == "image" { 5.0 } else { duration.max(0.0) };
    }
    let (width, height, fps, codec) = match vs {
        Some(s) => (
            s["width"].as_u64().unwrap_or(0) as u32,
            s["height"].as_u64().unwrap_or(0) as u32,
            {
                let a = parse_rate(s["avg_frame_rate"].as_str().unwrap_or("0/1"));
                if a > 0.0 { a } else { parse_rate(s["r_frame_rate"].as_str().unwrap_or("0/1")) }
            },
            s["codec_name"].as_str().unwrap_or("").to_string(),
        ),
        None => (0, 0, 0.0, au.and_then(|a| a["codec_name"].as_str()).unwrap_or("").to_string()),
    };
    let size = std::fs::metadata(path).map(|m| m.len()).unwrap_or(0);
    Ok(MediaInfo {
        path: path.to_string(),
        name: Path::new(path).file_name().and_then(|n| n.to_str()).unwrap_or(path).to_string(),
        kind: kind.to_string(),
        duration,
        width,
        height,
        fps,
        has_audio: au.is_some() && kind != "image",
        codec,
        size,
    })
}

/// Lyrics stored inside an audio file's tags (e.g. ID3 USLT), if any.
pub fn lyrics_tag(path: &str) -> Result<String, String> {
    let v = run_probe(path)?;
    let mut best = String::new();
    let mut scan = |tags: &serde_json::Value| {
        if let Some(obj) = tags.as_object() {
            for (k, val) in obj {
                if k.to_lowercase().contains("lyrics") {
                    if let Some(s) = val.as_str() {
                        if s.len() > best.len() {
                            best = s.to_string();
                        }
                    }
                }
            }
        }
    };
    scan(&v["format"]["tags"]);
    if let Some(arr) = v["streams"].as_array() {
        for s in arr {
            scan(&s["tags"]);
        }
    }
    Ok(best)
}

fn cache_key(path: &str, extra: &str) -> String {
    let meta = std::fs::metadata(path).ok();
    let size = meta.as_ref().map(|m| m.len()).unwrap_or(0);
    let mt = meta
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let mut h: u64 = 0xcbf29ce484222325;
    for b in format!("{path}|{size}|{mt}|{extra}").bytes() {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    format!("{h:016x}")
}

pub fn thumbnail(path: &str, kind: &str, duration: f64, dir: &Path) -> Result<String, String> {
    if kind == "audio" {
        return Ok(String::new());
    }
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let out: PathBuf = dir.join(format!("{}.jpg", cache_key(path, "thumb")));
    if out.exists() {
        return Ok(out.to_string_lossy().into_owned());
    }
    let t = if kind == "video" { (duration * 0.1).min(1.0).max(0.0) } else { 0.0 };
    let st = ffmpeg::command(&ffmpeg::ffmpeg())
        .args(["-y", "-v", "error", "-ss", &format!("{t:.2}"), "-i", path, "-frames:v", "1", "-vf", "scale=256:-2", "-q:v", "5"])
        .arg(&out)
        .output()
        .map_err(|e| e.to_string())?;
    if !st.status.success() || !out.exists() {
        return Err(String::from_utf8_lossy(&st.stderr).trim().to_string());
    }
    Ok(out.to_string_lossy().into_owned())
}

/// Peaks at 100 per second, one byte each (0..255), base64 encoded.
pub fn waveform(path: &str, dir: &Path) -> Result<String, String> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let cache: PathBuf = dir.join(format!("{}.wf", cache_key(path, "wf1")));
    if let Ok(b) = std::fs::read(&cache) {
        return Ok(base64::engine::general_purpose::STANDARD.encode(b));
    }
    let mut child = ffmpeg::command(&ffmpeg::ffmpeg())
        .args(["-v", "error", "-i", path, "-vn", "-ac", "1", "-ar", "8000", "-f", "s16le", "-"])
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| e.to_string())?;
    let mut so = child.stdout.take().ok_or("no output")?;
    let mut peaks: Vec<u8> = vec![];
    let mut buf = vec![0u8; 65536];
    let mut carry: Option<u8> = None;
    let (mut cur, mut cnt) = (0i32, 0u32);
    loop {
        let n = so.read(&mut buf).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        let mut i = 0;
        let mut data: Vec<u8> = Vec::with_capacity(n + 1);
        if let Some(c) = carry.take() {
            data.push(c);
        }
        data.extend_from_slice(&buf[..n]);
        while i + 1 < data.len() {
            let s = i16::from_le_bytes([data[i], data[i + 1]]) as i32;
            cur = cur.max(s.abs());
            cnt += 1;
            if cnt == 80 {
                peaks.push(((cur as f32 / 32768.0).sqrt() * 255.0).min(255.0) as u8);
                cur = 0;
                cnt = 0;
            }
            i += 2;
        }
        if i < data.len() {
            carry = Some(data[i]);
        }
    }
    let _ = child.wait();
    if cnt > 0 {
        peaks.push(((cur as f32 / 32768.0).sqrt() * 255.0).min(255.0) as u8);
    }
    if peaks.is_empty() {
        return Err("No audio found in this file.".into());
    }
    let _ = std::fs::write(&cache, &peaks);
    Ok(base64::engine::general_purpose::STANDARD.encode(peaks))
}

/// Preview-friendly copy for files the built-in player cannot decode (e.g. HEVC, MKV, WMA).
pub fn proxy(path: &str, kind: &str, dir: &Path) -> Result<String, String> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let ext = if kind == "audio" { "m4a" } else { "mp4" };
    let out = dir.join(format!("{}.{ext}", cache_key(path, "proxy1")));
    if out.exists() {
        return Ok(out.to_string_lossy().into_owned());
    }
    let tmp = dir.join(format!("{}.part.{ext}", cache_key(path, "proxy1")));
    let mut cmd = ffmpeg::command(&ffmpeg::ffmpeg());
    cmd.args(["-y", "-v", "error", "-i", path]);
    if kind == "audio" {
        cmd.args(["-vn", "-c:a", "aac", "-b:a", "192k"]);
    } else {
        cmd.args(["-vf", "scale=-2:540", "-c:v", "libx264", "-preset", "ultrafast", "-crf", "28", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart"]);
    }
    let st = cmd.arg(&tmp).output().map_err(|e| e.to_string())?;
    if !st.status.success() {
        let _ = std::fs::remove_file(&tmp);
        return Err(String::from_utf8_lossy(&st.stderr).trim().to_string());
    }
    std::fs::rename(&tmp, &out).map_err(|e| e.to_string())?;
    Ok(out.to_string_lossy().into_owned())
}
