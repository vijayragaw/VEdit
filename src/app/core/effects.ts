/**
 * Effects layer: effects on the timeline for a stretch of time, over all the video below (under the
 * text). The player draws them here; render.rs has the same effects in FFmpeg (fx_chain). Particles and
 * light leaks are drawn here as a 4-second loop of frames that the export repeats.
 */
import { Effect } from './models';

export interface Fx {
  id: string;
  kind: string; // an id from FX, or 'adjust' (adjustment layer)
  start: number;
  end: number;
  strength: number; // 0..1
  on?: boolean;
  effect?: Effect; // adjustment layer: the grade it puts on everything below
}

export interface FxDef { id: string; name: string; desc: string; group: string; loop?: boolean }

export const FX: FxDef[] = [
  { id: 'adjust', name: 'Adjustment layer', group: 'Colour', desc: 'One colour grade (brightness, contrast, colour, blur…) over everything below, for this stretch of time.' },
  { id: 'bw', name: 'Black & white', group: 'Colour', desc: 'Takes the colour out.' },
  { id: 'cycle', name: 'Colour cycle', group: 'Colour', desc: 'Colours slowly turn round the rainbow.' },
  { id: 'vignette', name: 'Dark corners', group: 'Colour', desc: 'Darkens the edges, draws the eye to the middle.' },
  { id: 'dreamy', name: 'Dreamy glow', group: 'Colour', desc: 'A soft glow around the light parts. Romantic songs.' },
  { id: 'shake', name: 'Shake', group: 'Motion', desc: 'The whole picture shakes, like a hand-held camera.' },
  { id: 'pulse', name: 'Zoom pulse (beat)', group: 'Beat', desc: 'A small zoom on every beat of the song.' },
  { id: 'flash', name: 'Beat flash', group: 'Beat', desc: 'A quick white flash on every beat.' },
  { id: 'bright', name: 'Brightness pulse (beat)', group: 'Beat', desc: 'The picture brightens on every beat.' },
  { id: 'glitch', name: 'Glitch', group: 'Retro', desc: 'Now and then the picture jumps and splits into colours.' },
  { id: 'rgb', name: 'RGB split', group: 'Retro', desc: 'Red and blue drift apart a little.' },
  { id: 'vhs', name: 'VHS', group: 'Retro', desc: 'Old video tape: lines, noise, faded colour.' },
  { id: 'grain', name: 'Film grain', group: 'Retro', desc: 'Fine moving grain like film.' },
  { id: 'oldfilm', name: 'Old film', group: 'Retro', desc: 'Brown tint, grain and flicker.' },
  { id: 'pixel', name: 'Pixelate', group: 'Retro', desc: 'Big square pixels.' },
  { id: 'mirror', name: 'Mirror', group: 'Retro', desc: 'The left half mirrored onto the right.' },
  { id: 'letterbox', name: 'Cinema bars', group: 'Retro', desc: 'Black bars at top and bottom, like a film.' },
  { id: 'leaks', name: 'Light leaks', group: 'Overlay', loop: true, desc: 'Warm film light drifting across.' },
  { id: 'snow', name: 'Snow', group: 'Overlay', loop: true, desc: 'Falling snow.' },
  { id: 'petals', name: 'Petals', group: 'Overlay', loop: true, desc: 'Pink petals floating down. Wedding and love songs.' },
  { id: 'hearts', name: 'Hearts', group: 'Overlay', loop: true, desc: 'Little hearts rising.' },
  { id: 'sparkles', name: 'Sparkles', group: 'Overlay', loop: true, desc: 'Twinkling stars.' },
  { id: 'rain', name: 'Rain', group: 'Overlay', loop: true, desc: 'Falling rain.' },
  { id: 'bokeh', name: 'Bokeh lights', group: 'Overlay', loop: true, desc: 'Soft round lights floating.' },
];
export const FX_GROUPS = ['Colour', 'Motion', 'Beat', 'Retro', 'Overlay'];
export const fxDef = (k: string) => FX.find((f) => f.id === k);

/** beat timing for beat effects: period and the time of one beat (timeline seconds) */
export interface BeatGrid { period: number; phase: number }

const LOOP = 4; // seconds: particle and light-leak loops repeat
const cl = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const rnd = (i: number) => { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

/** Particles and light leaks at time t (loops every 4 s), drawn on a transparent canvas. */
export function drawLoopFx(x: CanvasRenderingContext2D, kind: string, t: number, W: number, H: number, k: number) {
  const u = ((t % LOOP) + LOOP) % LOOP / LOOP; // 0..1 through the loop
  const s = Math.min(W, H) / 1080;
  x.save();
  if (kind === 'leaks') {
    const p = u, cx = W * (-0.3 + 1.6 * p), cy = H * (0.3 + 0.2 * Math.sin(p * Math.PI * 2));
    const g = x.createRadialGradient(cx, cy, 0, cx, cy, Math.max(W, H) * 0.7);
    const a = 0.55 * k;
    g.addColorStop(0, `rgba(255,230,170,${a})`); g.addColorStop(0.4, `rgba(255,140,50,${a * 0.7})`); g.addColorStop(1, 'rgba(200,40,20,0)');
    x.fillStyle = g; x.fillRect(0, 0, W, H);
    x.restore(); return;
  }
  const n = kind === 'rain' ? 140 : kind === 'bokeh' ? 22 : kind === 'sparkles' ? 50 : 60;
  for (let i = 0; i < n; i++) {
    const r0 = rnd(i), r1 = rnd(i + 99), r2 = rnd(i + 199);
    // each particle crosses the frame a whole number of times per loop, so the loop is seamless
    const laps = kind === 'rain' ? 3 : kind === 'bokeh' ? 1 : kind === 'sparkles' ? 0 : 1 + (i % 2);
    const prog = (u * laps + r1) % 1;
    let px = r0 * W, py: number;
    if (kind === 'hearts' || kind === 'bokeh') py = H * (1.1 - prog * 1.2); else py = H * (-0.1 + prog * 1.2);
    if (kind === 'snow' || kind === 'petals' || kind === 'hearts') px += Math.sin((u * 2 + r2) * Math.PI * 2) * 30 * s;
    x.globalAlpha = cl(k);
    switch (kind) {
      case 'snow': x.fillStyle = 'rgba(255,255,255,.9)'; x.beginPath(); x.arc(px, py, (2 + r2 * 4) * s, 0, Math.PI * 2); x.fill(); break;
      case 'rain': x.strokeStyle = 'rgba(200,220,255,.55)'; x.lineWidth = 1.5 * s; x.beginPath(); x.moveTo(px, py); x.lineTo(px - 8 * s, py + 40 * s); x.stroke(); break;
      case 'petals': {
        x.save(); x.translate(px, py); x.rotate((u * 2 + r2) * Math.PI * 2 * (i % 2 ? 1 : -1));
        x.fillStyle = `rgba(255,${140 + Math.round(r2 * 60)},${180 + Math.round(r2 * 40)},.9)`;
        x.beginPath(); x.ellipse(0, 0, 10 * s, 5 * s, 0, 0, Math.PI * 2); x.fill(); x.restore(); break;
      }
      case 'hearts': {
        const z = (8 + r2 * 10) * s;
        x.fillStyle = `rgba(255,${60 + Math.round(r2 * 80)},${120 + Math.round(r2 * 60)},.85)`;
        x.beginPath(); x.moveTo(px, py + z * 0.9);
        x.bezierCurveTo(px - z * 1.6, py - z * 0.2, px - z * 0.6, py - z * 1.3, px, py - z * 0.4);
        x.bezierCurveTo(px + z * 0.6, py - z * 1.3, px + z * 1.6, py - z * 0.2, px, py + z * 0.9); x.fill(); break;
      }
      case 'sparkles': {
        const tw = Math.pow(Math.max(0, Math.sin((u * (2 + (i % 3)) + r1) * Math.PI * 2)), 6);
        if (tw < 0.02) break;
        const py2 = r2 * H, z = (6 + r1 * 10) * s * tw;
        x.fillStyle = 'rgba(255,250,220,.95)';
        x.beginPath(); x.moveTo(px, py2 - z); x.lineTo(px + z * 0.25, py2); x.lineTo(px, py2 + z); x.lineTo(px - z * 0.25, py2); x.closePath();
        x.moveTo(px - z, py2); x.lineTo(px, py2 + z * 0.25); x.lineTo(px + z, py2); x.lineTo(px, py2 - z * 0.25); x.closePath(); x.fill(); break;
      }
      case 'bokeh': {
        const z = (30 + r2 * 60) * s;
        const g = x.createRadialGradient(px, py, 0, px, py, z);
        const hue = [`255,210,140`, `255,170,200`, `180,210,255`][i % 3];
        g.addColorStop(0, `rgba(${hue},.35)`); g.addColorStop(0.8, `rgba(${hue},.18)`); g.addColorStop(1, `rgba(${hue},0)`);
        x.fillStyle = g; x.beginPath(); x.arc(px, py, z, 0, Math.PI * 2); x.fill(); break;
      }
    }
  }
  x.restore();
}

/** how strong a beat effect is at t (1 on the beat, falling off quickly) */
export function beatPulse(t: number, g: BeatGrid | null, sharp = 8): number {
  if (!g || g.period <= 0) return 0;
  const ph = (((t - g.phase) / g.period) % 1 + 1) % 1;
  return Math.pow(Math.cos(Math.PI * ph) ** 2, sharp / 2) * (ph < 0.5 ? 1 : 1);
}

let snap: HTMLCanvasElement | null = null;
function copyOf(ctx: CanvasRenderingContext2D): HTMLCanvasElement {
  const { width: W, height: H } = ctx.canvas;
  if (!snap) snap = document.createElement('canvas');
  if (snap.width !== W || snap.height !== H) { snap.width = W; snap.height = H; }
  const s = snap.getContext('2d')!; s.clearRect(0, 0, W, H); s.drawImage(ctx.canvas, 0, 0);
  return snap;
}
let grainC: HTMLCanvasElement[] | null = null;
function grain(i: number): HTMLCanvasElement {
  if (!grainC) {
    grainC = [0, 1, 2, 3].map((k) => {
      const c = document.createElement('canvas'); c.width = c.height = 256;
      const x = c.getContext('2d')!, d = x.createImageData(256, 256);
      for (let j = 0; j < d.data.length; j += 4) { const v = rnd(j + k * 7919) * 255; d.data[j] = d.data[j + 1] = d.data[j + 2] = v; d.data[j + 3] = 255; }
      x.putImageData(d, 0, 0); return c;
    });
  }
  return grainC[i % 4];
}

/** Draws one effect over what is already on the canvas (the video), at timeline time t. */
export function applyFx(ctx: CanvasRenderingContext2D, f: Fx, t: number, W: number, H: number, beat: BeatGrid | null) {
  const k = cl(f.strength ?? 0.6);
  const re = (fn: (src: HTMLCanvasElement) => void) => { const src = copyOf(ctx); ctx.save(); fn(src); ctx.restore(); };
  switch (f.kind) {
    case 'adjust': {
      const e = f.effect; if (!e || e.off) return;
      const fl: string[] = [];
      if (e.brightness) fl.push(`brightness(${1 + e.brightness})`);
      if (e.contrast !== 1) fl.push(`contrast(${e.contrast})`);
      if (e.saturation !== 1) fl.push(`saturate(${e.saturation})`);
      if (e.blur > 0) fl.push(`blur(${e.blur * (W / 1280) * 1.6}px)`);
      if (e.grayscale) fl.push('grayscale(1)');
      if (e.sepia) fl.push('sepia(1)');
      if (e.hue) fl.push(`hue-rotate(${e.hue}deg)`);
      if (fl.length) re((s) => { ctx.filter = fl.join(' '); ctx.drawImage(s, 0, 0); });
      if (e.vignette) vign(ctx, W, H, 0.75);
      return;
    }
    case 'bw': re((s) => { ctx.filter = `grayscale(${k})`; ctx.drawImage(s, 0, 0); }); return;
    case 'cycle': re((s) => { ctx.filter = `hue-rotate(${(t * 60 * k) % 360}deg)`; ctx.drawImage(s, 0, 0); }); return;
    case 'vignette': vign(ctx, W, H, 0.9 * k); return;
    case 'dreamy': re((s) => { ctx.globalCompositeOperation = 'screen'; ctx.globalAlpha = 0.6 * k; ctx.filter = `blur(${W / 90}px)`; ctx.drawImage(s, 0, 0); }); return;
    case 'shake': {
      const a = 0.02 * k, dx = W * a * Math.sin(t * 37), dy = H * a * Math.cos(t * 29);
      re((s) => { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H); ctx.translate(W / 2 + dx, H / 2 + dy); ctx.scale(1.06, 1.06); ctx.drawImage(s, -W / 2, -H / 2); });
      return;
    }
    case 'pulse': {
      const z = 1 + 0.07 * k * beatPulse(t, beat);
      if (z > 1.0005) re((s) => { ctx.translate(W / 2, H / 2); ctx.scale(z, z); ctx.drawImage(s, -W / 2, -H / 2); });
      return;
    }
    case 'flash': {
      // a short white flash at each beat (60 ms, like the export)
      const a = beat && beat.period > 0 && ((((t - beat.phase) % beat.period) + beat.period) % beat.period) < 0.06 ? 0.6 * k : 0;
      if (a > 0.01) { ctx.save(); ctx.fillStyle = `rgba(255,255,255,${a})`; ctx.fillRect(0, 0, W, H); ctx.restore(); }
      return;
    }
    case 'bright': {
      const b = 1 + 0.4 * k * beatPulse(t, beat);
      if (b > 1.003) re((s) => { ctx.filter = `brightness(${b})`; ctx.drawImage(s, 0, 0); });
      return;
    }
    case 'glitch': {
      const on = ((t * 7.3) % 1) < 0.15 * (0.4 + k);
      if (!on) return;
      const dx = W * 0.04 * Math.sin(Math.floor(t * 24) * 12.9898);
      re((s) => {
        ctx.drawImage(s, dx, 0);
        ctx.globalCompositeOperation = 'screen'; ctx.globalAlpha = 0.5; ctx.drawImage(s, dx - W * 0.012, 0);
      });
      return;
    }
    case 'rgb': {
      const o = W * 0.006 * k;
      re((s) => { ctx.globalCompositeOperation = 'screen'; ctx.globalAlpha = 0.35; ctx.drawImage(s, -o, 0); ctx.drawImage(s, o, 0); });
      return;
    }
    case 'vhs': {
      re((s) => { ctx.filter = `saturate(${1 - 0.35 * k}) contrast(1.05)`; ctx.drawImage(s, 0, 0); ctx.filter = 'none'; ctx.globalCompositeOperation = 'screen'; ctx.globalAlpha = 0.25 * k; ctx.drawImage(s, W * 0.004, 0); });
      ctx.save(); ctx.fillStyle = `rgba(0,0,0,${0.22 * k})`; for (let y = 0; y < H; y += 4) ctx.fillRect(0, y, W, 1); ctx.restore();
      grainOver(ctx, t, W, H, 0.12 * k);
      return;
    }
    case 'grain': grainOver(ctx, t, W, H, 0.18 * k); return;
    case 'oldfilm': {
      const fl = 1 + 0.04 * Math.sin(t * 40) * k;
      re((s) => { ctx.filter = `sepia(${0.8 * k}) brightness(${fl})`; ctx.drawImage(s, 0, 0); });
      grainOver(ctx, t, W, H, 0.15 * k);
      vign(ctx, W, H, 0.5 * k);
      return;
    }
    case 'pixel': {
      const n = Math.max(8, Math.round(W / (6 + 30 * k)));
      re((s) => { const m = n / W; ctx.imageSmoothingEnabled = false; const tw = Math.max(2, Math.round(W * m)), th = Math.max(2, Math.round(H * m)); ctx.drawImage(s, 0, 0, W, H, 0, 0, tw, th); ctx.drawImage(ctx.canvas, 0, 0, tw, th, 0, 0, W, H); });
      return;
    }
    case 'mirror': re((s) => { ctx.translate(W, 0); ctx.scale(-1, 1); ctx.drawImage(s, 0, 0, W / 2, H, 0, 0, W / 2, H); }); return;
    case 'letterbox': { const b = H * 0.12 * (0.5 + k * 0.5); ctx.save(); ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, b); ctx.fillRect(0, H - b, W, b); ctx.restore(); return; }
    default:
      if (fxDef(f.kind)?.loop) { ctx.save(); if (f.kind === 'leaks') ctx.globalCompositeOperation = 'screen'; drawLoopFx(ctx, f.kind, t - f.start, W, H, k); ctx.restore(); }
  }
}
function vign(ctx: CanvasRenderingContext2D, W: number, H: number, a: number) {
  const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.7);
  g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, `rgba(0,0,0,${a})`);
  ctx.save(); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H); ctx.restore();
}
function grainOver(ctx: CanvasRenderingContext2D, t: number, W: number, H: number, a: number) {
  ctx.save(); ctx.globalAlpha = a; ctx.globalCompositeOperation = 'overlay';
  const p = ctx.createPattern(grain(Math.floor(t * 24)), 'repeat'); if (p) { ctx.fillStyle = p; ctx.fillRect(0, 0, W, H); }
  ctx.restore();
}

/** Frames of a particle / light-leak loop for the export (transparent PNGs, half size, 15 a second). */
export function loopFrames(kind: string, k: number, W: number, H: number): string[] {
  const w = Math.round(W / 2), h = Math.round(H / 2), n = LOOP * 15;
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d')!;
  const out: string[] = [];
  for (let i = 0; i < n; i++) { x.clearRect(0, 0, w, h); drawLoopFx(x, kind, (i / n) * LOOP, w, h, k); out.push(c.toDataURL('image/png').split(',')[1]); }
  return out;
}
export const LOOP_SECONDS = LOOP;
