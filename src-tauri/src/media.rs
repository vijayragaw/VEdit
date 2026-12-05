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

/* ------------------------------------------------------------------ voice and beats
   No AI. Voice: film-song singers sit in the centre of the stereo mix, most instruments are spread
   left and right; the centre minus the sides, in the voice range (250–3500 Hz), shows where someone
   sings. Beats: rises in loudness, then the steady pulse that best fits them. */

#[derive(serde::Serialize, Clone, Debug, Default)]
pub struct SoundInfo {
    /// parts with singing, seconds in the file
    pub voice: Vec<[f64; 2]>,
    pub beats: Vec<f64>,
    pub bpm: f64,
    /// true when the song is mono, so voice parts are only a guess from loudness
    pub mono: bool,
}

/// Reads the file as two signals at 8 kHz: the centre and the sides, both in the voice range.
fn mid_side(path: &str) -> Result<(Vec<f32>, Vec<f32>), String> {
    let mut child = ffmpeg::command(&ffmpeg::ffmpeg())
        .args([
            "-v", "error", "-i", path, "-vn", "-filter_complex",
            "[0:a]aformat=channel_layouts=stereo,asplit[a][b];\
             [a]pan=mono|c0=0.5*c0+0.5*c1,highpass=f=250,lowpass=f=3500[m];\
             [b]pan=mono|c0=0.5*c0-0.5*c1,highpass=f=250,lowpass=f=3500[s];\
             [m][s]amerge=inputs=2[o]",
            "-map", "[o]", "-ar", "8000", "-f", "s16le", "-",
        ])
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| e.to_string())?;
    let mut so = child.stdout.take().ok_or("no output")?;
    let mut raw = vec![];
    so.read_to_end(&mut raw).map_err(|e| e.to_string())?;
    let _ = child.wait();
    let (mut m, mut s) = (Vec::with_capacity(raw.len() / 4), Vec::with_capacity(raw.len() / 4));
    for f in raw.chunks_exact(4) {
        m.push(i16::from_le_bytes([f[0], f[1]]) as f32 / 32768.0);
        s.push(i16::from_le_bytes([f[2], f[3]]) as f32 / 32768.0);
    }
    Ok((m, s))
}

fn rms(x: &[f32]) -> f32 {
    if x.is_empty() { return 0.0; }
    (x.iter().map(|v| v * v).sum::<f32>() / x.len() as f32).sqrt()
}

fn percentile(v: &[f32], q: f32) -> f32 {
    let mut s: Vec<f32> = v.iter().cloned().filter(|x| x.is_finite()).collect();
    if s.is_empty() { return 0.0; }
    s.sort_by(|a, b| a.partial_cmp(b).unwrap());
    s[((s.len() - 1) as f32 * q).round() as usize]
}

/// Voice parts from centre and side signals (8 kHz).
pub fn voice_parts(m: &[f32], s: &[f32]) -> (Vec<[f64; 2]>, bool) {
    let hop = 400; // 50 ms
    let n = m.len() / hop;
    if n < 4 { return (vec![], false); }
    let em: Vec<f32> = (0..n).map(|i| rms(&m[i * hop..(i + 1) * hop])).collect();
    let es: Vec<f32> = (0..n).map(|i| rms(&s[i * hop..(i + 1) * hop])).collect();
    let mono = es.iter().sum::<f32>() < 0.02 * em.iter().sum::<f32>().max(1e-9);
    // how much the centre stands out over the sides
    let raw: Vec<f32> = (0..n).map(|i| if mono { em[i] } else { (em[i] - 1.1 * es[i]).max(0.0) }).collect();
    // smooth over 250 ms
    let k = 2usize;
    let sm: Vec<f32> = (0..n).map(|i| {
        let a = i.saturating_sub(k); let b = (i + k + 1).min(n);
        raw[a..b].iter().sum::<f32>() / (b - a) as f32
    }).collect();
    let top = percentile(&sm, 0.9);
    let floor = percentile(&sm, 0.2);
    let on = floor + (top - floor) * if mono { 0.45 } else { 0.3 };
    let off = floor + (top - floor) * if mono { 0.3 } else { 0.18 };
    let mut parts: Vec<[f64; 2]> = vec![];
    let mut cur: Option<usize> = None;
    for i in 0..n {
        match cur {
            None if sm[i] > on => cur = Some(i),
            Some(a) if sm[i] < off => { parts.push([a as f64 * 0.05, i as f64 * 0.05]); cur = None; }
            _ => {}
        }
    }
    if let Some(a) = cur { parts.push([a as f64 * 0.05, n as f64 * 0.05]); }
    // join parts with short breaths between them, drop very short ones
    let mut out: Vec<[f64; 2]> = vec![];
    for p in parts {
        if let Some(l) = out.last_mut() { if p[0] - l[1] < 0.3 { l[1] = p[1]; continue; } }
        out.push(p);
    }
    out.retain(|p| p[1] - p[0] >= 0.35);
    (out, mono)
}

/// Beats (seconds) and tempo from the loudness of the whole sound (8 kHz).
pub fn beats(m: &[f32], s: &[f32]) -> (Vec<f64>, f64) {
    let hop = 80; // 10 ms
    let n = m.len() / hop;
    if n < 300 { return (vec![], 0.0); }
    let le: Vec<f32> = (0..n).map(|i| {
        let a = i * hop; let b = a + hop;
        let e = m[a..b].iter().zip(&s[a..b]).map(|(x, y)| x * x + y * y).sum::<f32>() / hop as f32;
        (e + 1e-7).ln()
    }).collect();
    // onset strength: how much louder than the 100 ms before
    let mut on = vec![0f32; n];
    for i in 10..n {
        let prev = le[i - 10..i].iter().sum::<f32>() / 10.0;
        on[i] = (le[i] - prev).max(0.0);
    }
    // tempo: the period (60–180 BPM) the onsets repeat at most
    let (lo, hi) = (33usize, 100usize); // frames: 180 BPM .. 60 BPM
    let mean = on.iter().sum::<f32>() / n as f32;
    let c: Vec<f32> = on.iter().map(|v| v - mean).collect();
    let mut best = (0usize, f32::MIN);
    for lag in lo..=hi {
        let mut acc = 0f32;
        for i in lag..n { acc += c[i] * c[i - lag]; }
        // a mild preference for 80–130 BPM, where most songs are
        let bpm = 6000.0 / lag as f32;
        let w = 1.0 - ((bpm - 105.0) / 120.0).powi(2) * 0.5;
        if acc * w > best.1 { best = (lag, acc * w); }
    }
    let period = best.0.max(1);
    // phase: where the pulse lines up with the most onsets
    let mut ph = (0usize, f32::MIN);
    for p in 0..period {
        let s: f32 = (p..n).step_by(period).map(|i| on[i]).sum();
        if s > ph.1 { ph = (p, s); }
    }
    // the grid, each beat nudged (±20 ms) to the strongest onset near it; quiet parts get no beats
    let quiet = percentile(&le, 0.1) + 1.5;
    let mut out = vec![];
    let mut i = ph.0;
    while i < n {
        let a = i.saturating_sub(2); let b = (i + 3).min(n);
        let j = (a..b).max_by(|x, y| on[*x].partial_cmp(&on[*y]).unwrap()).unwrap_or(i);
        let at = if on[j] > 0.0 { j } else { i };
        if le[at.min(n - 1)] > quiet { out.push(at as f64 * 0.01); }
        i += period;
    }
    (out, 6000.0 / period as f64)
}

/// Voice parts and beats of a song (cached).
pub fn sound_info(path: &str, dir: &Path) -> Result<SoundInfo, String> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let cache: PathBuf = dir.join(format!("{}.json", cache_key(path, "snd2")));
    if let Ok(t) = std::fs::read_to_string(&cache) {
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(&t) {
            let voice = v["voice"].as_array().map(|a| a.iter().filter_map(|p| Some([p[0].as_f64()?, p[1].as_f64()?])).collect()).unwrap_or_default();
            let beats = v["beats"].as_array().map(|a| a.iter().filter_map(|x| x.as_f64()).collect()).unwrap_or_default();
            return Ok(SoundInfo { voice, beats, bpm: v["bpm"].as_f64().unwrap_or(0.0), mono: v["mono"].as_bool().unwrap_or(false) });
        }
    }
    let (m, s) = mid_side(path)?;
    let (voice, mono) = voice_parts(&m, &s);
    let (beats, bpm) = beats(&m, &s);
    let info = SoundInfo { voice, beats, bpm, mono };
    let _ = std::fs::write(&cache, serde_json::to_string(&serde_json::json!({ "voice": info.voice, "beats": info.beats, "bpm": info.bpm, "mono": info.mono })).unwrap_or_default());
    Ok(info)
}

#[cfg(test)]
mod sound_tests {
    use super::*;
    #[test]
    fn finds_voice_parts_and_beats_in_a_made_up_song() {
        if crate::ffmpeg::version().is_none() { return; }
        let d = std::env::temp_dir().join(format!("vedit-snd-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let p = d.join("song.wav").to_string_lossy().into_owned();
        // instruments: different on left and right; drums: a click every 0.5 s (120 BPM) on both sides,
        // panned; voice: a gliding tone in the centre at 2–5 s, 7–10 s and 12–14 s
        let voice = "between(t,2,5)+between(t,7,10)+between(t,12,14)";
        let st = crate::ffmpeg::command(&crate::ffmpeg::ffmpeg())
            .args(["-y", "-v", "error",
                "-f", "lavfi", "-i", "anoisesrc=d=16:c=pink:a=0.05:r=44100",
                "-f", "lavfi", "-i", "anoisesrc=d=16:c=brown:a=0.05:r=44100:seed=7",
                "-f", "lavfi", "-i", &format!("aevalsrc='({voice})*0.35*sin(2*PI*(330+40*sin(2*PI*5*t))*t)':s=44100:d=16"),
                "-f", "lavfi", "-i", "aevalsrc='0.9*exp(-60*mod(t,0.5))*sin(2*PI*90*t)':s=44100:d=16",
                "-filter_complex", "[0][1]amerge=inputs=2[ins];[3]pan=stereo|c0=0.9*c0|c1=0.5*c0[dr];[2]pan=stereo|c0=c0|c1=c0[vo];[ins][dr][vo]amix=inputs=3:normalize=0",
                &p])
            .status().unwrap();
        assert!(st.success());
        let info = sound_info(&p, &d).unwrap();
        eprintln!("{info:?}");
        let near = |t: f64| info.voice.iter().any(|v| (v[0] - t).abs() < 0.3);
        assert!(near(2.0) && near(7.0) && near(12.0), "voice starts: {:?}", info.voice);
        assert!(info.voice.iter().all(|v| !(v[0] > 5.4 && v[1] < 6.6)), "no voice found in the break: {:?}", info.voice);
        assert!((info.bpm - 120.0).abs() < 4.0, "bpm {}", info.bpm);
        let on_grid = info.beats.iter().filter(|b| ((*b * 2.0) - (*b * 2.0).round()).abs() < 0.08).count();
        assert!(on_grid as f64 > info.beats.len() as f64 * 0.8, "beats {:?}", info.beats);
    }
}

#[cfg(test)]
mod sound_file {
    /// VEDIT_SND=path cargo test sound_of_file -- --nocapture
    #[test]
    fn sound_of_file() {
        let Ok(p) = std::env::var("VEDIT_SND") else { return };
        let d = std::env::temp_dir().join("vedit-snd-file");
        let i = super::sound_info(&p, &d).unwrap();
        println!("bpm {:.1} mono {} voice parts {} beats {}", i.bpm, i.mono, i.voice.len(), i.beats.len());
        for v in i.voice.iter().take(40) { println!("  {:.2}–{:.2}", v[0], v[1]); }
    }
}
