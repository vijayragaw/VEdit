//! Locating and launching FFmpeg / FFprobe.
use std::path::PathBuf;
use std::process::Command;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

fn exe_dir() -> Option<PathBuf> {
    std::env::current_exe().ok()?.parent().map(|p| p.to_path_buf())
}

/// Order: VEDIT_FFMPEG / VEDIT_FFPROBE env var, bundled copy next to the app, then PATH.
fn find(name: &str) -> String {
    let exe = if cfg!(windows) { format!("{name}.exe") } else { name.to_string() };
    if let Ok(p) = std::env::var(format!("VEDIT_{}", name.to_uppercase())) {
        if !p.is_empty() {
            return p;
        }
    }
    if let Some(d) = exe_dir() {
        for sub in ["", "bin", "resources", "resources/bin"] {
            let c = d.join(sub).join(&exe);
            if c.exists() {
                return c.to_string_lossy().into_owned();
            }
        }
    }
    exe
}

pub fn ffmpeg() -> String {
    find("ffmpeg")
}
pub fn ffprobe() -> String {
    find("ffprobe")
}

/// A Command that never opens a console window on Windows.
pub fn command(prog: &str) -> Command {
    #[allow(unused_mut)]
    let mut c = Command::new(prog);
    #[cfg(windows)]
    c.creation_flags(0x0800_0000);
    c
}

/// Returns (first version line, major version). Git builds ("N-12345-g...") count as very new.
pub fn version() -> Option<(String, u32)> {
    let out = command(&ffmpeg()).arg("-version").output().ok()?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout).to_string();
    let line = text.lines().next()?.to_string();
    let v = line.split_whitespace().nth(2)?.to_string();
    let major = if v.starts_with('N') || v.starts_with('n') {
        99
    } else {
        v.trim_start_matches(|c: char| !c.is_ascii_digit())
            .split(|c: char| !c.is_ascii_digit())
            .next()
            .and_then(|s| s.parse().ok())
            .unwrap_or(6)
    };
    Some((line, major))
}

/// Which H.264 encoders this FFmpeg build contains (presence, not proof the GPU exists).
pub fn hw_encoders() -> Vec<String> {
    let mut found = vec![];
    if let Ok(out) = command(&ffmpeg()).args(["-hide_banner", "-encoders"]).output() {
        let t = String::from_utf8_lossy(&out.stdout);
        for e in ["h264_nvenc", "h264_qsv", "h264_amf"] {
            if t.contains(e) {
                found.push(e.to_string());
            }
        }
    }
    found
}
