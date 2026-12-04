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
}
impl Default for REffect {
    fn default() -> Self {
        REffect { brightness: 0.0, contrast: 1.0, saturation: 1.0, blur: 0.0, grayscale: false, sepia: false, vignette: false, hue: 0.0 }
    }
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RTransition {
    pub kind: String, // fade | flash | dissolve | slide-left | slide-right | slide-up | slide-down
    pub duration: f64,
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
    pub vol_pts: Vec<VolPt>, // volume points, seconds from the clip start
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
            pip: false, box_x: 0.5, box_y: 0.5, box_w: 0.4, vol_pts: vec![],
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
}
impl Default for RenderRequest {
    fn default() -> Self {
        RenderRequest {
            id: String::new(), name: String::new(), output: String::new(), width: 1920, height: 1080, fps: 30, start: 0.0, end: 0.0,
            encoder: "libx264".into(), crf: 20, audio_bitrate_k: 192, still: false, global_fade: 0.0, clips: vec![], overlays: vec![],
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
    if c.looped && c.region > 0.0 {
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
    match c.fit.as_str() {
        "contain" => format!("fps={fps},{fit_in},pad={w}:{h}:'(ow-iw)*{px}':'(oh-ih)*{py}':color=black,setsar=1", px = n(px), py = n(py)),
        "blur" => format!(
            "fps={fps},split[{tag}a][{tag}b];[{tag}a]scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h},gblur=sigma=30,eq=brightness=-0.08,setsar=1[{tag}bg];\
             [{tag}b]{fit_in},setsar=1[{tag}fg];[{tag}bg][{tag}fg]overlay=x='(W-w)*{px}':y='(H-h)*{py}',setsar=1",
            px = n(px), py = n(py)
        ),
        _ => format!(
            "fps={fps},scale={zw}:{zh}:force_original_aspect_ratio=increase,crop={w}:{h}:'(iw-ow)*{px}':'(ih-oh)*{py}',setsar=1",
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

pub fn encoder_args(enc: &str, crf: u32, still: bool) -> Vec<String> {
    let s = |v: &[&str]| v.iter().map(|x| x.to_string()).collect::<Vec<_>>();
    if still {
        return s(&["-c:v", "png"]);
    }
    let q = crf.to_string();
    match enc {
        "h264_nvenc" => { let mut v = s(&["-c:v", "h264_nvenc", "-preset", "p5", "-rc", "vbr", "-b:v", "0", "-pix_fmt", "yuv420p", "-cq"]); v.push(q); v }
        "h264_qsv" => { let mut v = s(&["-c:v", "h264_qsv", "-pix_fmt", "nv12", "-global_quality"]); v.push(q); v }
        "h264_amf" => { let mut v = s(&["-c:v", "h264_amf", "-quality", "quality", "-rc", "cqp", "-pix_fmt", "yuv420p", "-qp_i"]); v.push(q.clone()); v.push("-qp_p".into()); v.push(q); v }
        _ => { let mut v = s(&["-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-crf"]); v.push(q); v }
    }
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

    // how long a clip must be held past its end so that the next clip can dissolve/slide in over it
    let ext_of = |c: &RClip| -> f64 {
        let end = c.start + c.length;
        for (_, o) in &vids {
            if o.layer == c.layer && (o.start - end).abs() < 0.06 {
                if let Some(t) = &o.transition_in {
                    if t.kind != "fade" && t.duration > 0.01 {
                        return t.duration.min(o.length);
                    }
                }
            }
        }
        0.0
    };

    g.push(format!("color=c=black:s={w}x{h}:r={fps}:d={},format=yuv420p[base]", n(dur)));
    let mut cur = "base".to_string();
    let mut overlay_inputs: Vec<(usize, &ROverlay)> = vec![];

    for (k, (ci, c)) in vids.iter().enumerate() {
        let ext = ext_of(c);
        let norm = if c.pip {
            let bw = (((w as f64) * c.box_w.clamp(0.05, 1.5)) / 2.0).round().max(4.0) as u32 * 2;
            format!("fps={fps},scale={bw}:-2,setsar=1")
        } else {
            norm_chain(w, h, fps, c, &format!("n{k}"))
        };
        let sp = speed_of(c);
        let tempo = if (sp - 1.0).abs() > 1e-4 { format!(",setpts=(PTS-STARTPTS)/{}", n(sp)) } else { String::new() };
        let mut chain;
        if c.kind == "image" {
            let idx = add_input(&mut pre, &mut count, &["-loop".into(), "1".into(), "-framerate".into(), fps.to_string(), "-t".into(), n(c.length + ext + 0.2)], &c.path);
            first_input.insert(*ci, idx);
            chain = format!("[{idx}:v]{norm}");
        } else {
            let region = if c.region > 0.0 { c.region } else { c.length * sp };
            let total = c.length * sp; // source seconds needed
            let single = !c.looped || (total <= region - c.lead + 1e-3);
            if single {
                let idx = add_input(&mut pre, &mut count, &[], &c.path);
                first_input.insert(*ci, idx);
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
                        first_input.insert(*ci, idx);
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
        chain += &effect_chain(&c.effect);
        if c.darkness > 0.005 {
            chain += &format!(",drawbox=x=0:y=0:w=iw:h=ih:color=black@{}:t=fill", n(c.darkness.clamp(0.0, 0.9)));
        }
        if ext > 0.0 {
            chain += &format!(",tpad=stop_mode=clone:stop_duration={}", n(ext));
        }
        let tin = c.transition_in.as_ref().filter(|t| t.duration > 0.01);
        let tout = c.transition_out.as_ref().filter(|t| t.duration > 0.01);
        let alpha = tin.map_or(false, |t| t.kind == "dissolve") || tout.map_or(false, |t| t.kind == "dissolve");
        chain += if alpha { ",format=yuva420p" } else { ",format=yuv420p" };
        let mut xy = ("0".to_string(), "0".to_string());
        if let Some(t) = tin {
            let d = t.duration.min(c.length);
            match t.kind.as_str() {
                "fade" => chain += &format!(",fade=t=in:st=0:d={}:color=black", n(d)),
                "flash" => chain += &format!(",fade=t=in:st=0:d={}:color=white", n(d)),
                "dissolve" => chain += &format!(",fade=t=in:st=0:d={}:alpha=1", n(d)),
                k if k.starts_with("slide-") => {
                    let (dir, dist) = match k { "slide-left" => ("left", w as f64), "slide-right" => ("right", w as f64), "slide-up" => ("up", h as f64), _ => ("down", h as f64) };
                    xy = slide_xy(dir, dist, c.start, d);
                }
                _ => {}
            }
        }
        if let Some(t) = tout {
            let d = t.duration.min(c.length);
            if t.kind == "dissolve" {
                chain += &format!(",fade=t=out:st={}:d={}:alpha=1", n(c.length - d), n(d));
            } else if t.kind == "flash" {
                chain += &format!(",fade=t=out:st={}:d={}:color=white", n(c.length - d), n(d));
            } else {
                chain += &format!(",fade=t=out:st={}:d={}:color=black", n(c.length - d), n(d));
            }
        }
        chain += &format!(",setpts=PTS-STARTPTS+{}/TB[v{k}]", n(c.start));
        g.push(chain);
        let next = format!("b{k}");
        if c.pip {
            // the box is centred on (box_x, box_y)
            let cx = format!("{}-overlay_w/2", n(w as f64 * c.box_x));
            let cy = format!("{}-overlay_h/2", n(h as f64 * c.box_y));
            xy = (if xy.0 == "0" { cx } else { format!("{cx}+{}", xy.0) }, if xy.1 == "0" { cy } else { format!("{cy}+{}", xy.1) });
        }
        g.push(format!(
            "[{cur}][v{k}]overlay=x='{}':y='{}':enable='between(t,{},{})':eof_action=pass[{next}]",
            xy.0, xy.1, n(c.start), n(c.start + c.length + ext)
        ));
        cur = next;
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
            if !usable || c.volume <= 0.001 {
                continue;
            }
            let idx = if c.kind == "audio" { add_input(&mut pre, &mut count, &[], &c.path) } else { match first_input.get(&ci) { Some(i) => *i, None => continue } };
            let sp = speed_of(c);
            let total = c.length * sp;
            let region = if c.region > 0.0 { c.region } else { total };
            let mut chain = format!("[{idx}:a]aformat=sample_rates=48000:channel_layouts=stereo");
            if c.looped && total > region - c.lead + 1e-3 {
                chain += &format!(",atrim=start={}:duration={},asetpts=PTS-STARTPTS,aloop=loop=-1:size={},atrim=start={}:duration={},asetpts=PTS-STARTPTS",
                    n(c.in_point), n(region), (region * 48000.0).ceil() as u64 + 2400, n(c.lead), n(total));
            } else {
                let st = if c.looped { c.in_point + c.lead } else { c.in_point };
                chain += &format!(",atrim=start={}:duration={},asetpts=PTS-STARTPTS", n(st), n(total));
            }
            chain += &atempo_chain(sp);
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
        g.push(format!("{aend}[aout]"));
    }

    let mut post: Vec<String> = vec!["-map".into(), "[vout]".into()];
    if req.still {
        post.extend(["-frames:v".into(), "1".into(), "-an".into()]);
    } else {
        post.extend(["-map".into(), "[aout]".into(), "-t".into(), n(dur)]);
    }
    let enc = if req.encoder == "auto" { "libx264" } else { req.encoder.as_str() };
    post.extend(encoder_args(enc, req.crf, req.still));
    if !req.still {
        post.extend(["-r".into(), fps.to_string(), "-c:a".into(), "aac".into(), "-b:a".into(), format!("{}k", req.audio_bitrate_k), "-ar".into(), "48000".into(), "-ac".into(), "2".into(), "-movflags".into(), "+faststart".into()]);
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
            Err(format!("FFmpeg stopped with an error:\n{}", tail.join("\n")))
        }
    }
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
        c.transition_in = Some(RTransition { kind: "fade".into(), duration: 1.0 });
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
        b.transition_in = Some(RTransition { kind: "dissolve".into(), duration: 1.5 });
        let req = RenderRequest { width: 1280, height: 720, fps: 30, end: 30.0, output: "o.mp4".into(), clips: vec![a, b], ..Default::default() };
        let p = build_plan(&req).unwrap();
        assert_eq!(p.pre.iter().filter(|x| x.as_str() == "a.mp4").count(), 3);
        assert!(p.graph.contains("concat=n=3"));
        assert!(p.graph.contains("tpad=stop_mode=clone:stop_duration=1.5"));
        assert!(p.graph.contains("fade=t=in:st=0:d=1.5:alpha=1"));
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
        b.transition_in = Some(RTransition { kind: "dissolve".into(), duration: 1.0 });
        b.transition_out = Some(RTransition { kind: "fade".into(), duration: 0.5 });
        let mut im = clip("image", &p("img.png"), 1, 13.0, 3.0);
        im.fit = "contain".into();
        im.transition_in = Some(RTransition { kind: "slide-left".into(), duration: 0.8 });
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
        b.transition_in = Some(RTransition { kind: "flash".into(), duration: 0.5 });
        b.effect.hue = 90.0;
        b.vol_pts = vec![VolPt { t: 0.0, v: 1.0 }, VolPt { t: 2.0, v: 0.3 }];
        let mut pipc = clip("video", &p("v.mp4"), 1, 1.0, 3.0);
        pipc.pip = true; pipc.box_x = 0.8; pipc.box_y = 0.3; pipc.box_w = 0.3; pipc.region = 3.0;
        pipc.transition_in = Some(RTransition { kind: "slide-left".into(), duration: 0.5 });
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
