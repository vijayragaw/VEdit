# V Edit — Video Studio

Lightweight, fully local Windows video editor (Angular + Tauri + Rust + FFmpeg). Built for lyric videos (Tamil + English) but works for any video. No cloud, no account, no AI, no subscription.

## Install (users)
Run `V Edit_1.0.0_x64-setup.exe`. It installs per-user (no admin). Needs Windows 10/11 with WebView2 (built in on Win 11 and updated Win 10). FFmpeg is bundled.

## Build the installer
A Windows `.exe` must be built on Windows.
**Easiest:** push this folder to GitHub → Actions → "Build Windows installer" → download the artifact.
**Locally (Windows):**
1. Install Node 22+, Rust (rustup), and Visual Studio Build Tools (C++).
2. Put `ffmpeg.exe` and `ffprobe.exe` (ffmpeg 6+; 7+ recommended) in `src-tauri/bin/`.
3. `npm ci` then `npx tauri build` → installer in `src-tauri/target/release/bundle/nsis/`.
Dev mode: `npx tauri dev`. UI-only (no export): `npm start`.

## Features
- Media library (video/image/audio), preview, multitrack timeline, zoom, snap, undo/redo
- Trim, split (S), delete, loop (L, "Loop to end"), duplicate (Ctrl+D), drag/rearrange
- Fade / dissolve / slide transitions, basic effects
- Audio: MP3/WAV, multiple tracks, waveforms, volume, fade in/out; video audio muted by default, per-clip enable
- Lyrics: tap-to-sync start and end (Enter / E while playing), edit times, import from song tags, SRT import/export, Tamil fonts (bundled), your own font file, bold/italic/spacing, size/colour/position, text animations
- Intro/outro cards, saved channel branding (name/logo/copyright)
- Shorts: multiple 9:16 shorts from one song, each with its own background
- Export MP4 720p/1080p/4K, 30/60 fps, wide or 9:16, 20-second test export, thumbnail, SRT, render queue with progress/cancel, output folder choice, clear errors, GPU encoder with CPU fallback
- Projects `.vedit`, autosave every 2 s, crash recovery, media relinking

## Shortcuts
Space play/pause · S split · L loop · Delete remove · Ctrl+Z/Y undo/redo · Ctrl+S save · Ctrl+O open · Ctrl+I import · Enter/E tap lyric start/end · ←/→ seek (Shift = 5 s)

## Known limits
- Tested: UI flows in a browser harness; render pipeline against real FFmpeg (Linux). Not yet run: the Tauri window and installer on Windows — please test and report.
- Text zoom/blur animations are not included (preview/export parity).
- Preview volume capped at 100%. Preview of some codecs may use an auto-made proxy.
- 4K depends on your hardware; export time depends on your PC.
