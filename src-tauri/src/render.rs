//! Turns a render request into one FFmpeg command and runs it.
//!
//! The editor sends a flat, already-resolved description (clips + overlay images). Everything here
//! is pure planning (`build_plan`) except `run_render`, so the planner is unit-tested.
use crate::ffmpeg;
use serde::Deserialize;
use std::io::{BufRead, BufReader, Read};
use std::path::Path;
use std::process::{Child, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct REffect {
    pub brightness: f64, // -1..1
    pub contrast: f64,   // 0..3
    pub saturation: f64, // 0..3
    pub blur: f64,       // 0..30
    pub grayscale: bool,
    pub sepia: bool,
    pub vignette: bool,
    pub hue: f64, // degrees
    pub off: bool, // grade switched off
}
impl Default for REffect {
    fn default() -> Self {
        REffect { brightness: 0.0, contrast: 1.0, saturation: 1.0, blur: 0.0, grayscale: false, sepia: false, vignette: false, hue: 0.0, off: false }
    }
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RTransition {
    pub kind: String, // an id from src/app/core/transitions.ts
    pub duration: f64,
    /// ffconcat list of frames drawn by the editor (moving shape mask, or light leak)
    #[serde(default)]
    pub frames: String,
    /// zoom-through / shape reveal / match cut (src/app/core/spot.ts)
    #[serde(default)]
    pub spot: Option<RSpot>,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RSpot {
    pub x: f64,
    pub y: f64,
    #[serde(default)]
    pub x2: Option<f64>,
    #[serde(default)]
    pub y2: Option<f64>,
    #[serde(default = "half")]
    pub bx: f64,
    #[serde(default = "half")]
    pub by: f64,
    #[serde(default = "eight")]
    pub zoom: f64,
    #[serde(default)]
    pub speed: String,
    #[serde(default)]
    pub blur: bool,
    #[serde(default)]
    pub flash: bool,
}
fn half() -> f64 { 0.5 }
fn eight() -> f64 { 8.0 }
impl Default for RSpot {
    fn default() -> Self { RSpot { x: 0.5, y: 0.45, x2: None, y2: None, bx: 0.5, by: 0.5, zoom: 8.0, speed: String::new(), blur: true, flash: false } }
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct RClip {
    pub kind: String, // video | image | audio
    pub path: String,
    pub layer: i32, // 0 = bottom video layer
    pub start: f64, // timeline start
    pub length: f64,
    pub in_point: f64,
    pub region: f64, // length of the source region that is repeated when looping
    pub lead: f64,   // offset into the first loop cycle (set when a range cut starts mid-loop)
    pub looped: bool,
    pub has_audio: bool,
    pub audio_on: bool,
    pub volume: f64,
    pub fade_in: f64,
    pub fade_out: f64,
    pub transition_in: Option<RTransition>,
    pub transition_out: Option<RTransition>,
    pub effect: REffect,
    pub fit: String, // cover | contain | blur
    pub speed: f64,  // source seconds per timeline second
    pub zoom: f64,   // 1..3
    pub pan_x: f64,  // 0..1
    pub pan_y: f64,  // 0..1
    pub darkness: f64, // 0..0.85
    pub pip: bool,     // picture-in-picture: the whole picture in a box
    pub box_x: f64,    // box centre, 0..1 of the frame
    pub box_y: f64,
    pub box_w: f64,    // box width, part of the frame width
    #[serde(default)]
    pub box_ar: f64,   // box shape (width / height); 0 = the picture's own shape
    pub vol_pts: Vec<VolPt>, // volume points, seconds from the clip start
    pub src_dur: f64,        // length of the source video (0 = unknown); a transition may read past the out point
    pub keys: Vec<RKey>,     // keyframes (src/app/core/motion.ts)
    pub anim_in: Option<RAnim>,
    pub anim_out: Option<RAnim>,
    pub anim_loop: Option<RAnim>,
    pub alpha: bool, // a picture with see-through parts (PNG): keep them see-through
    pub crop: Option<RCrop>, // parts cut off each side (0..1)
    pub rot: i32,            // 0, 90, 180, 270 (clockwise)
    pub flip_h: bool,
    pub flip_v: bool,
    pub key: Option<RChroma>, // green screen
    pub mask_png: String,     // shape mask drawn by the editor (white = shown), in picture space
    pub blend: String,        // "" (normal) | screen | overlay | multiply | lighten | darken | add | softlight | difference
    pub reverse: bool,        // plays backwards (sound too)
    pub freeze: bool,         // one still frame (the in point) for the whole clip, no sound
    pub curve: Vec<f64>,      // speed curve: source seconds per second for each equal part of the clip (empty = none)
    pub denoise: f64,         // 0..100 sound clean-up
    pub echo: Option<REcho>,  // room / hall / echo
    pub cut: f64,             // timeline seconds cut off the start of a reversed / frozen / curved clip (range export)
    pub full_len: f64,        // its whole length before a range export cut it (0 = length)
}

#[derive(Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct REcho {
    pub kind: String, // room | hall | echo
    pub mix: f64,     // 0..100
}

fn special(c: &RClip) -> bool { c.kind != "image" && !c.looped && (c.freeze || c.reverse || c.curve.len() > 1) }

/// FFmpeg filter for the sound clean-up and space of a clip ("" when off).
fn sound_fx(c: &RClip) -> String {
    let mut s = String::new();
    if c.denoise > 0.5 {
        s += &format!(",afftdn=nr={}:nf=-40", n(6.0 + 0.24 * c.denoise.clamp(0.0, 100.0)));
    }
    if let Some(e) = c.echo.as_ref().filter(|e| e.mix > 0.5) {
        let m = (e.mix / 100.0).clamp(0.0, 1.0);
        let d = |v: &[f64]| v.iter().map(|x| n(x * m)).collect::<Vec<_>>().join("|");
        s += &match e.kind.as_str() {
            "hall" => format!(",aecho=0.8:0.9:110|220|340:{}", d(&[0.5, 0.35, 0.2])),
            "echo" => format!(",aecho=0.8:0.9:420|840:{}", d(&[0.45, 0.2])),
            _ => format!(",aecho=0.8:0.9:35|60|90:{}", d(&[0.35, 0.25, 0.15])),
        };
    }
    s
}

/// setpts expression for a speed curve: input time (source seconds) -> output time (timeline seconds).
fn curve_setpts(v: &[f64], len: f64) -> String {
    let k = v.len();
    let d = len / k as f64;
    let mut s0 = vec![0.0f64; k + 1];
    for i in 0..k { s0[i + 1] = s0[i] + d * v[i]; }
    // beyond the last step the last speed goes on
    let mut e = format!("{}+(T-{})/{}", n(len), n(s0[k]), n(v[k - 1]));
    for i in (0..k).rev() {
        e = format!("if(lt(T,{}),{}+(T-{})/{},{})", n(s0[i + 1]), n(d * i as f64), n(s0[i]), n(v[i]), e);
    }
    format!("setpts='({e})/TB'")
}

#[derive(Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct RCrop {
    pub l: f64,
    pub t: f64,
    pub r: f64,
    pub b: f64,
}

#[derive(Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct RChroma {
    pub color: String,
    pub sim: f64,
    pub blend: f64,
}

/// Crop, turn, flip and green screen: on the picture itself, before it is fitted to the frame.
fn picture_filters(c: &RClip) -> Vec<String> {
    let mut v = vec![];
    if let Some(cr) = &c.crop {
        let (l, t, r, b) = (cr.l.clamp(0.0, 0.45), cr.t.clamp(0.0, 0.45), cr.r.clamp(0.0, 0.45), cr.b.clamp(0.0, 0.45));
        if l + t + r + b > 1e-4 {
            v.push(format!("crop=trunc(iw*{}/2)*2:trunc(ih*{}/2)*2:iw*{}:ih*{}", n(1.0 - l - r), n(1.0 - t - b), n(l), n(t)));
        }
    }
    if c.flip_h { v.push("hflip".into()); }
    if c.flip_v { v.push("vflip".into()); }
    match c.rot.rem_euclid(360) {
        90 => v.push("transpose=1".into()),
        180 => { v.push("hflip".into()); v.push("vflip".into()); }
        270 => v.push("transpose=2".into()),
        _ => {}
    }
    if let Some(k) = &c.key {
        v.push(format!("format=rgba,colorkey=0x{}:{}:{}", k.color.trim_start_matches('#'), n(k.sim.clamp(0.01, 1.0)), n(k.blend.clamp(0.0, 1.0))));
    }
    v
}

/// Puts a clip ([v]) over [cur] with a blend mode, only where the clip is (its see-through parts and
/// the time outside `en` leave [cur] as it is). Returns the lines and the new label.
#[allow(clippy::too_many_arguments)]
fn blend_over(cur: &str, v: &str, xy: &(String, String), en: &str, mode: &str, w: u32, h: u32, fps: u32, dur: f64, k: usize) -> (Vec<String>, String) {
    let out = format!("bo{k}");
    (
        vec![
            format!("color=c=black@0:s={w}x{h}:r={fps}:d={},format=rgba[bk{k}]", n(dur + 1.0)),
            format!("[bk{k}][{v}]overlay=x='{}':y='{}':eof_action=pass:format=auto,format=rgba,split[bl1{k}][bl2{k}]", xy.0, xy.1),
            format!("[bl2{k}]alphaextract[ba{k}]"),
            format!("[bl1{k}]format=gbrp[br{k}]"),
            format!("[{cur}]format=gbrp,split[bc1{k}][bc2{k}]"),
            format!("[bc2{k}][br{k}]blend=all_mode={mode}[bm{k}]"),
            format!("[bm{k}][ba{k}]alphamerge[bx{k}]"),
            format!("[bc1{k}][bx{k}]overlay=enable='{en}':eof_action=pass,format=yuv420p[{out}]"),
        ],
        out,
    )
}

/// One effect over [cur] inside `en`; returns the lines and the new label (none when it does nothing).
#[allow(clippy::too_many_arguments)]
fn fx_chain(f: &RFx, i: usize, cur: &str, en: &str, w: u32, h: u32, fps: u32, bp: f64, bph: f64, frames: Option<usize>, s0: f64) -> (Vec<String>, String) {
    let k = f.strength.clamp(0.0, 1.0);
    let out = format!("fx{i}");
    let beat = |sharp: u32| if bp > 0.01 { format!("pow(cos(PI*mod((T-{})/{},1)),{})", n(bph), n(bp), sharp) } else { "0".into() };
    // the effect works on a copy of the stretch, then is laid over [cur]
    let branch = |filters: String| -> (Vec<String>, String) {
        (
            vec![
                format!("[{cur}]split[fa{i}][fb{i}]"),
                format!("[fb{i}]trim=start={}:end={},{filters}[fe{i}]", n(f.start), n(f.end + 0.1)),
                format!("[fa{i}][fe{i}]overlay=eof_action=pass:enable='{en}',format=yuv420p[{out}]"),
            ],
            out.clone(),
        )
    };
    let direct = |filters: String| -> (Vec<String>, String) { (vec![format!("[{cur}]{filters}[{out}]")], out.clone()) };
    match f.kind.as_str() {
        "adjust" => {
            let e = f.effect.clone().unwrap_or_default();
            let mut ch = effect_chain(&e);
            if e.vignette && !e.off { ch += ",vignette=angle=PI/4"; }
            if ch.is_empty() { return (vec![], cur.to_string()); }
            branch(ch.trim_start_matches(',').to_string())
        }
        "bw" => branch(format!("hue=s={}", n(1.0 - k))),
        "cycle" => branch(format!("hue=h='t*{}'", n(60.0 * k))),
        "vignette" => branch(format!("vignette=angle={}", n(0.25 + 0.5 * k))),
        "dreamy" => (
            vec![
                format!("[{cur}]split[fa{i}][fb{i}]"),
                format!("[fb{i}]trim=start={}:end={},split[fc{i}][fd{i}]", n(f.start), n(f.end + 0.1)),
                format!("[fd{i}]gblur=sigma={}[fg{i}]", n(w as f64 / 90.0)),
                format!("[fc{i}][fg{i}]blend=all_mode=screen:all_opacity={}[fe{i}]", n(0.6 * k)),
                format!("[fa{i}][fe{i}]overlay=eof_action=pass:enable='{en}',format=yuv420p[{out}]"),
            ],
            out.clone(),
        ),
        "shake" => {
            let a = 0.02 * k;
            let (sw, sh) = (((w as f64 * 1.06) / 2.0).round() as u32 * 2, ((h as f64 * 1.06) / 2.0).round() as u32 * 2);
            branch(format!("scale={sw}:{sh},crop={w}:{h}:x='(iw-ow)/2-{}*sin(t*37)':y='(ih-oh)/2-{}*cos(t*29)'", n(w as f64 * a), n(h as f64 * a)))
        }
        "pulse" => {
            let z = format!("1+{}*{}", n(0.07 * k), beat(8).replace('T', "it"));
            // zoompan numbers its frames from 0: put them back at the effect's start
            branch(format!("zoompan=z='{z}':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=1:s={w}x{h}:fps={fps},setpts=PTS-STARTPTS+{}/TB", n(s0)))
        }
        "flash" => {
            if bp <= 0.01 { return (vec![], cur.to_string()); }
            direct(format!("drawbox=x=0:y=0:w=iw:h=ih:color=white@{}:t=fill:enable='({en})*lt(mod(t-{},{}),0.06)'", n(0.6 * k), n(bph), n(bp)))
        }
        "bright" => branch(format!("eq=brightness='{}*{}':eval=frame", n(0.2 * k), beat(8).replace('T', "t"))),
        "glitch" => {
            let (sw, sh) = (((w as f64 * 1.08) / 2.0).round() as u32 * 2, ((h as f64 * 1.08) / 2.0).round() as u32 * 2);
            let gate = format!("lt(mod(t*7.3,1),{})", n(0.15 * (0.4 + k)));
            (
                vec![
                    format!("[{cur}]split[fa{i}][fb{i}]"),
                    format!("[fb{i}]trim=start={}:end={},scale={sw}:{sh},crop={w}:{h}:x='(iw-ow)/2-{}*sin(floor(t*24)*12.9898)':y=(ih-oh)/2,rgbashift=rh=-{}:bh={}[fe{i}]", n(f.start), n(f.end + 0.1), n(w as f64 * 0.04), ((w as f64) * 0.012).round().max(1.0), ((w as f64) * 0.012).round().max(1.0)),
                    format!("[fa{i}][fe{i}]overlay=eof_action=pass:enable='({en})*{gate}',format=yuv420p[{out}]"),
                ],
                out.clone(),
            )
        }
        "rgb" => { let o = ((w as f64) * 0.006 * k).round().max(1.0); branch(format!("rgbashift=rh=-{o}:bh={o}")) }
        "vhs" => {
            let o = ((w as f64) * 0.004).round().max(1.0);
            branch(format!("eq=saturation={}:contrast=1.05,rgbashift=rh={o},noise=alls={}:allf=t,drawgrid=w=iw:h=4:t=1:c=black@{}", n(1.0 - 0.35 * k), n(12.0 * k), n(0.22 * k)))
        }
        "grain" => branch(format!("noise=alls={}:allf=t", n(18.0 * k))),
        "oldfilm" => {
            let m = |a: f64, b: f64| n(a * (1.0 - 0.8 * k) + b * 0.8 * k);
            branch(format!(
                "colorchannelmixer=rr={}:rg={}:rb={}:gr={}:gg={}:gb={}:br={}:bg={}:bb={},eq=brightness='{}*sin(t*40)':eval=frame,noise=alls={}:allf=t,vignette=angle={}",
                m(1.0, 0.393), m(0.0, 0.769), m(0.0, 0.189), m(0.0, 0.349), m(1.0, 0.686), m(0.0, 0.168), m(0.0, 0.272), m(0.0, 0.534), m(1.0, 0.131),
                n(0.04 * k), n(15.0 * k), n(0.2 + 0.3 * k)
            ))
        }
        "pixel" => {
            let nb = ((w as f64) / (6.0 + 30.0 * k)).round().max(8.0) as u32;
            branch(format!("scale={nb}:-2:flags=neighbor,scale={w}:{h}:flags=neighbor"))
        }
        "mirror" => (
            vec![
                format!("[{cur}]split[fa{i}][fb{i}]"),
                format!("[fb{i}]trim=start={}:end={},split[fc{i}][fd{i}]", n(f.start), n(f.end + 0.1)),
                format!("[fd{i}]crop=iw/2:ih:0:0,hflip[fm{i}]"),
                format!("[fc{i}][fm{i}]overlay=x=W/2[fe{i}]"),
                format!("[fa{i}][fe{i}]overlay=eof_action=pass:enable='{en}',format=yuv420p[{out}]"),
            ],
            out.clone(),
        ),
        "letterbox" => {
            let b = ((h as f64) * 0.12 * (0.5 + 0.5 * k)).round();
            direct(format!("drawbox=x=0:y=0:w=iw:h={b}:color=black:t=fill:enable='{en}',drawbox=x=0:y=ih-{b}:w=iw:h={b}:color=black:t=fill:enable='{en}'"))
        }
        _ => match frames {
            // particles and light leaks: the editor's 4-second loop, repeated over the stretch
            Some(fi) => (
                vec![
                    format!("[{fi}:v]scale={w}:{h},format=rgba,fps={fps},setpts=PTS-STARTPTS+{}/TB[fp{i}]", n(s0)),
                    format!("[{cur}][fp{i}]overlay=eof_action=pass:enable='{en}',format=yuv420p[{out}]"),
                ],
                out.clone(),
            ),
            None => (vec![], cur.to_string()),
        },
    }
}

/// Canvas-style blend mode name to FFmpeg's.
fn blend_mode(m: &str) -> Option<&'static str> {
    Some(match m {
        "screen" => "screen",
        "overlay" => "overlay",
        "multiply" => "multiply",
        "lighten" => "lighten",
        "darken" => "darken",
        "add" => "addition",
        "softlight" => "softlight",
        "difference" => "difference",
        _ => return None,
    })
}

#[derive(Deserialize, Clone, Debug)]
#[serde(default)]
pub struct RKey {
    pub t: f64,
    pub s: f64,
    pub x: f64, // % of the frame width
    pub y: f64, // % of the frame height
    pub r: f64, // degrees
    pub a: f64,
}
impl Default for RKey {
    fn default() -> Self {
        RKey { t: 0.0, s: 1.0, x: 0.0, y: 0.0, r: 0.0, a: 1.0 }
    }
}

#[derive(Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct RAnim {
    pub kind: String,
    pub dur: f64,
}

#[derive(Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct VolPt {
    pub t: f64,
    pub v: f64,
}
impl Default for RClip {
    fn default() -> Self {
        RClip {
            kind: "video".into(), path: String::new(), layer: 0, start: 0.0, length: 0.0, in_point: 0.0, region: 0.0, lead: 0.0,
            looped: false, has_audio: false, audio_on: false, volume: 1.0, fade_in: 0.0, fade_out: 0.0,
            transition_in: None, transition_out: None, effect: REffect::default(), fit: "cover".into(),
            speed: 1.0, zoom: 1.0, pan_x: 0.5, pan_y: 0.5, darkness: 0.0,
            pip: false, box_x: 0.5, box_y: 0.5, box_w: 0.4, box_ar: 0.0, vol_pts: vec![], src_dur: 0.0,
            keys: vec![], anim_in: None, anim_out: None, anim_loop: None, alpha: false,
            crop: None, rot: 0, flip_h: false, flip_v: false, key: None, mask_png: String::new(), blend: String::new(),
            reverse: false, freeze: false, curve: vec![], denoise: 0.0, echo: None, cut: 0.0, full_len: 0.0,
        }
    }
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RSlide {
    pub dir: String, // up | down | left | right (direction it comes FROM)
    pub distance: f64,
    pub duration: f64,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct ROverlay {
    pub path: String,
    pub start: f64,
    pub end: f64,
    pub x: f64,
    pub y: f64,
    pub fade_in: f64,
    pub fade_out: f64,
    pub slide: Option<RSlide>,
    /// `path` is an ffconcat list of PNG frames with durations (animated text)
    pub concat: bool,
}
impl Default for ROverlay {
    fn default() -> Self {
        ROverlay { path: String::new(), start: 0.0, end: 0.0, x: 0.0, y: 0.0, fade_in: 0.0, fade_out: 0.0, slide: None, concat: false }
    }
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct RenderRequest {
    pub id: String,
    pub name: String,
    pub output: String,
    pub width: u32,
    pub height: u32,
    pub fps: u32,
    pub start: f64,
    pub end: f64,
    pub encoder: String, // libx264 | auto | h264_nvenc | h264_qsv | h264_amf
    pub crf: u32,
    pub audio_bitrate_k: u32,
    pub still: bool,
    pub global_fade: f64,
    pub clips: Vec<RClip>,
    pub overlays: Vec<ROverlay>,
    pub visualizer: Option<RVis>,
    pub fx: Vec<RFx>,
    pub beat_period: f64, // seconds between beats (0 = none)
    pub beat_phase: f64,  // time of one beat
    #[serde(default)]
    pub loudnorm: bool, // YouTube loudness: -14 LUFS, peaks below -1.5 dB
    #[serde(default)]
    pub bitrate_k: u32, // video bitrate in kbit/s (0 = use crf quality)
    #[serde(default)]
    pub background_png: String, // picture behind the clips (colour, gradient or pattern drawn by the editor)
    #[serde(default)]
    pub metadata: Vec<(String, String)>, // title, artist, date… written into the file
}

/// An effect over all the video for a stretch of time (src/app/core/effects.ts).
#[derive(Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct RFx {
    pub kind: String,
    pub start: f64,
    pub end: f64,
    pub strength: f64,
    pub effect: Option<REffect>, // adjustment layer
    pub frames: String,          // particles / light leaks: ffconcat of a 4-second loop
}

/// Bars or a wave that move with the music.
#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct RVis {
    pub style: String, // bars | wave
    pub color: String, // #rrggbb
    pub x: f64,        // centre, % of the width
    pub y: f64,        // centre, % of the height
    pub w: f64,        // % of the width
    pub h: f64,        // % of the height
    pub opacity: f64,
    pub bars: u32,
}
impl Default for RVis {
    fn default() -> Self {
        RVis { style: "bars".into(), color: "#ffd54a".into(), x: 50.0, y: 88.0, w: 80.0, h: 14.0, opacity: 0.85, bars: 48 }
    }
}
impl Default for RenderRequest {
    fn default() -> Self {
        RenderRequest {
            id: String::new(), name: String::new(), output: String::new(), width: 1920, height: 1080, fps: 30, start: 0.0, end: 0.0,
            encoder: "libx264".into(), crf: 20, audio_bitrate_k: 192, still: false, global_fade: 0.0, clips: vec![], overlays: vec![], visualizer: None, fx: vec![], beat_period: 0.0, beat_phase: 0.0, loudnorm: false, bitrate_k: 0, background_png: String::new(), metadata: vec![],
        }
    }
}

pub struct Plan {
    pub pre: Vec<String>,
    pub graph: String,
    pub post: Vec<String>,
    pub duration: f64,
}

fn n(x: f64) -> String {
    let s = format!("{:.3}", x);
    let s = s.trim_end_matches('0').trim_end_matches('.').to_string();
    if s.is_empty() || s == "-" { "0".into() } else { s }
}

/// Cut a timeline clip down to the render range [rs, re); times become relative to rs.
pub fn clip_to_range(c: &RClip, rs: f64, re: f64) -> Option<RClip> {
    let (cs, ce) = (c.start, c.start + c.length);
    let (s, e) = (cs.max(rs), ce.min(re));
    if e - s < 0.02 || c.length <= 0.0 {
        return None;
    }
    let mut o = c.clone();
    let cut_head = s - cs;
    let src_cut = cut_head * speed_of(c);
    o.start = s - rs;
    o.length = e - s;
    if special(c) {
        // the whole clip is made, then the part outside the range is cut off its picture and sound
        if o.full_len <= 0.0 { o.full_len = c.length; }
        o.cut = c.cut + cut_head;
    } else if c.looped && c.region > 0.0 {
        o.lead = (c.lead + src_cut) % c.region;
    } else {
        o.in_point = c.in_point + src_cut;
    }
    if !o.vol_pts.is_empty() && cut_head > 1e-6 {
        // keep the volume at the cut, then shift the points to the new start
        let v0 = envelope_at(&c.vol_pts, cut_head);
        let mut pts: Vec<VolPt> = c.vol_pts.iter().filter(|p| p.t > cut_head).map(|p| VolPt { t: p.t - cut_head, v: p.v }).collect();
        pts.insert(0, VolPt { t: 0.0, v: v0 });
        o.vol_pts = pts;
    }
    if cut_head > 1e-6 {
        o.transition_in = None;
        o.fade_in = 0.0;
    }
    if ce - e > 1e-6 {
        o.transition_out = None;
        o.fade_out = 0.0;
    }
    Some(o)
}

fn speed_of(c: &RClip) -> f64 {
    if c.kind == "image" || !(c.speed > 0.0) { 1.0 } else { c.speed.clamp(0.25, 4.0) }
}

/// Scales a clip into the w x h frame: fill (cover), whole picture with bars (contain) or whole
/// picture over a blurred copy (blur); then zoom (z >= 1) and position (px, py in 0..1).
/// `tag` keeps the labels of the blur branch unique.
fn norm_chain(w: u32, h: u32, fps: u32, c: &RClip, tag: &str) -> String {
    let z = if c.zoom > 0.0 { c.zoom.clamp(1.0, 3.0) } else { 1.0 };
    let (px, py) = (c.pan_x.clamp(0.0, 1.0), c.pan_y.clamp(0.0, 1.0));
    let (zw, zh) = (((w as f64) * z / 2.0).round() as u32 * 2, ((h as f64) * z / 2.0).round() as u32 * 2);
    let fit_in = format!(
        "scale={zw}:{zh}:force_original_aspect_ratio=decrease,crop='min(iw,{w})':'min(ih,{h})':'(iw-ow)*{px}':'(ih-oh)*{py}'",
        px = n(px), py = n(py)
    );
    let (pre, bars) = if c.alpha { ("format=rgba,", "black@0") } else { ("", "black") };
    match c.fit.as_str() {
        "contain" => format!("fps={fps},{pre}{fit_in},pad={w}:{h}:'(ow-iw)*{px}':'(oh-ih)*{py}':color={bars},setsar=1", px = n(px), py = n(py)),
        "blur" => format!(
            "fps={fps},split[{tag}a][{tag}b];[{tag}a]scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h},gblur=sigma=30,eq=brightness=-0.08,setsar=1[{tag}bg];\
             [{tag}b]{fit_in},setsar=1[{tag}fg];[{tag}bg][{tag}fg]overlay=x='(W-w)*{px}':y='(H-h)*{py}',setsar=1",
            px = n(px), py = n(py)
        ),
        _ => format!(
            "fps={fps},{pre}scale={zw}:{zh}:force_original_aspect_ratio=increase,crop={w}:{h}:'(iw-ow)*{px}':'(ih-oh)*{py}',setsar=1",
            px = n(px), py = n(py)
        ),
    }
}

/// Volume multiplier at `t` seconds from the clip start (straight lines between points).
pub fn envelope_at(pts: &[VolPt], t: f64) -> f64 {
    if pts.is_empty() { return 1.0; }
    let mut p = pts.to_vec();
    p.sort_by(|a, b| a.t.partial_cmp(&b.t).unwrap());
    if t <= p[0].t { return p[0].v; }
    for i in 1..p.len() {
        if t <= p[i].t {
            let (a, b) = (&p[i - 1], &p[i]);
            return a.v + (b.v - a.v) * (t - a.t) / (b.t - a.t).max(1e-6);
        }
    }
    p[p.len() - 1].v
}

/// FFmpeg expression in `t` for the same straight lines.
fn envelope_expr(pts: &[VolPt]) -> String {
    let mut p = pts.to_vec();
    p.sort_by(|a, b| a.t.partial_cmp(&b.t).unwrap());
    let v = |x: f64| n(x.clamp(0.0, 4.0));
    let mut e = v(p[p.len() - 1].v);
    for i in (1..p.len()).rev() {
        let (a, b) = (&p[i - 1], &p[i]);
        let d = (b.t - a.t).max(1e-6);
        e = format!("if(lt(t,{}),{}+({}-{})*(t-{})/{},{})", n(b.t), v(a.v), v(b.v), v(a.v), n(a.t), n(d), e);
    }
    format!("if(lt(t,{}),{},{})", n(p[0].t), v(p[0].v), e)
}

/// atempo only accepts 0.5..2 in older FFmpeg builds, so larger changes are chained.
fn atempo_chain(speed: f64) -> String {
    let mut s = String::new();
    let mut r = speed;
    while r > 2.0 + 1e-9 { s += ",atempo=2"; r /= 2.0; }
    while r < 0.5 - 1e-9 { s += ",atempo=0.5"; r /= 0.5; }
    if (r - 1.0).abs() > 1e-4 { s += &format!(",atempo={}", n(r)); }
    s
}

fn effect_chain(e: &REffect) -> String {
    let mut s = String::new();
    if e.off {
        return s;
    }
    if e.brightness.abs() > 1e-3 || (e.contrast - 1.0).abs() > 1e-3 || (e.saturation - 1.0).abs() > 1e-3 {
        s += &format!(",eq=brightness={}:contrast={}:saturation={}", n(e.brightness.clamp(-1.0, 1.0)), n(e.contrast.clamp(0.0, 3.0)), n(e.saturation.clamp(0.0, 3.0)));
    }
    if e.blur > 0.05 {
        s += &format!(",gblur=sigma={}", n(e.blur.clamp(0.0, 50.0)));
    }
    if e.grayscale {
        s += ",hue=s=0";
    }
    if e.sepia {
        s += ",colorchannelmixer=.393:.769:.189:0:.349:.686:.168:0:.272:.534:.131:0";
    }
    if e.hue.abs() > 0.5 {
        s += &format!(",hue=h={}", n(e.hue.clamp(-180.0, 180.0)));
    }
    if e.vignette {
        s += ",vignette=PI/4";
    }
    s
}

/// x/y overlay expressions for a slide that starts at `start`.
fn slide_xy(dir: &str, dist: f64, start: f64, dur: f64) -> (String, String) {
    let q = format!("pow(1-clip((t-{})/{},0,1),3)", n(start), n(dur.max(0.05)));
    match dir {
        "up" => ("0".into(), format!("{}*{}", n(dist), q)),
        "down" => ("0".into(), format!("-{}*{}", n(dist), q)),
        "left" => (format!("{}*{}", n(dist), q), "0".into()),
        "right" => (format!("-{}*{}", n(dist), q), "0".into()),
        _ => ("0".into(), "0".into()),
    }
}

fn add_input(pre: &mut Vec<String>, count: &mut usize, opts: &[String], path: &str) -> usize {
    pre.extend(opts.iter().cloned());
    pre.push("-i".into());
    pre.push(path.to_string());
    *count += 1;
    *count - 1
}

pub fn encoder_args(enc: &str, crf: u32, still: bool) -> Vec<String> { encoder_args_b(enc, crf, still, 0) }

/// With a bitrate (kbit/s) the file size is predictable (WhatsApp, upload limits); otherwise quality decides.
pub fn encoder_args_b(enc: &str, crf: u32, still: bool, kbps: u32) -> Vec<String> {
    let s = |v: &[&str]| v.iter().map(|x| x.to_string()).collect::<Vec<_>>();
    if still {
        return s(&["-c:v", "png"]);
    }
    if kbps > 0 {
        let (b, mx, buf) = (format!("{kbps}k"), format!("{}k", kbps * 3 / 2), format!("{}k", kbps * 2));
        let mut v = match enc {
            "h264_nvenc" => s(&["-c:v", "h264_nvenc", "-preset", "p5", "-rc", "vbr", "-pix_fmt", "yuv420p"]),
            "h264_qsv" => s(&["-c:v", "h264_qsv", "-pix_fmt", "nv12"]),
            "h264_amf" => s(&["-c:v", "h264_amf", "-quality", "quality", "-rc", "vbr_peak", "-pix_fmt", "yuv420p"]),
            _ => s(&["-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p"]),
        };
        v.extend(["-b:v".into(), b, "-maxrate".into(), mx, "-bufsize".into(), buf]);
        return v;
    }
    let q = crf.to_string();
    match enc {
        "h264_nvenc" => { let mut v = s(&["-c:v", "h264_nvenc", "-preset", "p5", "-rc", "vbr", "-b:v", "0", "-pix_fmt", "yuv420p", "-cq"]); v.push(q); v }
        "h264_qsv" => { let mut v = s(&["-c:v", "h264_qsv", "-pix_fmt", "nv12", "-global_quality"]); v.push(q); v }
        "h264_amf" => { let mut v = s(&["-c:v", "h264_amf", "-quality", "quality", "-rc", "cqp", "-pix_fmt", "yuv420p", "-qp_i"]); v.push(q.clone()); v.push("-qp_p".into()); v.push(q); v }
        _ => { let mut v = s(&["-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-crf"]); v.push(q); v }
    }
}

/// How a transition looks when there is no clip before it to mix with (same rule as engine.ts loneKind).
fn lone_kind(k: &str) -> &'static str {
    match k {
        "black" | "fade" | "iris" | "box" => "black",
        "white" | "flash" | "glow" | "leak-warm" | "leak-cool" => "white",
        _ => {
            let dir = k.rsplit('-').next().unwrap_or("");
            if (k.starts_with("push-") || k.starts_with("slide-") || k.starts_with("whip-")) && ["left", "right", "up", "down"].contains(&dir) {
                match dir { "left" => "left", "right" => "right", "up" => "up", _ => "down" }
            } else {
                "alpha"
            }
        }
    }
}

fn is_mask(k: &str) -> bool {
    matches!(k, "heart" | "diamond" | "star" | "spot-zoom" | "spot-reveal")
}

fn is_spot(k: &str) -> bool {
    matches!(k, "spot-zoom" | "spot-reveal" | "match-cut")
}

/// Into a spot / shape reveal / match cut. Same numbers as spotState in src/app/core/spot.ts.
fn spot_chain(kind: &str, sp: &RSpot, d: f64, a: &str, b: &str, out: &str, w: u32, h: u32, fps: u32, frames: Option<usize>) -> Vec<String> {
    let dd = n(d);
    let pi = format!("clip(it/{dd},0,1)");
    let pt = format!("clip(t/{dd},0,1)");
    let ease = |p: &str| if sp.speed == "end" { format!("pow({p},3)") } else { format!("({p}*{p}*(3-2*{p}))") };
    let (ei, et) = (ease(&pi), ease(&pt));
    let zm = sp.zoom.max(1.5);
    let za = if kind == "spot-reveal" { format!("1+0.15*{ei}") } else { format!("1+{}*{ei}", n(zm - 1.0)) };
    let px = format!("({}+{}*{pi})", n(sp.x), n(sp.x2.unwrap_or(sp.x) - sp.x));
    let py = format!("({}+{}*{pi})", n(sp.y), n(sp.y2.unwrap_or(sp.y) - sp.y));
    let zp = |z: &str, x: &str, y: &str| format!(
        "zoompan=z='{z}':x='clip({x}*iw-iw/zoom/2,0,iw-iw/zoom)':y='clip({y}*ih-ih/zoom/2,0,ih-ih/zoom)':d=1:s={w}x{h}:fps={fps},setsar=1"
    );
    let tag = out;
    let blur = if sp.blur { format!(",gblur=sigma={}:enable='between(t,{},{})'", n((w as f64 * 0.004).max(0.5)), n(d * 0.3), n(d * 0.7)) } else { String::new() };
    let spin_a = if sp.speed == "spin" { format!(",rotate=a='PI*0.5*{et}':c=black") } else { String::new() };
    let mut v = vec![format!("[{a}]{}{spin_a}{blur}[{tag}a]", zp(&za, &px, &py))];
    if kind == "match-cut" {
        let zb = format!("1+{}*(1-{ei})", n(zm - 1.0));
        let spin_b = if sp.speed == "spin" { format!(",rotate=a='-PI*0.5*(1-{et})':c=black") } else { String::new() };
        v.push(format!(
            "[{b}]{}{spin_b}{blur},format=yuva420p,fade=t=in:st={}:d={}:alpha=1[{tag}b]",
            zp(&zb, &n(sp.bx), &n(sp.by)), n(d * 0.4), n(d * 0.2)
        ));
    } else if let Some(fi) = frames {
        v.push(format!("[{fi}:v]scale={w}:{h},format=gray,setpts=PTS-STARTPTS,fps={fps},trim=duration={dd}[{tag}k]"));
        v.push(format!("[{b}]fps={fps},setsar=1{blur}[{tag}b0]"));
        v.push(format!("[{tag}b0][{tag}k]alphamerge[{tag}b]"));
    } else {
        v.push(format!("[{b}]format=yuva420p,fade=t=in:st={}:d={}:alpha=1[{tag}b]", n(d * 0.4), n(d * 0.2)));
    }
    if sp.flash {
        v.push(format!("[{tag}a][{tag}b]overlay=eof_action=pass[{tag}m]"));
        v.push(format!(
            "color=c=white:s={w}x{h}:r={fps}:d={dd},format=yuva420p,colorchannelmixer=aa=0.9,fade=t=in:st={}:d={}:alpha=1,fade=t=out:st={}:d={}:alpha=1[{tag}w]",
            n(d * 0.38), n(d * 0.12), n(d * 0.5), n(d * 0.12)
        ));
        v.push(format!("[{tag}m][{tag}w]overlay=eof_action=pass,format=yuv420p[{out}]"));
    } else {
        v.push(format!("[{tag}a][{tag}b]overlay=eof_action=pass,format=yuv420p[{out}]"));
    }
    v
}

/// FFmpeg's own cross-fade for a transition id, when it has one.
fn xfade_name(k: &str) -> Option<&'static str> {
    Some(match k {
        "cross" | "dissolve" => "fade",
        "film" | "luma" => "fadeslow",
        "black" | "fade" => "fadeblack",
        "white" => "fadewhite",
        "grey" => "fadegrays",
        "quick" => "fadefast",
        "dither" => "dissolve",
        "push-left" => "slideleft",
        "push-right" => "slideright",
        "push-up" => "slideup",
        "push-down" => "slidedown",
        "slide-left" => "coverleft",
        "slide-right" => "coverright",
        "slide-up" => "coverup",
        "slide-down" => "coverdown",
        "reveal-left" => "revealleft",
        "reveal-right" => "revealright",
        "wipe-left" => "wipeleft",
        "wipe-right" => "wiperight",
        "wipe-up" => "wipeup",
        "wipe-down" => "wipedown",
        "soft-left" => "smoothleft",
        "soft-right" => "smoothright",
        "diag-tl" => "diagbr",
        "diag-br" => "diagtl",
        "clock" => "radial",
        "circle-open" => "circleopen",
        "circle-close" => "circleclose",
        "iris" => "circlecrop",
        "box" => "rectcrop",
        "doors-open" => "vertopen",
        "doors-close" => "vertclose",
        "zoom-in" => "zoomin",
        "pixelate" => "pixelize",
        "slices" => "hrslice",
        "wind" => "hrwind",
        "squeeze" => "squeezev",
        "flip" => "squeezeh",
        _ => return None,
    })
}

/// Fades and slides at the edges of a clip that is not mixed with a neighbour. Returns the filter
/// chain (starting with the pixel format) and the overlay x/y offsets.
fn edge_fx(tin: Option<&RTransition>, tout: Option<&RTransition>, len: f64, start: f64, w: u32, h: u32, keep_alpha: bool) -> (String, (String, String)) {
    let alpha = keep_alpha || tin.map_or(false, |t| lone_kind(&t.kind) == "alpha") || tout.map_or(false, |t| t.kind == "dissolve");
    let mut s = if alpha { ",format=yuva420p".to_string() } else { ",format=yuv420p".to_string() };
    let mut xy = ("0".to_string(), "0".to_string());
    if let Some(t) = tin {
        let d = t.duration.min(len);
        match lone_kind(&t.kind) {
            "black" => s += &format!(",fade=t=in:st=0:d={}:color=black", n(d)),
            "white" => s += &format!(",fade=t=in:st=0:d={}:color=white", n(d)),
            "alpha" => s += &format!(",fade=t=in:st=0:d={}:alpha=1", n(d)),
            dir => {
                let dist = if dir == "left" || dir == "right" { w as f64 } else { h as f64 };
                xy = slide_xy(dir, dist, start, d);
            }
        }
    }
    if let Some(t) = tout {
        let d = t.duration.min(len);
        s += &match t.kind.as_str() {
            "dissolve" => format!(",fade=t=out:st={}:d={}:alpha=1", n(len - d), n(d)),
            "flash" => format!(",fade=t=out:st={}:d={}:color=white", n(len - d), n(d)),
            _ => format!(",fade=t=out:st={}:d={}:color=black", n(len - d), n(d)),
        };
    }
    (s, xy)
}

/// Overlay position: picture-in-picture boxes are centred on (box_x, box_y).
/// Size of a picture-in-picture box that has its own shape (even numbers).
fn pip_box(c: &RClip, w: u32) -> (u32, u32) {
    let bw = (((w as f64) * c.box_w.clamp(0.05, 1.5)) / 2.0).round().max(4.0);
    let bh = (bw * 2.0 / c.box_ar.clamp(0.1, 10.0) / 2.0).round().max(2.0);
    (bw as u32 * 2, bh as u32 * 2)
}

fn place(c: &RClip, xy: (String, String), w: u32, h: u32) -> (String, String) {
    if !c.pip {
        return xy;
    }
    let cx = format!("{}-overlay_w/2", n(w as f64 * c.box_x));
    let cy = format!("{}-overlay_h/2", n(h as f64 * c.box_y));
    (if xy.0 == "0" { cx } else { format!("{cx}+{}", xy.0) }, if xy.1 == "0" { cy } else { format!("{cy}+{}", xy.1) })
}

/// Mixes the tail of one clip ([a], `d` seconds) with the head of the next ([b], `d` seconds) into [out].
/// Both keep playing. Uses FFmpeg's cross-fades where they exist, otherwise short chains of fast filters
/// (per-pixel expressions are far too slow at 1080p). `frames` is an input of editor-drawn frames.
fn mix_chain(kind: &str, d: f64, a: &str, b: &str, out: &str, w: u32, h: u32, fps: u32, frames: Option<usize>) -> Vec<String> {
    let dd = n(d);
    let at = |q: f64| n(d * q);
    let p = format!("clip(t/{dd},0,1)");
    let pi = format!("clip(it/{dd},0,1)"); // zoompan uses `it` for time
    let sm = |v: &str| format!("({v}*{v}*(3-2*{v}))");
    let crossb = |st: f64, len: f64| format!("format=yuva420p,fade=t=in:st={}:d={}:alpha=1", at(st), at(len));
    let zp = |z: String| format!("zoompan=z='{z}':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=1:s={w}x{h}:fps={fps},setsar=1");
    let tag = out;
    let mut v: Vec<String> = vec![];
    match kind {
        "zoom-thru" => {
            v.push(format!("[{a}]{}[{tag}a]", zp(format!("1+2*pow({pi},2)"))));
            v.push(format!("[{b}]{},{}[{tag}b]", zp(format!("1+2*pow(1-{pi},2)")), crossb(0.4, 0.2)));
            v.push(format!("[{tag}a][{tag}b]overlay=eof_action=pass,format=yuv420p[{out}]"));
        }
        "spin" => {
            let e = sm(&pi);
            let et = sm(&p);
            v.push(format!("[{a}]{},rotate=a='PI*{et}':c=black[{tag}a]", zp(format!("1+0.6*{e}"))));
            v.push(format!("[{b}]{},rotate=a='-PI*(1-{et})':c=black,{}[{tag}b]", zp(format!("1.6-0.6*{e}")), crossb(0.4, 0.2)));
            v.push(format!("[{tag}a][{tag}b]overlay=eof_action=pass,format=yuv420p[{out}]"));
        }
        k if k.starts_with("whip-") => {
            let (dx, dy): (f64, f64) = match k { "whip-left" => (1.0, 0.0), "whip-right" => (-1.0, 0.0), "whip-up" => (0.0, 1.0), _ => (0.0, -1.0) };
            let e = format!("(pow({p},3)*({p}*({p}*6-15)+10))");
            let r = ((if dx != 0.0 { w } else { h }) as f64 * 0.05).round().clamp(2.0, 1000.0) as u32;
            let bl = if dx != 0.0 { format!("avgblur=sizeX={r}:sizeY=1") } else { format!("avgblur=sizeX=1:sizeY={r}") };
            let en = format!("enable='between(t,{},{})'", at(0.2), at(0.8));
            v.push(format!("[{a}]{bl}:{en}[{tag}a]"));
            v.push(format!("[{b}]{bl}:{en}[{tag}b]"));
            v.push(format!("color=c=black:s={w}x{h}:r={fps}:d={dd},format=yuv420p[{tag}k]"));
            let (ax, ay) = (format!("{}*{e}", n(-dx * w as f64)), format!("{}*{e}", n(-dy * h as f64)));
            let (bx, by) = (format!("{}*(1-{e})", n(dx * w as f64)), format!("{}*(1-{e})", n(dy * h as f64)));
            v.push(format!("[{tag}k][{tag}a]overlay=x='{ax}':y='{ay}':eof_action=pass[{tag}m]"));
            v.push(format!("[{tag}m][{tag}b]overlay=x='{bx}':y='{by}':eof_action=pass,format=yuv420p[{out}]"));
        }
        "blur" => {
            let sg = n((w as f64 * 0.03).max(2.0));
            v.push(format!("[{a}]split[{tag}a1][{tag}a2]"));
            v.push(format!("[{tag}a2]gblur=sigma={sg},format=yuva420p,fade=t=in:st=0:d={}:alpha=1[{tag}a3]", at(0.5)));
            v.push(format!("[{tag}a1][{tag}a3]overlay=eof_action=pass[{tag}a]"));
            v.push(format!("[{b}]split[{tag}b1][{tag}b2]"));
            v.push(format!("[{tag}b2]gblur=sigma={sg},format=yuva420p,fade=t=out:st={}:d={}:alpha=1[{tag}b3]", at(0.5), at(0.5)));
            v.push(format!("[{tag}b1][{tag}b3]overlay=eof_action=pass,{}[{tag}b]", crossb(0.4, 0.2)));
            v.push(format!("[{tag}a][{tag}b]overlay=eof_action=pass,format=yuv420p[{out}]"));
        }
        "shake" | "glitch" => {
            let (sw, sh) = (((w as f64 * 1.12) / 2.0).round() as u32 * 2, ((h as f64 * 1.12) / 2.0).round() as u32 * 2);
            let k = format!("sin(PI*{p})");
            let (x, y) = if kind == "shake" {
                (format!("(iw-ow)/2+iw*0.035*sin(t/{dd}*150)*{k}"), format!("(ih-oh)/2+ih*0.035*cos(t/{dd}*122)*{k}"))
            } else {
                (format!("(iw-ow)/2+iw*0.05*sin(floor(t/{dd}*24)*12.9898)*{k}"), "(ih-oh)/2".to_string())
            };
            let rgb = if kind == "glitch" {
                let px = ((w as f64) * 0.012).round().max(1.0);
                format!(",rgbashift=rh=-{px}:bh={px}:enable='between(t,{},{})'", at(0.3), at(0.7))
            } else {
                String::new()
            };
            for (s, l) in [(a, "a"), (b, "b")] {
                v.push(format!("[{s}]scale={sw}:{sh},crop={w}:{h}:x='{x}':y='{y}'{rgb},format=yuv420p,setsar=1[{tag}{l}]"));
            }
            v.push(format!("[{tag}a][{tag}b]overlay=enable='gte(t,{})':eof_action=pass,format=yuv420p[{out}]", at(0.5)));
        }
        "flash" | "glow" => {
            let (st, len, col, peak) = if kind == "flash" { (0.45, 0.1, "white", 1.0) } else { (0.3, 0.4, "0xfff3d6", 0.55) };
            v.push(format!("[{b}]{}[{tag}b]", crossb(st, len)));
            v.push(format!("[{a}][{tag}b]overlay=eof_action=pass[{tag}m]"));
            let (i0, il, o0, ol) = if kind == "flash" { (0.15, 0.35, 0.5, 0.35) } else { (0.0, 0.5, 0.5, 0.5) };
            v.push(format!(
                "color=c={col}:s={w}x{h}:r={fps}:d={dd},format=rgba,colorchannelmixer=aa={},fade=t=in:st={}:d={}:alpha=1,fade=t=out:st={}:d={}:alpha=1[{tag}w]",
                n(peak), at(i0), at(il), at(o0), at(ol)
            ));
            v.push(format!("[{tag}m][{tag}w]overlay=eof_action=pass,format=yuv420p[{out}]"));
        }
        "leak-warm" | "leak-cool" => {
            v.push(format!("[{b}]{}[{tag}b]", crossb(0.3, 0.4)));
            if let Some(fi) = frames {
                v.push(format!("[{a}][{tag}b]overlay=eof_action=pass[{tag}m]"));
                v.push(format!("[{fi}:v]scale={w}:{h},format=rgba,setpts=PTS-STARTPTS,fps={fps},trim=duration={dd}[{tag}l]"));
                v.push(format!("[{tag}m][{tag}l]overlay=eof_action=repeat,format=yuv420p[{out}]"));
            } else {
                v.push(format!("[{a}][{tag}b]overlay=eof_action=pass,format=yuv420p[{out}]"));
            }
        }
        k if is_mask(k) && frames.is_some() => {
            let fi = frames.unwrap();
            v.push(format!("[{fi}:v]scale={w}:{h},format=gray,setpts=PTS-STARTPTS,fps={fps},trim=duration={dd}[{tag}k]"));
            v.push(format!("[{b}][{tag}k]alphamerge[{tag}b]"));
            v.push(format!("[{a}][{tag}b]overlay=eof_action=pass,format=yuv420p[{out}]"));
        }
        k => {
            let name = xfade_name(k).unwrap_or(if is_mask(k) { "circleopen" } else { "fade" });
            v.push(format!("[{a}][{b}]xfade=transition={name}:duration={dd}:offset=0,format=yuv420p[{out}]"));
        }
    }
    v
}

/* ------------------------------------------------------------------ motion
   Keyframes and picture animations. Same formulas as src/app/core/motion.ts (keep in step). */

fn has_motion(c: &RClip) -> bool {
    !c.keys.is_empty() || c.anim_in.as_ref().map_or(false, |a| a.dur > 0.01) || c.anim_out.as_ref().map_or(false, |a| a.dur > 0.01) || c.anim_loop.is_some()
}

fn sorted_keys(c: &RClip) -> Vec<RKey> {
    let mut k = c.keys.clone();
    k.sort_by(|a, b| a.t.partial_cmp(&b.t).unwrap());
    k
}

/// Expression of one keyframe value in `tv` (smooth between keys).
fn key_expr(keys: &[RKey], f: fn(&RKey) -> f64, tv: &str) -> String {
    if keys.is_empty() {
        return String::new();
    }
    let n_ = keys.len();
    let mut e = n(f(&keys[n_ - 1]));
    for i in (1..n_).rev() {
        let (a, b) = (&keys[i - 1], &keys[i]);
        let (va, vb) = (f(a), f(b));
        if (va - vb).abs() < 1e-9 {
            e = format!("if(lt({tv},{}),{},{e})", n(b.t), n(va));
            continue;
        }
        let u = format!("clip(({tv}-{})/{},0,1)", n(a.t), n((b.t - a.t).max(1e-6)));
        e = format!("if(lt({tv},{}),{}+({})*{u}*{u}*(3-2*{u}),{e})", n(b.t), n(va), n(vb - va));
    }
    format!("if(lt({tv},{}),{},{e})", n(keys[0].t), n(f(&keys[0])))
}

/// (size, move x [part of width], move y [part of height], turn [radians]) as expressions in `tv`.
fn motion_exprs(c: &RClip, tv: &str, len: f64) -> (String, String, String, String) {
    let k = sorted_keys(c);
    let mut s: Vec<String> = vec![];
    let mut x: Vec<String> = vec![];
    let mut y: Vec<String> = vec![];
    let mut r: Vec<String> = vec![];
    if !k.is_empty() {
        s.push(key_expr(&k, |k| k.s, tv));
        x.push(format!("({})/100", key_expr(&k, |k| k.x, tv)));
        y.push(format!("({})/100", key_expr(&k, |k| k.y, tv)));
        r.push(format!("({})*PI/180", key_expr(&k, |k| k.r, tv)));
    }
    if let Some(a) = c.anim_in.as_ref().filter(|a| a.dur > 0.01) {
        let p = format!("clip({tv}/{},0,1)", n(a.dur));
        let e = format!("(1-pow(1-{p},3))");
        match a.kind.as_str() {
            "zoom-in" => s.push(format!("(0.3+0.7*{e})")),
            "zoom-out" => s.push(format!("(1.6-0.6*{e})")),
            "slide-left" => x.push(format!("(1-{e})")),
            "slide-right" => x.push(format!("(-(1-{e}))")),
            "slide-up" => y.push(format!("(1-{e})")),
            "slide-down" => y.push(format!("(-(1-{e}))")),
            "rotate" => { r.push(format!("(-(1-{e})*PI/2)")); s.push(format!("(0.5+0.5*{e})")); }
            "bounce" => s.push(format!("(1+2.70158*pow({p}-1,3)+1.70158*pow({p}-1,2))")),
            _ => {}
        }
    }
    if let Some(a) = c.anim_out.as_ref().filter(|a| a.dur > 0.01) {
        let q = format!("clip(({tv}-{})/{},0,1)", n(len - a.dur), n(a.dur));
        let e = format!("pow({q},3)");
        match a.kind.as_str() {
            "zoom-in" => s.push(format!("(1+0.6*{e})")),
            "zoom-out" => s.push(format!("(1-0.7*{e})")),
            "slide-left" => x.push(format!("(-{e})")),
            "slide-right" => x.push(e.clone()),
            "slide-up" => y.push(format!("(-{e})")),
            "slide-down" => y.push(e.clone()),
            "rotate" => { r.push(format!("({e}*PI/2)")); s.push(format!("(1-0.5*{e})")); }
            "bounce" => s.push(format!("(1-(2.70158*pow({q},3)-1.70158*pow({q},2)))")),
            _ => {}
        }
    }
    if let Some(a) = &c.anim_loop {
        match a.kind.as_str() {
            "kenburns" => s.push(format!("(1+0.15*clip({tv}/{},0,1))", n(len.max(0.1)))),
            "pulse" => s.push(format!("(1+0.04*sin(2*PI*{tv}/1.2))")),
            "heartbeat" => s.push(format!("(1+0.06*pow(max(0,sin(2*PI*{tv}/0.9)),8))")),
            "float" => y.push(format!("(0.015*sin(2*PI*{tv}/3))")),
            "swing" => r.push(format!("(0.06*sin(2*PI*{tv}/2.4))")),
            "shake" => { x.push(format!("(0.006*sin({tv}*37))")); y.push(format!("(0.006*cos({tv}*29))")); }
            "spin" => r.push(format!("(2*PI*{tv}/6)")),
            _ => {}
        }
    }
    let j = |v: Vec<String>, op: &str, zero: &str| if v.is_empty() { zero.to_string() } else { format!("({})", v.join(op)) };
    (format!("max(0,{})", j(s, "*", "1")), j(x, "+", "0"), j(y, "+", "0"), j(r, "+", "0"))
}

/// Opacity at tau (numbers: the export sends it as timed commands).
fn alpha_at(c: &RClip, tau: f64, len: f64) -> f64 {
    let cl = |v: f64| v.clamp(0.0, 1.0);
    let k = sorted_keys(c);
    let mut a = if k.is_empty() {
        1.0
    } else if tau <= k[0].t {
        k[0].a
    } else {
        let mut v = k[k.len() - 1].a;
        for i in 1..k.len() {
            if tau <= k[i].t {
                let u = cl((tau - k[i - 1].t) / (k[i].t - k[i - 1].t).max(1e-6));
                v = k[i - 1].a + (k[i].a - k[i - 1].a) * u * u * (3.0 - 2.0 * u);
                break;
            }
        }
        v
    };
    if let Some(ai) = c.anim_in.as_ref().filter(|a| a.dur > 0.01) {
        let p = cl(tau / ai.dur);
        let e = 1.0 - (1.0 - p).powi(3);
        match ai.kind.as_str() {
            "fade" | "zoom-in" | "zoom-out" | "rotate" => a *= e,
            "bounce" => a *= cl(p * 4.0),
            _ => {}
        }
    }
    if let Some(ao) = c.anim_out.as_ref().filter(|a| a.dur > 0.01) {
        let q = cl((tau - (len - ao.dur)) / ao.dur);
        let e = q * q * q;
        match ao.kind.as_str() {
            "fade" | "zoom-in" | "zoom-out" | "rotate" => a *= 1.0 - e,
            "bounce" => a *= 1.0 - cl((q - 0.75) * 4.0),
            _ => {}
        }
    }
    cl(a)
}

/// Timed commands that set the picture's opacity while it changes (none when it stays fully shown).
fn alpha_cmds(c: &RClip, len: f64, until: f64, fps: u32, target: &str) -> String {
    let step = 1.0 / fps.max(1) as f64;
    let mut cmds: Vec<String> = vec![];
    let mut last = -1.0f64;
    let mut t = 0.0;
    while t < until + 1e-9 && cmds.len() < 20000 {
        let a = alpha_at(c, t, len);
        if (a - last).abs() > 0.004 || (a == 0.0 && last != 0.0) || (a == 1.0 && last != 1.0) {
            cmds.push(format!("{} {target} aa {}", n(t), n(a)));
            last = a;
        }
        t += step;
    }
    if cmds.len() == 1 && last >= 0.999 {
        return String::new();
    }
    cmds.join(";")
}

/// Filters that move a frame of size pw x ph about its centre (perspective keeps the frame size;
/// the picture must have a clear border so what is uncovered stays see-through).
/// `with_xy`: also move it by the motion offset (full-frame pictures); picture-in-picture boxes move by
/// the overlay position instead.
fn motion_filter(c: &RClip, w: u32, h: u32, fps: u32, len: f64, with_xy: bool) -> String {
    let tv = format!("(in/{fps})");
    let (s, x, y, r) = motion_exprs(c, &tv, len);
    let (ox, oy) = if with_xy { (format!("+{x}*{w}"), format!("+{y}*{h}")) } else { (String::new(), String::new()) };
    // corners of the frame, about its centre (W, H: the frame size inside the filter)
    let corner = |u: &str, v: &str| {
        (
            format!("W/2{ox}+{s}*(({u})*cos({r})-({v})*sin({r}))"),
            format!("H/2{oy}+{s}*(({u})*sin({r})+({v})*cos({r}))"),
        )
    };
    let c0 = corner("-W/2", "-H/2");
    let c1 = corner("W/2", "-H/2");
    let c2 = corner("-W/2", "H/2");
    let c3 = corner("W/2", "H/2");
    format!(
        "perspective=sense=destination:eval=frame:x0='{}':y0='{}':x1='{}':y1='{}':x2='{}':y2='{}':x3='{}':y3='{}'",
        c0.0, c0.1, c1.0, c1.1, c2.0, c2.1, c3.0, c3.1
    )
}

pub fn build_plan(req: &RenderRequest) -> Result<Plan, String> {
    let (w, h, fps) = (req.width & !1, req.height & !1, req.fps.clamp(1, 120));
    if w < 16 || h < 16 {
        return Err("The output size is too small.".into());
    }
    let rs = req.start.max(0.0);
    let re = if req.still { rs + 0.1 } else { req.end };
    if re - rs < 0.05 {
        return Err("Nothing to render: the selected range is empty.".into());
    }
    let dur = re - rs;

    let clips: Vec<RClip> = req.clips.iter().filter_map(|c| clip_to_range(c, rs, re)).collect();
    let mut pre: Vec<String> = vec![];
    let mut count = 0usize;
    let mut g: Vec<String> = vec![];

    // ---- video layers ----
    let mut vids: Vec<(usize, &RClip)> = clips.iter().enumerate().filter(|(_, c)| c.kind != "audio").collect();
    vids.sort_by(|a, b| (a.1.layer, a.1.start).partial_cmp(&(b.1.layer, b.1.start)).unwrap());
    let mut first_input: std::collections::HashMap<usize, usize> = Default::default();
    let nv = vids.len();

    // A transition mixes a clip with the clip that ends where it starts on the same layer. The earlier
    // clip keeps playing (its tail) while the later one comes in (its head): no frozen frame.
    let mut prev: Vec<Option<usize>> = vec![None; nv];
    let mut head = vec![0.0f64; nv];
    let mut tail = vec![0.0f64; nv];
    for k in 0..nv {
        let c = vids[k].1;
        let Some(t) = c.transition_in.as_ref().filter(|t| t.duration > 0.01) else { continue };
        if c.pip {
            continue;
        }
        let mut best: Option<usize> = None;
        for j in 0..nv {
            let o = vids[j].1;
            if j == k || o.pip || o.layer != c.layer || tail[j] > 0.0 {
                continue;
            }
            if (o.start + o.length - c.start).abs() < 0.06 && best.map_or(true, |b| o.start > vids[b].1.start) {
                best = Some(j);
            }
        }
        if let Some(j) = best {
            let d = t.duration.min(c.length).min(vids[j].1.length);
            if d > 0.01 {
                prev[k] = Some(j);
                head[k] = d;
                tail[j] = d;
            }
        }
    }

    if req.background_png.is_empty() {
        g.push(format!("color=c=black:s={w}x{h}:r={fps}:d={},format=yuv420p[base]", n(dur)));
    } else {
        let bi = add_input(&mut pre, &mut count, &["-loop".into(), "1".into(), "-framerate".into(), fps.to_string(), "-t".into(), n(dur + 0.5)], &req.background_png);
        g.push(format!("[{bi}:v]scale={w}:{h},setsar=1,fps={fps},format=yuv420p,trim=duration={},setpts=PTS-STARTPTS[base]", n(dur)));
    }
    let mut cur = "base".to_string();
    let mut overlay_inputs: Vec<(usize, &ROverlay)> = vec![];
    // Pieces of the picture are placed on whole frames: [start, end) on the frame grid, so pieces that
    // meet share no frame and leave none empty (a frame left to no piece showed black: "blink").
    let fpsf = fps as f64;
    let gs = |t: f64| (t * fpsf).round() / fpsf;
    let win = |a: f64, b: f64| format!("between(t,{},{})", n(gs(a) - 0.5 / fpsf), n(gs(b) - 0.5 / fpsf));
    let hold = format!(",tpad=stop_mode=clone:stop_duration={}", n(2.0 / fpsf));

    for k in 0..nv {
        let (ci, c) = vids[k];
        let (hd, ext) = (head[k], tail[k]);
        let paired = hd > 0.0 || ext > 0.0;
        let norm = if c.pip && c.box_ar > 0.05 {
            let (bw, bh) = pip_box(c, w);
            norm_chain(bw, bh, fps, c, &format!("n{k}"))
        } else if c.pip {
            let bw = (((w as f64) * c.box_w.clamp(0.05, 1.5)) / 2.0).round().max(4.0) as u32 * 2;
            format!("fps={fps},{}scale={bw}:-2,setsar=1", if c.alpha { "format=rgba," } else { "" })
        } else {
            norm_chain(w, h, fps, c, &format!("n{k}"))
        };
        // picture tools before the fit; a mask cuts the chain here (see below)
        let mut pfl = picture_filters(c);
        let masked = !c.mask_png.is_empty();
        if masked { pfl.push("format=rgba".into()); }
        let norm = if masked { pfl.join(",") } else { pfl.iter().cloned().chain(std::iter::once(norm)).collect::<Vec<_>>().join(",") };
        let sp = speed_of(c);
        let mut tempo = if (sp - 1.0).abs() > 1e-4 { format!(",setpts=(PTS-STARTPTS)/{}", n(sp)) } else { String::new() };
        let mut chain;
        if c.kind == "image" {
            let idx = add_input(&mut pre, &mut count, &["-loop".into(), "1".into(), "-framerate".into(), fps.to_string(), "-t".into(), n(c.length + ext + 0.2)], &c.path);
            first_input.insert(ci, idx);
            chain = format!("[{idx}:v]{norm}");
        } else if special(c) {
            // backwards, a still frame or a speed curve: the whole clip is made, then cut to the range
            let idx = add_input(&mut pre, &mut count, &[], &c.path);
            first_input.insert(ci, idx);
            let full = if c.full_len > 0.0 { c.full_len } else { c.length };
            let body = if c.freeze {
                format!("trim=start={}:duration={},setpts=PTS-STARTPTS,trim=end_frame=1", n(c.in_point), n(2.0 / fpsf))
            } else if c.reverse {
                format!("trim=start={}:duration={},setpts=PTS-STARTPTS,reverse{}", n(c.in_point), n(full * sp), if (sp - 1.0).abs() > 1e-4 { format!(",setpts=(PTS-STARTPTS)/{}", n(sp)) } else { String::new() })
            } else {
                let srcn: f64 = c.curve.iter().map(|v| v * full / c.curve.len() as f64).sum::<f64>() + ext * c.curve[c.curve.len() - 1];
                format!("trim=start={}:duration={},setpts=PTS-STARTPTS,{}", n(c.in_point), n(srcn), curve_setpts(&c.curve, full))
            };
            chain = format!("[{idx}:v]{body},tpad=stop_mode=clone:stop_duration={},trim=start={}:duration={},setpts=PTS-STARTPTS,{norm}",
                n(full + ext + 0.5), n(c.cut), n(c.length + ext));
        } else {
            // footage after the out point for the transition into the next clip
            let mut real = ext;
            if ext > 0.0 && !c.looped && c.src_dur > 0.0 {
                let avail = ((c.src_dur - (c.in_point + c.length * sp)) / sp).max(0.0);
                real = ext.min(avail);
                if ext - real > 1e-3 {
                    // not enough footage: slow the last part down instead of freezing it
                    let s_len = (c.length + real).min((2.5 * (ext - real)).max(1.0));
                    let f = (s_len + ext - real) / s_len;
                    let x0 = c.length + real - s_len;
                    tempo += &format!(",setpts='if(lt(T,{x}),PTS,({x}+(T-{x})*{f})/TB)'", x = n(x0), f = n(f));
                }
            }
            let region = if c.region > 0.0 { c.region } else { (c.length + real) * sp };
            let total = (c.length + real) * sp; // source seconds needed
            let single = !c.looped || (total <= region - c.lead + 1e-3);
            if single {
                let idx = add_input(&mut pre, &mut count, &[], &c.path);
                first_input.insert(ci, idx);
                let st = if c.looped { c.in_point + c.lead } else { c.in_point };
                chain = format!("[{idx}:v]trim=start={}:duration={},setpts=PTS-STARTPTS{tempo},{norm}", n(st), n(total));
            } else {
                let mut remaining = total;
                let mut first = true;
                let mut labels = vec![];
                while remaining > 1e-3 && labels.len() < 600 {
                    let (s, d) = if first { (c.in_point + c.lead, (region - c.lead).min(remaining)) } else { (c.in_point, region.min(remaining)) };
                    let idx = add_input(&mut pre, &mut count, &[], &c.path);
                    if first {
                        first_input.insert(ci, idx);
                    }
                    first = false;
                    let lbl = format!("p{k}_{}", labels.len());
                    g.push(format!("[{idx}:v]trim=start={}:duration={},setpts=PTS-STARTPTS,setsar=1[{lbl}]", n(s), n(d)));
                    labels.push(lbl);
                    remaining -= d;
                }
                let joined: String = labels.iter().map(|l| format!("[{l}]")).collect();
                chain = format!("{joined}concat=n={}:v=1:a=0{tempo},{norm}", labels.len());
            }
        }
        if masked {
            // the editor's mask picture (white = shown) is stretched over the picture and becomes its see-through
            let mi = add_input(&mut pre, &mut count, &["-loop".into(), "1".into(), "-framerate".into(), fps.to_string(), "-t".into(), n(c.length + ext + 0.5)], &c.mask_png);
            g.push(format!("{chain}[pk{k}]"));
            g.push(format!("[{mi}:v]format=gray[mk0{k}];[mk0{k}][pk{k}]scale2ref[mk{k}][pq{k}];[pq{k}][mk{k}]alphamerge[pm{k}]"));
            let nm = if c.pip && c.box_ar > 0.05 {
                let (bw, bh) = pip_box(c, w);
                norm_chain(bw, bh, fps, &RClip { alpha: true, ..c.clone() }, &format!("n{k}"))
            } else if c.pip {
                let bw = (((w as f64) * c.box_w.clamp(0.05, 1.5)) / 2.0).round().max(4.0) as u32 * 2;
                format!("fps={fps},scale={bw}:-2,setsar=1")
            } else {
                norm_chain(w, h, fps, &RClip { alpha: true, ..c.clone() }, &format!("n{k}"))
            };
            chain = format!("[pm{k}]{nm}");
        }
        chain += &effect_chain(&c.effect);
        if c.darkness > 0.005 {
            chain += &format!(",drawbox=x=0:y=0:w=iw:h=ih:color=black@{}:t=fill", n(c.darkness.clamp(0.0, 0.9)));
        }
        // keyframes and picture animations: move, size and turn the picture; opacity by timed commands
        let moving = has_motion(c);
        if moving {
            let mf = motion_filter(c, w, h, fps, c.length, !c.pip);
            if c.pip {
                chain += &format!(",format=rgba,pad='ceil(hypot(iw,ih)*1.7/2)*2+4':ow:(ow-iw)/2:(oh-ih)/2:color=black@0,{mf}");
            } else {
                chain += &format!(",format=rgba,pad=iw+4:ih+4:2:2:color=black@0,{mf},crop={w}:{h}:2:2");
            }
            // a named filter: sendcmd would otherwise reach every colorchannelmixer in the graph
            let target = format!("colorchannelmixer@op{k}");
            let cmds = alpha_cmds(c, c.length, c.length + ext, fps, &target);
            if !cmds.is_empty() {
                chain += &format!(",sendcmd=c='{cmds}',{target}=aa=1");
            }
        }
        let tin = if hd > 0.0 { None } else { c.transition_in.as_ref().filter(|t| t.duration > 0.01) };
        let tout = if ext > 0.0 { None } else { c.transition_out.as_ref().filter(|t| t.duration > 0.01) };

        if !paired {
            let (fx, xy0) = edge_fx(tin, tout, c.length, c.start, w, h, moving || c.alpha);
            chain += &fx;
            chain += &format!("{hold},setpts=PTS-STARTPTS+{}/TB[v{k}]", n(gs(c.start)));
            g.push(chain);
            let mut xy = place(c, xy0, w, h);
            if moving && c.pip {
                // a moving picture-in-picture box: its offset follows the motion (main time t)
                let tv = format!("(t-{})", n(c.start));
                let (_, mx, my, _) = motion_exprs(c, &tv, c.length);
                xy = (format!("{}+{mx}*{w}", xy.0), format!("{}+{my}*{h}", xy.1));
            }
            if let Some(mode) = blend_mode(&c.blend) {
                let (lines, nx) = blend_over(&cur, &format!("v{k}"), &xy, &win(c.start, c.start + c.length), mode, w, h, fps, dur, k);
                g.extend(lines);
                cur = nx;
                continue;
            }
            let next = format!("b{k}");
            g.push(format!("[{cur}][v{k}]overlay=x='{}':y='{}':enable='{}':eof_action=pass[{next}]", xy.0, xy.1, win(c.start, c.start + c.length)));
            cur = next;
            continue;
        }

        // the whole stream (clip + tail), then split into head | body | tail
        chain += &format!(",tpad=stop_mode=clone:stop_duration=0.25,trim=duration={},setpts=PTS-STARTPTS,format=yuv420p", n(c.length + ext));
        let body_len = c.length - hd;
        let has_body = body_len > 0.02;
        let mut outs = vec![];
        if hd > 0.0 { outs.push(format!("h{k}")); }
        if has_body { outs.push(format!("y{k}")); }
        if ext > 0.0 { outs.push(format!("t{k}")); }
        let labels: String = outs.iter().map(|l| format!("[{l}]")).collect();
        if outs.len() > 1 { chain += &format!(",split={}{labels}", outs.len()); } else { chain += &labels; }
        g.push(chain);
        if hd > 0.0 {
            g.push(format!("[h{k}]trim=duration={},setpts=PTS-STARTPTS[hd{k}]", n(hd)));
        }
        if ext > 0.0 {
            g.push(format!("[t{k}]trim=start={}:duration={},setpts=PTS-STARTPTS[tl{k}]", n(c.length), n(ext)));
        }
        if let Some(j) = prev[k] {
            let kind = c.transition_in.as_ref().map(|t| t.kind.clone()).unwrap_or_default();
            let frames = c.transition_in.as_ref().map(|t| t.frames.clone()).unwrap_or_default();
            let fidx = if !frames.is_empty() && (is_mask(&kind) || kind.starts_with("leak")) {
                Some(add_input(&mut pre, &mut count, &["-f".into(), "concat".into(), "-safe".into(), "0".into()], &frames))
            } else {
                None
            };
            if is_spot(&kind) {
                let sp = c.transition_in.as_ref().and_then(|t| t.spot.clone()).unwrap_or_default();
                g.extend(spot_chain(&kind, &sp, hd, &format!("tl{j}"), &format!("hd{k}"), &format!("mx{k}"), w, h, fps, fidx));
            } else {
                g.extend(mix_chain(&kind, hd, &format!("tl{j}"), &format!("hd{k}"), &format!("mx{k}"), w, h, fps, fidx));
            }
            g.push(format!("[mx{k}]setpts=PTS-STARTPTS{hold},setpts=PTS-STARTPTS+{}/TB[mv{k}]", n(gs(c.start))));
            let next = format!("m{k}");
            g.push(format!("[{cur}][mv{k}]overlay=enable='{}':eof_action=pass[{next}]", win(c.start, c.start + hd)));
            cur = next;
        }
        if has_body {
            let (fx, xy0) = edge_fx(tin, tout, body_len, c.start + hd, w, h, false);
            g.push(format!("[y{k}]trim=start={}:duration={},setpts=PTS-STARTPTS{fx}{hold},setpts=PTS-STARTPTS+{}/TB[v{k}]", n(hd), n(body_len), n(gs(c.start + hd))));
            let next = format!("b{k}");
            g.push(format!("[{cur}][v{k}]overlay=x='{}':y='{}':enable='{}':eof_action=pass[{next}]", xy0.0, xy0.1, win(c.start + hd, c.start + c.length)));
            cur = next;
        }
    }

    // ---- effects layer: over all the video, under the text ----
    for (i, f) in req.fx.iter().enumerate() {
        if f.end <= f.start + 0.01 || req.still && !(f.start <= 0.0 && f.end > 0.0) {
            continue;
        }
        let en = win(f.start, f.end);
        let fidx = if !f.frames.is_empty() {
            Some(add_input(&mut pre, &mut count, &["-stream_loop".into(), "-1".into(), "-f".into(), "concat".into(), "-safe".into(), "0".into()], &f.frames))
        } else {
            None
        };
        let (lines, out) = fx_chain(f, i, &cur, &en, w, h, fps, req.beat_period, req.beat_phase, fidx, gs(f.start));
        if lines.is_empty() {
            continue;
        }
        g.extend(lines);
        cur = out;
    }

    // ---- music visualizer (made from the final sound below), under the text ----
    let vis = if req.still { None } else { req.visualizer.as_ref() };
    if let Some(v) = vis {
        let (vw, vh) = (((w as f64 * v.w.clamp(5.0, 100.0) / 100.0) / 2.0).round() as u32 * 2, ((h as f64 * v.h.clamp(2.0, 100.0) / 100.0) / 2.0).round() as u32 * 2);
        let col = format!("0x{}", v.color.trim_start_matches('#'));
        let op = n(v.opacity.clamp(0.0, 1.0));
        let draw = if v.style == "wave" {
            format!("showwaves=s={vw}x{vh}:mode=cline:rate={fps}:colors={col}:scale=sqrt:draw=full,format=rgba")
        } else {
            let nb = v.bars.clamp(8, 128);
            let gap = ((vw as f64 / nb as f64) * 0.25).round().max(1.0);
            format!(
                "showfreqs=s={nb}x{vh}:mode=bar:ascale=log:fscale=log:win_size=2048:rate={fps}:colors={col}:cmode=combined:averaging=2,format=rgba,scale={vw}:{vh}:flags=neighbor,\
                 drawgrid=w={}:h={vh}:t={}:c=0x00000000:replace=1",
                n(vw as f64 / nb as f64), n(gap)
            )
        };
        g.push(format!("[avz]aformat=channel_layouts=mono,{draw},colorchannelmixer=aa={op},setpts=PTS-STARTPTS[vz]"));
        let (x, y) = (n(w as f64 * v.x / 100.0 - vw as f64 / 2.0), n(h as f64 * v.y / 100.0 - vh as f64 / 2.0));
        g.push(format!("[{cur}][vz]overlay=x={x}:y={y}:eof_action=pass[vzo]"));
        cur = "vzo".into();
    }

    // ---- overlay images (lyrics, logo, cards) ----
    for o in req.overlays.iter() {
        let (s, e) = (o.start.max(rs) - rs, o.end.min(re) - rs);
        if e - s < 0.02 {
            continue;
        }
        let len = e - s;
        let idx = if o.concat {
            add_input(&mut pre, &mut count, &["-f".into(), "concat".into(), "-safe".into(), "0".into()], &o.path)
        } else {
            add_input(&mut pre, &mut count, &["-loop".into(), "1".into(), "-framerate".into(), fps.to_string(), "-t".into(), n(len + 0.1)], &o.path)
        };
        overlay_inputs.push((idx, o));
        let j = overlay_inputs.len() - 1;
        let mut chain = format!("[{idx}:v]format=rgba");
        if o.concat {
            // frame list starts at the line's start; skip what lies before the render range
            let skip = (rs - o.start).max(0.0);
            chain += &format!(",setpts=PTS-STARTPTS,trim=start={}:duration={},setpts=PTS-STARTPTS", n(skip), n(len));
        }
        let fi = if o.start >= rs { o.fade_in.min(len) } else { 0.0 };
        let fo = if o.end <= re { o.fade_out.min(len) } else { 0.0 };
        if fi > 0.01 {
            chain += &format!(",fade=t=in:st=0:d={}:alpha=1", n(fi));
        }
        if fo > 0.01 {
            chain += &format!(",fade=t=out:st={}:d={}:alpha=1", n(len - fo), n(fo));
        }
        chain += &format!(",setpts=PTS-STARTPTS+{}/TB[o{j}]", n(s));
        g.push(chain);
        let (mut xs, mut ys) = (n(o.x), n(o.y));
        if let Some(sl) = &o.slide {
            if o.start >= rs {
                let (dx, dy) = slide_xy(&sl.dir, sl.distance, s, sl.duration);
                if dx != "0" { xs = format!("{}+{}", n(o.x), dx); }
                if dy != "0" { ys = format!("{}+{}", n(o.y), dy); }
            }
        }
        let next = format!("c{j}");
        // a frame list holds its last frame until the line ends (the enable window bounds it)
        let eof = if o.concat { "repeat" } else { "pass" };
        g.push(format!("[{cur}][o{j}]overlay=x='{xs}':y='{ys}':enable='between(t,{},{})':eof_action={eof}[{next}]", n(s), n(e)));
        cur = next;
    }

    // ---- final video label ----
    let gf = req.global_fade.min(dur / 2.0);
    let mut vend = format!("[{cur}]format=yuv420p");
    if gf > 0.05 && !req.still {
        vend += &format!(",fade=t=in:st=0:d={},fade=t=out:st={}:d={}", n(gf), n(dur - gf), n(gf));
    }
    g.push(format!("{vend}[vout]"));

    // ---- audio ----
    if !req.still {
        g.push(format!("anullsrc=r=48000:cl=stereo:d={}[a_base]", n(dur)));
        let mut mix = vec!["[a_base]".to_string()];
        for (ci, c) in clips.iter().enumerate() {
            let usable = c.audio_on && (c.kind == "audio" || (c.kind == "video" && c.has_audio));
            if !usable || c.volume <= 0.001 || (special(c) && !c.reverse) {
                continue; // a still frame or a speed curve has no sound
            }
            let idx = if c.kind == "audio" { add_input(&mut pre, &mut count, &[], &c.path) } else { match first_input.get(&ci) { Some(i) => *i, None => continue } };
            let sp = speed_of(c);
            let total = c.length * sp;
            let region = if c.region > 0.0 { c.region } else { total };
            let mut chain = format!("[{idx}:a]aformat=sample_rates=48000:channel_layouts=stereo");
            if special(c) {
                let full = if c.full_len > 0.0 { c.full_len } else { c.length };
                chain += &format!(",atrim=start={}:duration={},asetpts=PTS-STARTPTS,areverse{},atrim=start={}:duration={},asetpts=PTS-STARTPTS",
                    n(c.in_point), n(full * sp), atempo_chain(sp), n(c.cut), n(c.length));
            } else if c.looped && total > region - c.lead + 1e-3 {
                chain += &format!(",atrim=start={}:duration={},asetpts=PTS-STARTPTS,aloop=loop=-1:size={},atrim=start={}:duration={},asetpts=PTS-STARTPTS",
                    n(c.in_point), n(region), (region * 48000.0).ceil() as u64 + 2400, n(c.lead), n(total));
            } else {
                let st = if c.looped { c.in_point + c.lead } else { c.in_point };
                chain += &format!(",atrim=start={}:duration={},asetpts=PTS-STARTPTS", n(st), n(total));
            }
            if !special(c) { chain += &atempo_chain(sp); }
            chain += &sound_fx(c);
            if !c.vol_pts.is_empty() {
                chain += &format!(",volume='{}':eval=frame", envelope_expr(&c.vol_pts));
            }
            if (c.volume - 1.0).abs() > 1e-3 {
                chain += &format!(",volume={}", n(c.volume.clamp(0.0, 4.0)));
            }
            if c.fade_in > 0.01 {
                chain += &format!(",afade=t=in:st=0:d={}", n(c.fade_in.min(c.length)));
            }
            if c.fade_out > 0.01 {
                let d = c.fade_out.min(c.length);
                chain += &format!(",afade=t=out:st={}:d={}", n(c.length - d), n(d));
            }
            if c.start > 0.005 {
                chain += &format!(",adelay={}:all=1", (c.start * 1000.0).round() as i64);
            }
            let lbl = format!("a{ci}");
            g.push(format!("{chain}[{lbl}]"));
            mix.push(format!("[{lbl}]"));
        }
        let mut aend = format!("{}amix=inputs={}:duration=first:normalize=0:dropout_transition=0,atrim=duration={},asetpts=PTS-STARTPTS", mix.concat(), mix.len(), n(dur));
        if gf > 0.05 {
            aend += &format!(",afade=t=in:st=0:d={},afade=t=out:st={}:d={}", n(gf), n(dur - gf), n(gf));
        }
        if req.loudnorm {
            aend += ",loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000";
        }
        if vis.is_some() {
            g.push(format!("{aend},asplit=2[aout][avz]"));
        } else {
            g.push(format!("{aend}[aout]"));
        }
    }

    let mut post: Vec<String> = vec!["-map".into(), "[vout]".into()];
    if req.still {
        post.extend(["-frames:v".into(), "1".into(), "-an".into()]);
    } else {
        post.extend(["-map".into(), "[aout]".into(), "-t".into(), n(dur)]);
    }
    let enc = if req.encoder == "auto" { "libx264" } else { req.encoder.as_str() };
    post.extend(encoder_args_b(enc, req.crf, req.still, req.bitrate_k));
    if !req.still {
        post.extend(["-r".into(), fps.to_string(), "-c:a".into(), "aac".into(), "-b:a".into(), format!("{}k", req.audio_bitrate_k), "-ar".into(), "48000".into(), "-ac".into(), "2".into(), "-movflags".into(), "+faststart".into()]);
    }
    if !req.still {
        for (k, v) in &req.metadata {
            let k: String = k.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '_').collect();
            let v: String = v.chars().filter(|c| !c.is_control()).take(300).collect();
            if !k.is_empty() && !v.is_empty() { post.extend(["-metadata".into(), format!("{k}={v}")]); }
        }
    }
    post.push(req.output.clone());
    Ok(Plan { pre, graph: g.join(";\n"), post, duration: dur })
}

/// Runs FFmpeg for a request. `on_progress` receives 0..100. Returns Err(message) on failure.
pub fn run_render(
    req: &RenderRequest,
    tmp: &Path,
    cancel: &AtomicBool,
    slot: &Arc<Mutex<Option<Child>>>,
    on_progress: &dyn Fn(f64),
    log: &mut String,
) -> Result<(), String> {
    let (line, major) = ffmpeg::version().ok_or("FFmpeg was not found. Reinstall V Edit, or put ffmpeg.exe and ffprobe.exe next to V Edit.exe.")?;
    log.push_str(&format!("{line}\n"));
    let plan = build_plan(req)?;
    std::fs::create_dir_all(tmp).map_err(|e| e.to_string())?;
    if let Some(parent) = Path::new(&req.output).parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent).map_err(|e| format!("Cannot create the output folder: {e}"))?;
        }
    }
    let gpath = tmp.join(format!("graph-{}.txt", req.id));
    std::fs::write(&gpath, &plan.graph).map_err(|e| e.to_string())?;
    let flag = if major >= 7 { "-/filter_complex" } else { "-filter_complex_script" };

    let mut args: Vec<String> = vec!["-y".into(), "-hide_banner".into(), "-nostdin".into(), "-v".into(), "warning".into(), "-progress".into(), "pipe:1".into(), "-nostats".into()];
    args.extend(plan.pre.iter().cloned());
    args.push(flag.into());
    args.push(gpath.to_string_lossy().into_owned());
    args.extend(plan.post.iter().cloned());

    let mut cmd = ffmpeg::command(&ffmpeg::ffmpeg());
    cmd.args(&args).stdout(Stdio::piped()).stderr(Stdio::piped()).stdin(Stdio::null());
    let mut child = cmd.spawn().map_err(|e| format!("FFmpeg could not be started: {e}"))?;
    let stdout = child.stdout.take().unwrap();
    let mut stderr = child.stderr.take().unwrap();
    *slot.lock().unwrap() = Some(child);

    let err_buf = Arc::new(Mutex::new(String::new()));
    let eb = err_buf.clone();
    let t_err = std::thread::spawn(move || {
        let mut s = String::new();
        let mut b = [0u8; 4096];
        while let Ok(k) = stderr.read(&mut b) {
            if k == 0 { break; }
            s.push_str(&String::from_utf8_lossy(&b[..k]));
            if s.len() > 20000 { let cut = s.len() - 12000; s = s[s.char_indices().find(|(i, _)| *i >= cut).map(|(i, _)| i).unwrap_or(0)..].to_string(); }
            *eb.lock().unwrap() = s.clone();
        }
    });
    let total = plan.duration;
    for line in BufReader::new(stdout).lines().map_while(Result::ok) {
        if let Some(v) = line.strip_prefix("out_time_us=").or_else(|| line.strip_prefix("out_time_ms=")) {
            if let Ok(us) = v.trim().parse::<f64>() {
                on_progress(((us / 1e6) / total * 100.0).clamp(0.0, 99.5));
            }
        }
    }
    let _ = t_err.join();
    let status = loop {
        let mut g = slot.lock().unwrap();
        match g.as_mut() {
            Some(c) => match c.try_wait() {
                Ok(Some(s)) => { g.take(); break Some(s); }
                Ok(None) => { drop(g); std::thread::sleep(std::time::Duration::from_millis(60)); }
                Err(_) => { g.take(); break None; }
            },
            None => break None,
        }
    };
    let _ = std::fs::remove_file(&gpath);
    let errs = err_buf.lock().unwrap().clone();
    log.push_str(&errs);
    if cancel.load(Ordering::SeqCst) {
        let _ = std::fs::remove_file(&req.output);
        return Err("cancelled".into());
    }
    match status {
        Some(s) if s.success() => {
            on_progress(100.0);
            Ok(())
        }
        _ => {
            let _ = std::fs::remove_file(&req.output);
            let tail: Vec<&str> = errs.lines().rev().take(12).collect::<Vec<_>>().into_iter().rev().collect();
            Err(match plain_error(&errs, &req.output) {
                Some(p) => format!("{p}\n\nDetails:\n{}", tail.join("\n")),
                None => format!("FFmpeg stopped with an error:\n{}", tail.join("\n")),
            })
        }
    }
}

/// A plain-language reason for common failures (the FFmpeg lines stay in the details).
pub fn plain_error(errs: &str, output: &str) -> Option<String> {
    let e = errs.to_lowercase();
    let dir = std::path::Path::new(output).parent().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default();
    if e.contains("permission denied") || e.contains("access is denied") || e.contains("operation not permitted") {
        return Some(format!("Windows did not allow V Edit to save in \"{dir}\". If this is Documents, Videos, Pictures or Desktop, Windows Security may be blocking it: open Windows Security › Virus & threat protection › Ransomware protection › Allow an app through Controlled folder access, and add V Edit. Or choose another folder."));
    }
    if e.contains("no space left") || e.contains("disk full") || e.contains("not enough space") {
        return Some(format!("The drive for \"{dir}\" is full. Free some space or choose another folder."));
    }
    if e.contains("no such file or directory") && e.contains(&output.to_lowercase()) {
        return Some(format!("The folder \"{dir}\" could not be found. Choose another folder."));
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::Command;

    fn clip(kind: &str, path: &str, layer: i32, start: f64, length: f64) -> RClip {
        RClip { kind: kind.into(), path: path.into(), layer, start, length, ..Default::default() }
    }

    #[test]
    fn range_cut_adjusts_times_and_drops_edge_effects() {
        let mut c = clip("video", "a.mp4", 0, 10.0, 10.0);
        c.in_point = 2.0;
        c.fade_in = 1.0;
        c.transition_in = Some(RTransition { kind: "fade".into(), duration: 1.0, frames: String::new(), spot: None });
        let o = clip_to_range(&c, 12.0, 25.0).unwrap();
        assert!((o.start - 0.0).abs() < 1e-9);
        assert!((o.length - 8.0).abs() < 1e-9);
        assert!((o.in_point - 4.0).abs() < 1e-9);
        assert!(o.transition_in.is_none() && o.fade_in == 0.0);
        assert!(clip_to_range(&c, 30.0, 40.0).is_none());
    }

    #[test]
    fn range_cut_inside_loop_keeps_in_point_and_sets_lead() {
        let mut c = clip("video", "a.mp4", 0, 0.0, 30.0);
        c.looped = true;
        c.region = 10.0;
        c.in_point = 1.0;
        let o = clip_to_range(&c, 25.0, 30.0).unwrap();
        assert!((o.in_point - 1.0).abs() < 1e-9);
        assert!((o.lead - 5.0).abs() < 1e-9);
    }

    #[test]
    fn loop_makes_copies_and_dissolve_extends_previous_clip() {
        let mut a = clip("video", "a.mp4", 0, 0.0, 25.0);
        a.looped = true;
        a.region = 10.0;
        let mut b = clip("video", "b.mp4", 0, 25.0, 5.0);
        b.transition_in = Some(RTransition { kind: "dissolve".into(), duration: 1.5, frames: String::new(), spot: None });
        let req = RenderRequest { width: 1280, height: 720, fps: 30, end: 30.0, output: "o.mp4".into(), clips: vec![a, b], ..Default::default() };
        let p = build_plan(&req).unwrap();
        assert_eq!(p.pre.iter().filter(|x| x.as_str() == "a.mp4").count(), 3);
        assert!(p.graph.contains("concat=n=3"));
        // no frozen frame: a keeps playing 1.5 s past its end and the two are cross-faded
        assert!(!p.graph.contains("stop_duration=1.5"));
        assert!(p.graph.contains("[t0]trim=start=25:duration=1.5"));
        assert!(p.graph.contains("[tl0][hd1]xfade=transition=fade:duration=1.5:offset=0"));
        assert!(p.graph.contains("enable='between(t,24.983,26.483)'"), "{}", p.graph);
    }

    #[test]
    fn short_footage_slows_down_instead_of_freezing() {
        let mut a = clip("video", "a.mp4", 0, 0.0, 4.0);
        a.src_dur = 4.2; // only 0.2 s after the out point
        let mut b = clip("video", "b.mp4", 0, 4.0, 4.0);
        b.transition_in = Some(RTransition { kind: "zoom-thru".into(), duration: 1.0, frames: String::new(), spot: None });
        let req = RenderRequest { width: 640, height: 360, fps: 25, end: 8.0, output: "o.mp4".into(), clips: vec![a, b], ..Default::default() };
        let p = build_plan(&req).unwrap();
        assert!(p.graph.contains("trim=start=0:duration=4.2,setpts=PTS-STARTPTS,setpts='if(lt(T,2.2),PTS,(2.2+(T-2.2)*1.4)/TB)'"), "{}", p.graph);
        assert!(p.graph.contains("zoompan"));
    }

    #[test]
    fn lone_transition_comes_in_from_black_or_the_side() {
        let mut b = clip("video", "b.mp4", 0, 1.0, 4.0);
        b.transition_in = Some(RTransition { kind: "whip-left".into(), duration: 1.0, frames: String::new(), spot: None });
        let req = RenderRequest { width: 640, height: 360, fps: 25, end: 5.0, output: "o.mp4".into(), clips: vec![b], ..Default::default() };
        let p = build_plan(&req).unwrap();
        assert!(p.graph.contains("overlay=x='640*pow(1-clip((t-1)/1,0,1),3)'"), "{}", p.graph);
    }

    #[test]
    fn real_render_keyframes_and_picture_animations() {
        if ffmpeg::version().is_none() {
            return;
        }
        let d = std::env::temp_dir().join(format!("vedit-mo-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let p = |n: &str| d.join(n).to_string_lossy().into_owned();
        ff(&["-f", "lavfi", "-i", "testsrc=size=320x180:rate=25:duration=4", "-c:v", "libx264", "-pix_fmt", "yuv420p", &p("a.mp4")]);
        ff(&["-f", "lavfi", "-i", "smptebars=size=400x300", "-frames:v", "1", &p("pic.png")]);
        let mut bg = clip("video", &p("a.mp4"), 0, 0.0, 3.0);
        bg.anim_loop = Some(RAnim { kind: "kenburns".into(), dur: 0.0 });
        bg.anim_in = Some(RAnim { kind: "zoom-in".into(), dur: 0.6 });
        let mut pip = clip("image", &p("pic.png"), 1, 0.5, 2.5);
        pip.pip = true; pip.box_x = 0.3; pip.box_y = 0.5; pip.box_w = 0.3;
        pip.keys = vec![RKey { t: 0.0, s: 1.0, x: 0.0, y: 0.0, r: 0.0, a: 1.0 }, RKey { t: 2.0, s: 1.4, x: 40.0, y: -10.0, r: 45.0, a: 0.4 }];
        pip.anim_out = Some(RAnim { kind: "fade".into(), dur: 0.4 });
        let req = RenderRequest { id: "mo".into(), output: p("o.mp4"), width: 320, height: 180, fps: 25, end: 3.0, clips: vec![bg, pip], ..Default::default() };
        let plan = build_plan(&req).unwrap();
        assert!(plan.graph.contains("perspective=sense=destination:eval=frame"));
        assert!(plan.graph.contains("sendcmd=c='0 colorchannelmixer@op1 aa 1;"), "{}", plan.graph);
        run(&req, &d).unwrap_or_else(|e| panic!("{e}"));
        let j = probe_json(&p("o.mp4"));
        let dur: f64 = j["format"]["duration"].as_str().unwrap().parse().unwrap();
        assert!((dur - 3.0).abs() < 0.2, "duration {dur}");
    }

    #[test]
    fn real_render_shaped_pip_box_and_youtube_loudness() {
        if ffmpeg::version().is_none() {
            return;
        }
        let d = std::env::temp_dir().join(format!("vedit-pb-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let p = |n: &str| d.join(n).to_string_lossy().into_owned();
        ff(&["-f", "lavfi", "-i", "testsrc=size=320x180:rate=25:duration=3", "-f", "lavfi", "-i", "sine=frequency=440:duration=3", "-shortest", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", &p("a.mp4")]);
        ff(&["-f", "lavfi", "-i", "smptebars=size=400x300", "-frames:v", "1", &p("pic.png")]);
        let mut bg = clip("video", &p("a.mp4"), 0, 0.0, 2.0);
        bg.has_audio = true; bg.audio_on = true; bg.volume = 0.2;
        for fit in ["cover", "contain", "blur"] {
            let mut pip = clip("image", &p("pic.png"), 1, 0.0, 2.0);
            pip.pip = true; pip.box_x = 0.5; pip.box_y = 0.5; pip.box_w = 0.4; pip.box_ar = 1.0; pip.fit = fit.into();
            let req = RenderRequest { id: format!("pb{fit}"), output: p(&format!("o-{fit}.mp4")), width: 320, height: 180, fps: 25, end: 2.0, clips: vec![bg.clone(), pip], loudnorm: true, ..Default::default() };
            let plan = build_plan(&req).unwrap();
            assert!(plan.graph.contains("loudnorm=I=-14"), "{}", plan.graph);
            // a square box: 128 x 128 for a 320 wide frame at 40%
            assert!(plan.graph.contains("scale=128:128") || plan.graph.contains("crop=128:128") || plan.graph.contains("pad=128:128"), "{fit}: {}", plan.graph);
            run(&req, &d).unwrap_or_else(|e| panic!("{fit}: {e}"));
        }
        assert_eq!(pip_box(&RClip { box_w: 0.4, box_ar: 9.0 / 16.0, ..Default::default() }, 1920), (768, 1366));
        assert!(plain_error("av_interleaved_write_frame(): Permission denied", "C:/Users/x/Videos/a.mp4").unwrap().contains("Controlled folder access"));
    }

    #[test]
    fn real_render_spot_zoom_reveal_and_match_cut() {
        if ffmpeg::version().is_none() {
            return;
        }
        let d = std::env::temp_dir().join(format!("vedit-spot-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let p = |n: &str| d.join(n).to_string_lossy().into_owned();
        ff(&["-f", "lavfi", "-i", "testsrc=size=320x180:rate=25:duration=3", "-c:v", "libx264", "-pix_fmt", "yuv420p", &p("a.mp4")]);
        ff(&["-f", "lavfi", "-i", "smptebars=size=320x180:rate=25:duration=3", "-c:v", "libx264", "-pix_fmt", "yuv420p", &p("b.mp4")]);
        // a mask that is a growing white disc (what spotMask draws)
        for k in 0..25 {
            let r = 10 + k * 8;
            ff(&["-f", "lavfi", "-i", &format!("color=black:size=480x270,geq=lum='255*lte(hypot(X-240,Y-135),{r})'"), "-frames:v", "1", &p(&format!("m{k}.png"))]);
        }
        let mut list = String::from("ffconcat version 1.0\n");
        for k in 0..25 { list += &format!("file '{}'\nduration 0.04\n", p(&format!("m{k}.png")).replace('\\', "/")); }
        list += &format!("file '{}'\n", p("m24.png").replace('\\', "/"));
        std::fs::write(d.join("m.ffconcat"), list).unwrap();
        for (kind, frames, speed, flash) in [("spot-zoom", true, "smooth", true), ("spot-reveal", true, "end", false), ("match-cut", false, "spin", true)] {
            let a = clip("video", &p("a.mp4"), 0, 0.0, 2.0);
            let mut b = clip("video", &p("b.mp4"), 0, 2.0, 2.0);
            b.transition_in = Some(RTransition {
                kind: kind.into(), duration: 1.0, frames: if frames { p("m.ffconcat") } else { String::new() },
                spot: Some(RSpot { x: 0.3, y: 0.4, x2: Some(0.35), y2: None, bx: 0.7, by: 0.3, zoom: 6.0, speed: speed.into(), blur: true, flash }),
            });
            let req = RenderRequest { id: format!("sp{kind}"), output: p(&format!("o-{kind}.mp4")), width: 320, height: 180, fps: 25, end: 4.0, clips: vec![a, b], ..Default::default() };
            let plan = build_plan(&req).unwrap();
            assert!(plan.graph.contains("zoompan"), "{kind}: {}", plan.graph);
            if frames { assert!(plan.graph.contains("alphamerge"), "{kind}"); }
            run(&req, &d).unwrap_or_else(|e| panic!("{kind}: {e}"));
            let info = crate::media::probe(&p(&format!("o-{kind}.mp4"))).unwrap();
            assert!((info.duration - 4.0).abs() < 0.2, "{kind}: length {}", info.duration);
        }
    }

    #[test]
    fn real_render_png_overlay_stays_see_through() {
        if ffmpeg::version().is_none() {
            return;
        }
        let d = std::env::temp_dir().join(format!("vedit-png-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let p = |n: &str| d.join(n).to_string_lossy().into_owned();
        ff(&["-f", "lavfi", "-i", "color=c=blue:size=320x180", "-frames:v", "1", &p("bg.png")]);
        // a red square in the middle of a see-through picture
        ff(&["-f", "lavfi", "-i", "color=c=black@0:size=200x200,format=rgba,drawbox=x=75:y=75:w=50:h=50:color=red:t=fill:replace=1", "-frames:v", "1", &p("ov.png")]);
        let bg = clip("image", &p("bg.png"), 0, 0.0, 1.0);
        let mut ov = clip("image", &p("ov.png"), 1, 0.0, 1.0);
        ov.alpha = true;
        ov.fit = "contain".into();
        let req = RenderRequest { id: "png".into(), output: p("o.png"), width: 320, height: 180, fps: 25, start: 0.5, still: true, clips: vec![bg, ov], ..Default::default() };
        run(&req, &d).unwrap_or_else(|e| panic!("{e}"));
        let px = |x: u32, y: u32| -> Vec<u8> {
            let o = std::process::Command::new(ffmpeg::ffmpeg()).args(["-v", "error", "-i", &p("o.png"), "-vf", &format!("crop=1:1:{x}:{y}"), "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]).output().unwrap();
            o.stdout
        };
        let corner = px(10, 10);
        let centre = px(160, 90);
        assert!(corner[2] > 180 && corner[0] < 60, "corner should stay blue: {corner:?}");
        assert!(centre[0] > 180 && centre[2] < 80, "centre should be red: {centre:?}");
    }

    #[test]
    fn real_render_music_visualizer() {
        if ffmpeg::version().is_none() {
            return;
        }
        let d = std::env::temp_dir().join(format!("vedit-vz-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let p = |n: &str| d.join(n).to_string_lossy().into_owned();
        ff(&["-f", "lavfi", "-i", "anoisesrc=d=2:c=pink:a=0.3", &p("song.wav")]);
        let mut s = clip("audio", &p("song.wav"), 0, 0.0, 2.0);
        s.audio_on = true; s.has_audio = true; s.region = 2.0;
        for style in ["bars", "wave"] {
            let req = RenderRequest {
                id: style.into(), output: p(&format!("{style}.mp4")), width: 320, height: 180, fps: 25, end: 2.0, clips: vec![s.clone()],
                visualizer: Some(RVis { style: style.into(), ..Default::default() }), ..Default::default()
            };
            run(&req, &d).unwrap_or_else(|e| panic!("{style}: {e}"));
        }
    }

    #[test]
    fn no_black_frame_where_pieces_meet() {
        if ffmpeg::version().is_none() {
            return;
        }
        let d = std::env::temp_dir().join(format!("vedit-blink-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let p = |n: &str| d.join(n).to_string_lossy().into_owned();
        ff(&["-f", "lavfi", "-i", "testsrc=size=160x90:rate=30:duration=6", "-c:v", "libx264", "-pix_fmt", "yuv420p", &p("a.mp4")]);
        ff(&["-f", "lavfi", "-i", "smptebars=size=160x90:rate=30:duration=6", "-c:v", "libx264", "-pix_fmt", "yuv420p", &p("b.mp4")]);
        // joins between frames (2.95, 4.983, 6.517 at 30 fps), with and without transitions
        let starts = [0.0, 2.95, 4.983, 6.517, 8.25];
        let kinds = [None, Some("cross"), None, Some("whip-left")];
        let mut clips = vec![];
        for i in 0..4 {
            let mut c = clip("video", &p(if i % 2 == 0 { "a.mp4" } else { "b.mp4" }), 0, starts[i], starts[i + 1] - starts[i]);
            c.src_dur = 6.0;
            c.transition_in = kinds[i].map(|k| RTransition { kind: k.into(), duration: 0.8, frames: String::new(), spot: None });
            clips.push(c);
        }
        let req = RenderRequest { id: "bl".into(), output: p("o.mp4"), width: 160, height: 90, fps: 30, end: 8.25, clips, ..Default::default() };
        run(&req, &d).unwrap_or_else(|e| panic!("{e}"));
        let o = std::process::Command::new(ffmpeg::ffmpeg())
            .args(["-v", "error", "-i", &p("o.mp4"), "-vf", "scale=8:4", "-f", "rawvideo", "-pix_fmt", "gray", "-"])
            .output()
            .unwrap();
        let frames: Vec<f64> = o.stdout.chunks(32).map(|f| f.iter().map(|&v| v as f64).sum::<f64>() / 32.0).collect();
        assert!(frames.len() > 240, "frames {}", frames.len());
        for (i, y) in frames.iter().enumerate().take(frames.len() - 1) {
            assert!(*y > 45.0, "frame {i} ({:.2} s) is black: {y}", i as f64 / 30.0);
        }
    }

    #[test]
    fn real_render_crop_flip_green_screen_mask_blend() {
        if ffmpeg::version().is_none() {
            return;
        }
        let d = std::env::temp_dir().join(format!("vedit-tools-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let p = |n: &str| d.join(n).to_string_lossy().into_owned();
        // background: blue. clip: green screen with a red square in the middle
        ff(&["-f", "lavfi", "-i", "color=c=blue:size=320x180", "-frames:v", "1", &p("bg.png")]);
        ff(&["-f", "lavfi", "-i", "color=c=0x00ff00:size=320x180,drawbox=x=130:y=60:w=60:h=60:color=red:t=fill", "-frames:v", "1", &p("gs.png")]);
        // mask: white circle on black, keeps only the middle
        ff(&["-f", "lavfi", "-i", "color=c=black:size=160x90,format=gray,geq=lum='if(lt(hypot(X-80,Y-45),30),255,0)'", "-frames:v", "1", &p("mask.png")]);
        let px = |f: &str, x: u32, y: u32| -> Vec<u8> {
            std::process::Command::new(ffmpeg::ffmpeg()).args(["-v", "error", "-i", f, "-vf", &format!("crop=1:1:{x}:{y}"), "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]).output().unwrap().stdout
        };
        let bg = clip("image", &p("bg.png"), 0, 0.0, 1.0);
        // green screen: the green goes, the red square stays over blue
        let mut gs = clip("image", &p("gs.png"), 1, 0.0, 1.0);
        gs.alpha = true;
        gs.key = Some(RChroma { color: "#00ff00".into(), sim: 0.3, blend: 0.05 });
        let req = RenderRequest { id: "gs".into(), output: p("gs.png.out.png"), width: 320, height: 180, fps: 25, start: 0.5, still: true, clips: vec![bg.clone(), gs.clone()], ..Default::default() };
        run(&req, &d).unwrap();
        let (a, b) = (px(&p("gs.png.out.png"), 10, 10), px(&p("gs.png.out.png"), 160, 90));
        assert!(a[2] > 180 && a[1] < 80, "keyed corner is blue: {a:?}");
        assert!(b[0] > 180 && b[1] < 80, "square stays red: {b:?}");
        // mask: without the key, only the circle in the middle shows (green outside it is gone)
        let mut mk = clip("image", &p("gs.png"), 1, 0.0, 1.0);
        mk.alpha = true;
        mk.mask_png = p("mask.png");
        let req = RenderRequest { id: "mk".into(), output: p("mk.out.png"), width: 320, height: 180, fps: 25, start: 0.5, still: true, clips: vec![bg.clone(), mk], ..Default::default() };
        run(&req, &d).unwrap();
        let (a, b) = (px(&p("mk.out.png"), 20, 20), px(&p("mk.out.png"), 160, 90));
        assert!(a[2] > 180, "outside the mask is blue: {a:?}");
        assert!(b[0] > 180, "inside the mask is the red square: {b:?}");
        // crop the left half off + flip: the red square moves; screen blend over blue makes the red pinkish
        let mut cr = clip("image", &p("gs.png"), 1, 0.0, 1.0);
        cr.crop = Some(RCrop { l: 0.5, t: 0.0, r: 0.0, b: 0.0 });
        cr.flip_h = true;
        cr.fit = "contain".into();
        cr.blend = "screen".into();
        let req = RenderRequest { id: "cr".into(), output: p("cr.out.png"), width: 320, height: 180, fps: 25, start: 0.5, still: true, clips: vec![bg, cr], ..Default::default() };
        run(&req, &d).unwrap();
        let mid = px(&p("cr.out.png"), 160, 90);
        assert!(mid[1] > 200 && mid[2] > 200, "screen of green over blue is cyan in the middle: {mid:?}");
    }

    #[test]
    fn real_render_every_effect() {
        if ffmpeg::version().is_none() {
            return;
        }
        let d = std::env::temp_dir().join(format!("vedit-fx-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let p = |n: &str| d.join(n).to_string_lossy().into_owned();
        ff(&["-f", "lavfi", "-i", "testsrc=size=320x180:rate=25:duration=3", "-c:v", "libx264", "-pix_fmt", "yuv420p", &p("a.mp4")]);
        // a 2-frame particle loop
        ff(&["-f", "lavfi", "-i", "color=c=white@0.0:size=160x90,format=rgba,drawbox=x=40:y=20:w=8:h=8:color=white:t=fill", "-frames:v", "1", &p("p0.png")]);
        std::fs::write(p("loop.ffconcat"), format!("ffconcat version 1.0\nfile '{0}'\nduration 0.5\nfile '{0}'\nduration 0.5\n", p("p0.png").replace('\\', "/"))).unwrap();
        let kinds = ["adjust", "bw", "cycle", "vignette", "dreamy", "shake", "pulse", "flash", "bright", "glitch", "rgb", "vhs", "grain", "oldfilm", "pixel", "mirror", "letterbox", "snow"];
        for k in kinds {
            let mut c = clip("video", &p("a.mp4"), 0, 0.0, 3.0);
            c.src_dur = 3.0;
            let f = RFx {
                kind: k.into(), start: 0.5, end: 2.5, strength: 0.7,
                effect: if k == "adjust" { Some(REffect { saturation: 0.3, contrast: 1.3, vignette: true, ..Default::default() }) } else { None },
                frames: if k == "snow" { p("loop.ffconcat") } else { String::new() },
            };
            let req = RenderRequest { id: k.into(), output: p(&format!("{k}.mp4")), width: 320, height: 180, fps: 25, end: 3.0, clips: vec![c], fx: vec![f], beat_period: 0.5, beat_phase: 0.0, ..Default::default() };
            run(&req, &d).unwrap_or_else(|e| panic!("{k}: {e}"));
            let j = probe_json(&p(&format!("{k}.mp4")));
            let dur: f64 = j["format"]["duration"].as_str().unwrap().parse().unwrap();
            assert!((dur - 3.0).abs() < 0.2, "{k}: duration {dur}");
        }
    }

    #[test]
    fn alpha_follows_keys_and_fades() {
        let mut c = clip("image", "x.png", 0, 0.0, 4.0);
        c.keys = vec![RKey { t: 1.0, a: 1.0, ..Default::default() }, RKey { t: 3.0, a: 0.0, ..Default::default() }];
        assert!((alpha_at(&c, 0.5, 4.0) - 1.0).abs() < 1e-9);
        assert!((alpha_at(&c, 2.0, 4.0) - 0.5).abs() < 1e-9);
        assert!(alpha_at(&c, 3.5, 4.0).abs() < 1e-9);
        c.keys.clear();
        c.anim_in = Some(RAnim { kind: "fade".into(), dur: 1.0 });
        assert!((alpha_at(&c, 0.5, 4.0) - 0.875).abs() < 1e-9);
    }

    #[test]
    fn real_render_every_transition() {
        if ffmpeg::version().is_none() {
            eprintln!("ffmpeg not available, skipping");
            return;
        }
        let d = std::env::temp_dir().join(format!("vedit-tr-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let p = |n: &str| d.join(n).to_string_lossy().into_owned();
        ff(&["-f", "lavfi", "-i", "testsrc=size=320x180:rate=25:duration=3", "-c:v", "libx264", "-pix_fmt", "yuv420p", &p("a.mp4")]);
        ff(&["-f", "lavfi", "-i", "smptebars=size=320x180:rate=25:duration=3", "-c:v", "libx264", "-pix_fmt", "yuv420p", &p("b.mp4")]);
        // editor-drawn frames: a growing white shape, and an orange light
        let mut list = "ffconcat version 1.0\n".to_string();
        for k in 0..4 {
            let f = p(&format!("m{k}.png"));
            ff(&["-f", "lavfi", "-i", &format!("color=c=black:size=120x68,drawbox=x={}:y=20:w={}:h=28:color=white:t=fill", 50 - k * 12, 20 + k * 24), "-frames:v", "1", &f]);
            list += &format!("file '{}'\nduration 0.25\n", f.replace('\\', "/"));
        }
        list += &format!("file '{}'\n", p("m3.png").replace('\\', "/"));
        std::fs::write(p("mask.ffconcat"), &list).unwrap();
        ff(&["-f", "lavfi", "-i", "color=c=orange@0.6:size=120x68,format=rgba", "-frames:v", "1", &p("leak.png")]);
        std::fs::write(p("leak.ffconcat"), format!("ffconcat version 1.0\nfile '{}'\nduration 1\nfile '{}'\n", p("leak.png").replace('\\', "/"), p("leak.png").replace('\\', "/"))).unwrap();

        let ids = [
            "zoom-thru", "whip-left", "whip-right", "whip-up", "whip-down", "spin", "blur", "shake", "glitch", "push-left",
            "cross", "film", "black", "white", "grey", "quick", "dither", "luma", "flash", "glow", "leak-warm", "leak-cool",
            "push-right", "push-up", "push-down", "slide-left", "slide-right", "slide-up", "slide-down", "reveal-left", "reveal-right",
            "wipe-left", "wipe-right", "wipe-up", "wipe-down", "soft-left", "soft-right", "diag-tl", "diag-br", "clock",
            "circle-open", "circle-close", "iris", "box", "doors-open", "doors-close", "heart", "diamond", "star",
            "zoom-in", "pixelate", "slices", "wind", "squeeze", "flip", "fade", "dissolve",
        ];
        for id in ids {
            let mut a = clip("video", &p("a.mp4"), 0, 0.0, 2.0);
            a.src_dur = 3.0;
            let mut b = clip("video", &p("b.mp4"), 0, 2.0, 2.0);
            let frames = if is_mask(id) { p("mask.ffconcat") } else if id.starts_with("leak") { p("leak.ffconcat") } else { String::new() };
            b.transition_in = Some(RTransition { kind: id.into(), duration: 1.0, frames, spot: None });
            let out = p(&format!("o-{id}.mp4"));
            let req = RenderRequest { id: id.into(), output: out.clone(), width: 320, height: 180, fps: 25, end: 4.0, clips: vec![a, b], ..Default::default() };
            run(&req, &d).unwrap_or_else(|e| panic!("{id}: {e}"));
            let j = probe_json(&out);
            let dur: f64 = j["format"]["duration"].as_str().unwrap().parse().unwrap();
            assert!((dur - 4.0).abs() < 0.2, "{id}: duration {dur}");
        }
    }

    #[test]
    fn overlay_slide_and_global_fade_are_planned() {
        let o = ROverlay { path: "l.png".into(), start: 1.0, end: 4.0, x: 100.0, y: 500.0, fade_in: 0.3, fade_out: 0.3, slide: Some(RSlide { dir: "up".into(), distance: 40.0, duration: 0.5 }), concat: false };
        let req = RenderRequest { end: 10.0, global_fade: 1.0, output: "o.mp4".into(), overlays: vec![o], ..Default::default() };
        let p = build_plan(&req).unwrap();
        assert!(p.graph.contains("pow(1-clip((t-1)/0.5,0,1),3)"));
        assert!(p.graph.contains("fade=t=out:st=9:d=1"));
        assert!(p.graph.contains("afade=t=out:st=9:d=1"));
    }

    #[test]
    fn empty_range_is_an_error() {
        let req = RenderRequest { end: 0.0, ..Default::default() };
        assert!(build_plan(&req).is_err());
    }

    // ---------- integration: real FFmpeg ----------
    fn ff(args: &[&str]) {
        let st = Command::new(ffmpeg::ffmpeg()).args(["-y", "-v", "error"]).args(args).status().expect("ffmpeg");
        assert!(st.success(), "ffmpeg helper failed: {args:?}");
    }
    fn probe_json(path: &str) -> serde_json::Value {
        let o = Command::new(ffmpeg::ffprobe()).args(["-v", "error", "-print_format", "json", "-show_format", "-show_streams", path]).output().unwrap();
        serde_json::from_slice(&o.stdout).unwrap()
    }
    fn run(req: &RenderRequest, dir: &Path) -> Result<(), String> {
        let slot = Arc::new(Mutex::new(None));
        let cancel = AtomicBool::new(false);
        let mut log = String::new();
        run_render(req, dir, &cancel, &slot, &|_| {}, &mut log).map_err(|e| format!("{e}\n{log}"))
    }

    /// brightness (0..255) of the frame at `t` seconds
    fn luma_at(path: &str, t: f64) -> u8 {
        let o = Command::new(ffmpeg::ffmpeg()).args(["-v", "error", "-ss", &format!("{t}"), "-i", path, "-frames:v", "1", "-vf", "scale=1:1,format=gray", "-f", "rawvideo", "-"]).output().unwrap();
        *o.stdout.first().unwrap_or(&0)
    }

    #[test]
    fn real_render_reverse_freeze_curve_sound_background_bitrate() {
        if ffmpeg::version().is_none() {
            return;
        }
        let d = std::env::temp_dir().join(format!("vedit-240-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let p = |n: &str| d.join(n).to_string_lossy().into_owned();
        // a video that gets brighter every frame, with a tone
        ff(&["-f", "lavfi", "-i", "color=c=black:size=160x90:rate=25:duration=4,geq=lum='min(250,N*2.5)':cb=128:cr=128",
            "-f", "lavfi", "-i", "sine=frequency=440:duration=4", "-shortest", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", &p("ramp.mp4")]);
        ff(&["-f", "lavfi", "-i", "color=c=0x5b2a86:size=160x90", "-frames:v", "1", &p("bg.png")]);
        // reversed: starts bright, ends dark; sound reversed and cleaned
        let mut r = clip("video", &p("ramp.mp4"), 0, 0.0, 3.0);
        r.reverse = true; r.has_audio = true; r.audio_on = true; r.denoise = 50.0; r.echo = Some(REcho { kind: "hall".into(), mix: 60.0 });
        // a still frame for 1 s (from 2 s in)
        let mut f = clip("video", &p("ramp.mp4"), 0, 3.0, 1.0);
        f.freeze = true; f.in_point = 2.0; f.has_audio = true; f.audio_on = true;
        // speed curve, slow in the middle; then a gap that shows the background
        let mut c = clip("video", &p("ramp.mp4"), 0, 4.0, 2.0);
        c.curve = vec![1.6, 1.6, 1.6, 0.3, 0.3, 1.6, 1.6, 0.6];
        let req = RenderRequest { id: "s240".into(), output: p("o.mp4"), width: 160, height: 90, fps: 25, end: 7.0, bitrate_k: 800,
            background_png: p("bg.png"), clips: vec![r.clone(), f, c],
            metadata: vec![("title".into(), "Jannal Oram".into()), ("artist".into(), "Vijay Ravi".into()), ("comment".into(), "Made with V Edit".into())], ..Default::default() };
        let plan = build_plan(&req).unwrap();
        assert!(plan.graph.contains(",reverse") && plan.graph.contains("areverse") && plan.graph.contains("afftdn") && plan.graph.contains("aecho"), "{}", plan.graph);
        assert!(plan.graph.contains("setpts='(if(lt(T,"), "curve");
        assert!(plan.post.iter().any(|a| a == "800k"), "bitrate");
        run(&req, &d).unwrap();
        let out = p("o.mp4");
        let info = crate::media::probe(&out).unwrap();
        assert!((info.duration - 7.0).abs() < 0.2, "length {}", info.duration);
        let tags = &probe_json(&out)["format"]["tags"];
        assert_eq!(tags["title"], "Jannal Oram", "{tags}");
        assert_eq!(tags["artist"], "Vijay Ravi", "{tags}");
        let (a, b) = (luma_at(&out, 0.1), luma_at(&out, 2.8));
        assert!(a > b + 80, "reversed: start {a} should be much brighter than end {b}");
        let (f1, f2) = (luma_at(&out, 3.1), luma_at(&out, 3.9));
        assert!((f1 as i32 - f2 as i32).abs() < 6, "frozen: {f1} vs {f2}");
        assert!(luma_at(&out, 6.5) > 20, "background shows after the clips");
        // a range export that starts inside the reversed clip keeps the same frames
        let req2 = RenderRequest { id: "s240b".into(), output: p("o2.mp4"), start: 1.0, end: 3.0, clips: vec![r], width: 160, height: 90, fps: 25, ..Default::default() };
        run(&req2, &d).unwrap();
        let (x, y) = (luma_at(&p("o2.mp4"), 0.1) as i32, luma_at(&out, 1.1) as i32);
        assert!((x - y).abs() < 12, "range cut of a reversed clip: {x} vs {y}");
    }

    #[test]
    fn real_render_full_feature_mix() {
        if ffmpeg::version().is_none() {
            eprintln!("ffmpeg not available, skipping");
            return;
        }
        let d = std::env::temp_dir().join(format!("vedit-test-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let p = |n: &str| d.join(n).to_string_lossy().into_owned();
        ff(&["-f", "lavfi", "-i", "testsrc=size=640x360:rate=25:duration=4", "-f", "lavfi", "-i", "sine=frequency=440:duration=4", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", &p("clipA.mp4")]);
        ff(&["-f", "lavfi", "-i", "smptebars=size=640x360:rate=25:duration=3", "-c:v", "libx264", "-pix_fmt", "yuv420p", &p("clipB.mp4")]);
        ff(&["-f", "lavfi", "-i", "color=c=red:size=800x800", "-frames:v", "1", &p("img.png")]);
        ff(&["-f", "lavfi", "-i", "sine=frequency=220:duration=3", &p("song.wav")]);
        ff(&["-f", "lavfi", "-i", "color=c=white@0.9:size=600x120,format=rgba", "-frames:v", "1", &p("lyric.png")]);

        let mut a = clip("video", &p("clipA.mp4"), 0, 0.0, 10.0); // loops 2.5 times
        a.looped = true; a.region = 4.0; a.has_audio = true; a.audio_on = true; a.volume = 0.5;
        a.effect = REffect { brightness: 0.1, contrast: 1.2, saturation: 0.8, blur: 1.0, vignette: true, ..Default::default() };
        let mut b = clip("video", &p("clipB.mp4"), 0, 10.0, 3.0);
        b.transition_in = Some(RTransition { kind: "dissolve".into(), duration: 1.0, frames: String::new(), spot: None });
        b.transition_out = Some(RTransition { kind: "fade".into(), duration: 0.5, frames: String::new(), spot: None });
        let mut im = clip("image", &p("img.png"), 1, 13.0, 3.0);
        im.fit = "contain".into();
        im.transition_in = Some(RTransition { kind: "slide-left".into(), duration: 0.8, frames: String::new(), spot: None });
        let mut s = clip("audio", &p("song.wav"), 0, 0.0, 16.0); // loops the 3s song
        s.looped = true; s.audio_on = true; s.has_audio = true; s.region = 3.0; s.fade_in = 1.0; s.fade_out = 2.0; s.volume = 0.9;
        let ov = ROverlay { path: p("lyric.png"), start: 2.0, end: 6.0, x: 20.0, y: 280.0, fade_in: 0.3, fade_out: 0.3, slide: Some(RSlide { dir: "up".into(), distance: 30.0, duration: 0.4 }), concat: false };

        let req = RenderRequest {
            id: "t1".into(), output: p("out.mp4"), width: 640, height: 360, fps: 25, end: 16.0, global_fade: 0.5,
            clips: vec![a, b, im, s], overlays: vec![ov], ..Default::default()
        };
        run(&req, &d).unwrap_or_else(|e| panic!("{e}"));
        let j = probe_json(&p("out.mp4"));
        let dur: f64 = j["format"]["duration"].as_str().unwrap().parse().unwrap();
        assert!((dur - 16.0).abs() < 0.3, "duration {dur}");
        let types: Vec<&str> = j["streams"].as_array().unwrap().iter().map(|s| s["codec_type"].as_str().unwrap()).collect();
        assert!(types.contains(&"video") && types.contains(&"audio"));
        let v = j["streams"].as_array().unwrap().iter().find(|s| s["codec_type"] == "video").unwrap();
        assert_eq!(v["width"], 640);
        assert_eq!(v["height"], 360);

        // 9:16 short from the middle of the same timeline (range cut inside a loop)
        let mut r2 = req.clone();
        r2.id = "t2".into(); r2.output = p("short.mp4"); r2.width = 360; r2.height = 640; r2.start = 5.0; r2.end = 12.0;
        run(&r2, &d).unwrap_or_else(|e| panic!("{e}"));
        let j2 = probe_json(&p("short.mp4"));
        let dur2: f64 = j2["format"]["duration"].as_str().unwrap().parse().unwrap();
        assert!((dur2 - 7.0).abs() < 0.3, "short duration {dur2}");

        // still frame (thumbnail)
        let mut r3 = req.clone();
        r3.id = "t3".into(); r3.output = p("thumb.png"); r3.still = true; r3.start = 3.0;
        run(&r3, &d).unwrap_or_else(|e| panic!("{e}"));
        assert!(std::fs::metadata(p("thumb.png")).unwrap().len() > 1000);
        if std::env::var("VEDIT_KEEP").is_err() {
            let _ = std::fs::remove_dir_all(&d);
        } else {
            eprintln!("kept {}", d.display());
        }
    }

    #[test]
    fn speed_fit_and_text_frames_are_planned() {
        let mut a = clip("video", "a.mp4", 0, 0.0, 5.0);
        a.speed = 2.0; a.region = 10.0; a.has_audio = true; a.audio_on = true;
        a.fit = "blur".into(); a.zoom = 1.5; a.pan_x = 0.2; a.darkness = 0.3;
        let o = ROverlay { path: "l.ffconcat".into(), start: 1.0, end: 4.0, concat: true, ..Default::default() };
        let req = RenderRequest { width: 1280, height: 720, end: 5.0, output: "o.mp4".into(), clips: vec![a], overlays: vec![o], ..Default::default() };
        let p = build_plan(&req).unwrap();
        assert!(p.graph.contains("trim=start=0:duration=10,setpts=PTS-STARTPTS,setpts=(PTS-STARTPTS)/2"), "{}", p.graph);
        assert!(p.graph.contains("gblur=sigma=30"));
        assert!(p.graph.contains("drawbox=x=0:y=0:w=iw:h=ih:color=black@0.3:t=fill"));
        assert!(p.graph.contains("atempo=2"));
        assert!(p.pre.windows(2).any(|w| w[0] == "-f" && w[1] == "concat"));
        assert!(p.graph.contains("eof_action=repeat"), "text frames must hold their last frame");
        assert_eq!(atempo_chain(4.0), ",atempo=2,atempo=2");
        assert_eq!(atempo_chain(0.25), ",atempo=0.5,atempo=0.5");
        // a range cut in the middle of a fast clip moves the in-point by source seconds
        let mut b = clip("video", "b.mp4", 0, 0.0, 10.0);
        b.speed = 2.0;
        let cut = clip_to_range(&b, 3.0, 8.0).unwrap();
        assert!((cut.in_point - 6.0).abs() < 1e-9);
    }

    #[test]
    fn pip_box_and_volume_points_are_planned() {
        let mut a = clip("video", "a.mp4", 1, 2.0, 4.0);
        a.pip = true; a.box_x = 0.75; a.box_y = 0.25; a.box_w = 0.3;
        let mut s = clip("audio", "s.mp3", 0, 0.0, 10.0);
        s.audio_on = true; s.has_audio = true;
        s.vol_pts = vec![VolPt { t: 2.0, v: 1.0 }, VolPt { t: 4.0, v: 0.2 }];
        let req = RenderRequest { width: 1280, height: 720, end: 10.0, output: "o.mp4".into(), clips: vec![a, s], ..Default::default() };
        let p = build_plan(&req).unwrap();
        assert!(p.graph.contains("scale=384:-2"), "{}", p.graph);
        assert!(p.graph.contains("overlay=x='960-overlay_w/2':y='180-overlay_h/2'"), "{}", p.graph);
        assert!(p.graph.contains("volume='if(lt(t,2),1,if(lt(t,4),1+(0.2-1)*(t-2)/2,0.2))':eval=frame"), "{}", p.graph);
        assert!((envelope_at(&[VolPt { t: 2.0, v: 1.0 }, VolPt { t: 4.0, v: 0.2 }], 3.0) - 0.6).abs() < 1e-9);
        // a range cut keeps the level at the cut
        let mut c = clip("audio", "s.mp3", 0, 0.0, 10.0);
        c.vol_pts = vec![VolPt { t: 2.0, v: 1.0 }, VolPt { t: 4.0, v: 0.2 }];
        let cut = clip_to_range(&c, 3.0, 10.0).unwrap();
        assert!((cut.vol_pts[0].v - 0.6).abs() < 1e-9 && (cut.vol_pts[1].t - 1.0).abs() < 1e-9);
    }

    #[test]
    fn real_render_speed_blur_and_text_frames() {
        if ffmpeg::version().is_none() { return; }
        let d = std::env::temp_dir().join(format!("vedit-test-2-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let p = |n: &str| d.join(n).to_string_lossy().into_owned();
        ff(&["-f", "lavfi", "-i", "testsrc=size=640x480:rate=25:duration=6", "-f", "lavfi", "-i", "sine=frequency=440:duration=6", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", &p("v.mp4")]);
        for (i, c) in ["red", "green", "blue"].iter().enumerate() {
            ff(&["-f", "lavfi", "-i", &format!("color=c={c}@0.8:size=640x100,format=rgba"), "-frames:v", "1", &p(&format!("f{i}.png"))]);
        }
        let list = format!("ffconcat version 1.0\nfile '{}'\nduration 0.5\nfile '{}'\nduration 0.5\nfile '{}'\nduration 1\nfile '{}'\n",
            p("f0.png").replace('\\', "/"), p("f1.png").replace('\\', "/"), p("f2.png").replace('\\', "/"), p("f2.png").replace('\\', "/"));
        std::fs::write(d.join("t.ffconcat"), list).unwrap();
        let mut a = clip("video", &p("v.mp4"), 0, 0.0, 3.0);
        a.speed = 2.0; a.region = 6.0; a.has_audio = true; a.audio_on = true; a.fit = "blur".into(); a.zoom = 1.2; a.darkness = 0.2;
        let mut b = clip("video", &p("v.mp4"), 0, 3.0, 3.0);
        b.speed = 0.5; b.region = 1.5; b.has_audio = true; b.audio_on = true; b.fit = "contain".into(); b.zoom = 1.5; b.pan_y = 0.0;
        b.transition_in = Some(RTransition { kind: "flash".into(), duration: 0.5, frames: String::new(), spot: None });
        b.effect.hue = 90.0;
        b.vol_pts = vec![VolPt { t: 0.0, v: 1.0 }, VolPt { t: 2.0, v: 0.3 }];
        let mut pipc = clip("video", &p("v.mp4"), 1, 1.0, 3.0);
        pipc.pip = true; pipc.box_x = 0.8; pipc.box_y = 0.3; pipc.box_w = 0.3; pipc.region = 3.0;
        pipc.transition_in = Some(RTransition { kind: "slide-left".into(), duration: 0.5, frames: String::new(), spot: None });
        let o = ROverlay { path: p("t.ffconcat"), start: 1.0, end: 3.0, x: 0.0, y: 300.0, concat: true, ..Default::default() };
        let req = RenderRequest { id: "s1".into(), output: p("out.mp4"), width: 640, height: 360, fps: 25, end: 6.0, clips: vec![a, b, pipc], overlays: vec![o], ..Default::default() };
        run(&req, &d).unwrap_or_else(|e| panic!("{e}"));
        let j = probe_json(&p("out.mp4"));
        let dur: f64 = j["format"]["duration"].as_str().unwrap().parse().unwrap();
        assert!((dur - 6.0).abs() < 0.3, "duration {dur}");
        // range that starts inside the text frames
        let mut r2 = req.clone();
        r2.id = "s2".into(); r2.output = p("cut.mp4"); r2.start = 2.0; r2.end = 4.0;
        run(&r2, &d).unwrap_or_else(|e| panic!("{e}"));
        if std::env::var("VEDIT_KEEP").is_err() { let _ = std::fs::remove_dir_all(&d); } else { eprintln!("kept {}", d.display()); }
    }

    /// Renders a request saved by the editor (set VEDIT_E2E_REQ to its JSON file). Skipped otherwise.
    #[test]
    fn e2e_request_from_file() {
        let Ok(path) = std::env::var("VEDIT_E2E_REQ") else { return; };
        let req: RenderRequest = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        let d = std::path::Path::new(&path).parent().unwrap().to_path_buf();
        run(&req, &d).unwrap_or_else(|e| panic!("{e}"));
    }

    #[test]
    fn missing_input_reports_a_clear_error() {
        if ffmpeg::version().is_none() { return; }
        let d = std::env::temp_dir().join(format!("vedit-test-err-{}", std::process::id()));
        let c = clip("video", "/nonexistent/file.mp4", 0, 0.0, 3.0);
        let req = RenderRequest { id: "e1".into(), output: d.join("o.mp4").to_string_lossy().into_owned(), end: 3.0, clips: vec![c], ..Default::default() };
        let e = run(&req, &d).unwrap_err();
        assert!(e.contains("FFmpeg stopped with an error"), "{e}");
        let _ = std::fs::remove_dir_all(&d);
    }
}
