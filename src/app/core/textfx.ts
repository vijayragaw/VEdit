/**
 * Text effects: dust, sand, ash, shatter, petals, leaves, sparkles, smoke, fire, ink, water ripple,
 * water drop, typewriter, light sweep, from behind an object, rise from the floor; and two looks
 * that last while the text is on screen (water wave, standing on the floor with a reflection).
 * Drawn on a canvas, so the player and the exported frames (overlay.ts) are the same.
 * No randomness that changes between frames: every particle comes from a fixed seed.
 */

export type TextFxKind =
  | 'dust' | 'sand' | 'ash' | 'shatter' | 'petals' | 'leaves' | 'sparkles' | 'smoke' | 'fire' | 'ink'
  | 'ripple' | 'drop' | 'typewriter' | 'sweep' | 'behind' | 'rise';
export type TextHoldKind = 'wave' | 'floor';

export interface TextFx {
  kind: TextFxKind;
  dur: number; // seconds
  strength: number; // 0..100
  on?: boolean;
  color?: string | null; // particles / glow colour (null = the text's own colours)
  dir?: number; // wind direction in degrees (0 = to the right, 90 = down)
  flower?: 'rose' | 'jasmine' | 'sakura' | 'lotus';
  /** behind: where the object's edge is (% of the width) and which side the text comes out on */
  edge?: number;
  side?: 'left' | 'right';
  /** rise: the floor line (% of the height); missing = just under the text */
  floor?: number | null;
}
export interface TextHold { kind: TextHoldKind; strength: number; on?: boolean; tilt?: number; reflect?: number }

export const TEXT_FX: { v: TextFxKind; l: string; d: string; group: string }[] = [
  { v: 'dust', l: 'Dust', d: 'Breaks into fine dust that blows away (or dust gathers into the text)', group: 'Break apart' },
  { v: 'sand', l: 'Sand', d: 'Heavier grains that fall down', group: 'Break apart' },
  { v: 'ash', l: 'Ash', d: 'Dark flakes that float up', group: 'Break apart' },
  { v: 'shatter', l: 'Shatter', d: 'Breaks into glass pieces', group: 'Break apart' },
  { v: 'petals', l: 'Petals / flowers', d: 'Small flowers form the text, or it turns into petals', group: 'Nature' },
  { v: 'leaves', l: 'Leaves', d: 'Autumn leaves', group: 'Nature' },
  { v: 'sparkles', l: 'Sparkles', d: 'Glowing dots gather into the text', group: 'Nature' },
  { v: 'ripple', l: 'Water ripple', d: 'Wobbles like a reflection in water', group: 'Water' },
  { v: 'drop', l: 'Water drop', d: 'A drop hits and the text spreads out in rings', group: 'Water' },
  { v: 'behind', l: 'From behind an object', d: 'Slides out from behind an edge (person, tree, wall)', group: 'Objects and floor' },
  { v: 'rise', l: 'Rise from the floor', d: 'Comes up out of a floor line', group: 'Objects and floor' },
  { v: 'smoke', l: 'Smoke', d: 'Turns into smoke', group: 'Also' },
  { v: 'fire', l: 'Fire edge', d: 'Burns away with a glowing edge', group: 'Also' },
  { v: 'ink', l: 'Ink spread', d: 'Spreads like ink on paper', group: 'Also' },
  { v: 'typewriter', l: 'Typewriter', d: 'Letters appear one by one', group: 'Also' },
  { v: 'sweep', l: 'Light sweep', d: 'A shine passes over the text', group: 'Also' },
];
export const TEXT_HOLDS: { v: TextHoldKind; l: string; d: string }[] = [
  { v: 'wave', l: 'Underwater wave', d: 'Slowly waves the whole time it is on screen' },
  { v: 'floor', l: 'Standing on the floor', d: 'Lies on the ground at an angle with a soft reflection and shadow' },
];
/** ready-made versions (dust and petals) */
export const TEXT_FX_PRESETS: { name: string; inFx?: Partial<TextFx>; outFx?: Partial<TextFx> }[] = [
  { name: 'Dust away', outFx: { kind: 'dust', dur: 1.4, strength: 70, dir: 0 } },
  { name: 'Dust gathers', inFx: { kind: 'dust', dur: 1.2, strength: 60, dir: 180 } },
  { name: 'Golden dust', inFx: { kind: 'dust', dur: 1.2, strength: 70, dir: 200, color: '#ffd54a' }, outFx: { kind: 'dust', dur: 1.2, strength: 70, dir: -20, color: '#ffd54a' } },
  { name: 'Rose petals', inFx: { kind: 'petals', dur: 1.5, strength: 60, flower: 'rose' }, outFx: { kind: 'petals', dur: 1.5, strength: 60, flower: 'rose', dir: -30 } },
  { name: 'Jasmine', inFx: { kind: 'petals', dur: 1.6, strength: 55, flower: 'jasmine' } },
  { name: 'Cherry blossom wind', outFx: { kind: 'petals', dur: 1.8, strength: 75, flower: 'sakura', dir: -10 } },
];
export const defaultTextFx = (kind: TextFxKind): TextFx => ({
  kind, dur: kind === 'typewriter' ? 1.5 : kind === 'sweep' ? 1 : 1.2, strength: 60, on: true, color: null,
  dir: kind === 'sand' ? 90 : kind === 'ash' || kind === 'smoke' ? -90 : 0, flower: 'rose', edge: 50, side: 'right', floor: null,
});

/** Something to draw: the fully shown text on its own canvas, placed at (x, y) in frame pixels. */
export interface Sprite { c: HTMLCanvasElement; x: number; y: number; w: number; h: number; fs: number; lines: { y: number; x0: number; w: number }[] }

/* ------------------------------ fixed random numbers ------------------------------ */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function hash(s: string) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const ease = (x: number) => 1 - Math.pow(1 - clamp(x), 3);

/* ------------------------------ what is worked out once per text ------------------------------ */
interface Particle { x: number; y: number; col: string; th: number; r1: number; r2: number; r3: number }
interface Prep { key: string; thr: Float32Array; px: ImageData; parts: Map<string, Particle[]>; pieces?: Piece[] }
interface Piece { pts: [number, number][]; cx: number; cy: number; r1: number; r2: number }
const cache = new Map<string, Prep>();

/** threshold of every pixel: when it goes (0..1), along the wind with some noise */
function prep(S: Sprite, fx: TextFx, key: string): Prep {
  const k = key + '|' + fx.kind + '|' + Math.round(fx.dir ?? 0) + '|' + S.w + 'x' + S.h;
  const hit = cache.get(k);
  if (hit) return hit;
  const g = S.c.getContext('2d', { willReadFrequently: true })!;
  const px = g.getImageData(0, 0, S.w, S.h);
  const R = rng(hash(k));
  const thr = new Float32Array(S.w * S.h);
  const a = ((fx.dir ?? 0) * Math.PI) / 180, ux = Math.cos(a), uy = Math.sin(a);
  // noise on a coarse grid, smoothed
  const cell = Math.max(4, Math.round(S.fs / 6)), gw = Math.ceil(S.w / cell) + 2, gh = Math.ceil(S.h / cell) + 2;
  const grid = new Float32Array(gw * gh).map(() => R());
  const noise = (x: number, y: number) => {
    const fx2 = x / cell, fy = y / cell, ix = Math.floor(fx2), iy = Math.floor(fy), tx = fx2 - ix, ty = fy - iy;
    const v = (i: number, j: number) => grid[Math.min(gh - 1, j) * gw + Math.min(gw - 1, i)];
    const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
    return (v(ix, iy) * (1 - sx) + v(ix + 1, iy) * sx) * (1 - sy) + (v(ix, iy + 1) * (1 - sx) + v(ix + 1, iy + 1) * sx) * sy;
  };
  // how far along the wind each pixel is (0..1)
  const c0 = [0, S.w, 0, S.w].map((x, i) => x * ux + (i < 2 ? 0 : S.h) * uy);
  const mn = Math.min(...c0), mx = Math.max(...c0, mn + 1);
  // ink / drop: from seeds or the centre
  const seeds = Array.from({ length: 7 }, () => [R() * S.w, R() * S.h]);
  for (let y = 0; y < S.h; y++) for (let x = 0; x < S.w; x++) {
    let v: number;
    if (fx.kind === 'ink') {
      let d = Infinity; for (const [sx2, sy2] of seeds) d = Math.min(d, Math.hypot(x - sx2, y - sy2));
      v = clamp(d / (Math.max(S.w, S.h) * 0.45)) * 0.75 + noise(x, y) * 0.25;
    } else if (fx.kind === 'drop') {
      v = clamp(Math.hypot(x - S.w / 2, (y - S.h / 2) * 1.6) / (Math.max(S.w, S.h) * 0.55)) * 0.85 + noise(x, y) * 0.15;
    } else if (fx.kind === 'fire') {
      v = (1 - y / S.h) * 0.45 + noise(x, y) * 0.55; // burns from the bottom up
    } else {
      v = ((x * ux + y * uy - mn) / (mx - mn)) * 0.62 + noise(x, y) * 0.38;
    }
    thr[y * S.w + x] = clamp(v);
  }
  const p: Prep = { key: k, thr, px, parts: new Map() };
  if (cache.size > 40) cache.delete(cache.keys().next().value!);
  cache.set(k, p);
  return p;
}

/** particles taken from the text's own pixels (step = how many pixels apart) */
function particles(P: Prep, S: Sprite, step: number, seed: number): Particle[] {
  const k = step + ':' + seed;
  const hit = P.parts.get(k);
  if (hit) return hit;
  const R = rng(seed), out: Particle[] = [], d = P.px.data;
  const st = Math.max(1, Math.round(step));
  for (let y = 0; y < S.h; y += st) for (let x = 0; x < S.w; x += st) {
    const xx = Math.min(S.w - 1, x + Math.floor(R() * st)), yy = Math.min(S.h - 1, y + Math.floor(R() * st)), i = (yy * S.w + xx) * 4;
    if (d[i + 3] < 110) continue;
    out.push({ x: xx, y: yy, col: `rgb(${d[i]},${d[i + 1]},${d[i + 2]})`, th: P.thr[yy * S.w + xx], r1: R(), r2: R(), r3: R() });
    if (out.length > 9000) break;
  }
  P.parts.set(k, out);
  return out;
}

/** The text with the pixels whose threshold is below `cut` taken away (and a glowing edge for fire). */
function remaining(P: Prep, S: Sprite, cut: number, glow: string | null, band = 0.05): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = S.w; c.height = S.h;
  const g = c.getContext('2d')!;
  const im = g.createImageData(S.w, S.h), s = P.px.data, o = im.data, thr = P.thr;
  let gr = 255, gg = 140, gb = 30;
  if (glow) { const m = /^#?([0-9a-f]{6})$/i.exec(glow); if (m) { const n = parseInt(m[1], 16); gr = n >> 16; gg = (n >> 8) & 255; gb = n & 255; } }
  for (let i = 0, j = 0; i < thr.length; i++, j += 4) {
    const t = thr[i];
    if (t < cut || s[j + 3] === 0) continue;
    if (glow && t < cut + band) {
      const k = 1 - (t - cut) / band;
      o[j] = s[j] + (gr - s[j]) * k; o[j + 1] = s[j + 1] + (gg - s[j + 1]) * k; o[j + 2] = s[j + 2] + (gb - s[j + 2]) * k; o[j + 3] = s[j + 3];
    } else { o[j] = s[j]; o[j + 1] = s[j + 1]; o[j + 2] = s[j + 2]; o[j + 3] = s[j + 3]; }
  }
  g.putImageData(im, 0, 0);
  return c;
}

const PETALS: Record<string, string[]> = {
  rose: ['#e0245e', '#c2185b', '#ff4d6d', '#b5172f'], jasmine: ['#ffffff', '#fff8e7', '#f5f0dc'],
  sakura: ['#ffc0d3', '#ffb7c5', '#ffd6e0', '#f8a5c2'], lotus: ['#ff8fb1', '#ffc2d4', '#f06292'],
};
const LEAVES = ['#d35400', '#e67e22', '#c0392b', '#f1c40f', '#a0522d'];

function petal(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, rot: number, col: string, leaf: boolean) {
  ctx.save();
  ctx.translate(x, y); ctx.rotate(rot);
  ctx.fillStyle = col;
  ctx.beginPath();
  if (leaf) { ctx.moveTo(-r, 0); ctx.quadraticCurveTo(0, -r * 0.7, r, 0); ctx.quadraticCurveTo(0, r * 0.7, -r, 0); }
  else { ctx.ellipse(0, 0, r, r * 0.55, 0, 0, Math.PI * 2); }
  ctx.fill();
  if (!leaf) { ctx.fillStyle = 'rgba(255,255,255,.25)'; ctx.beginPath(); ctx.ellipse(-r * 0.25, -r * 0.1, r * 0.4, r * 0.18, 0, 0, Math.PI * 2); ctx.fill(); }
  ctx.restore();
}

/**
 * Draws the text with an effect at progress p (0..1). `going` = the text is leaving (exit), else it
 * is arriving. `now` is the clip time in seconds (for effects that keep moving).
 */
export function drawTextFx(ctx: CanvasRenderingContext2D, S: Sprite, fx: TextFx, p: number, going: boolean, key: string, W: number, H: number, now: number) {
  const k = fx.kind, str = clamp((fx.strength ?? 60) / 100, 0.05, 1);
  // q = how far the text has gone (0 = all there, 1 = gone); arriving runs it backwards
  const q = going ? clamp(p) : 1 - clamp(p);
  const a = ((fx.dir ?? 0) * Math.PI) / 180, wx = Math.cos(a), wy = Math.sin(a);
  const seed = hash(key + k);
  switch (k) {
    case 'dust': case 'sand': case 'ash': case 'petals': case 'leaves': case 'sparkles': case 'smoke': case 'fire': {
      const P = prep(S, fx, key);
      const cut = q * 1.25;
      // the text that is still there
      if (cut < 1.05) ctx.drawImage(remaining(P, S, cut, k === 'fire' ? fx.color ?? '#ff8a1e' : k === 'sparkles' ? fx.color ?? '#fff3b0' : null, k === 'fire' ? 0.07 : 0.03), S.x, S.y);
      const step = k === 'petals' || k === 'leaves' ? S.fs / (2.5 + str * 3) : k === 'smoke' ? S.fs / 3 : k === 'sparkles' ? S.fs / (3 + str * 4) : Math.max(1.5, S.fs / (12 + str * 22));
      const parts = particles(P, S, step, seed);
      const dist = S.fs * (1.5 + str * 4);
      for (const pt of parts) {
        const age = clamp((cut - pt.th) / 0.55);
        if (age <= 0 || age >= 1) continue;
        const e = ease(age);
        let x = S.x + pt.x, y = S.y + pt.y, al = 1 - age, sz = Math.max(1, S.fs / 30);
        const turb = Math.sin(pt.r1 * 20 + age * 6) * S.fs * 0.25 * age;
        if (k === 'sand') { x += wx * dist * 0.3 * e + turb * 0.3; y += (age * age) * S.fs * 3 * (0.6 + pt.r2); sz *= 1.3; }
        else if (k === 'ash') { x += wx * dist * 0.4 * e + turb; y -= e * dist * (0.4 + pt.r2 * 0.6); sz *= 1.6; }
        else if (k === 'smoke') { x += turb * 2 + wx * dist * 0.2 * e; y -= e * dist * 0.7 * (0.5 + pt.r2); sz = S.fs * (0.25 + age * 0.9); al *= 0.22; }
        else { x += (wx * dist * e + turb) * (0.5 + pt.r2); y += (wy * dist * e + turb * (pt.r3 - 0.5) * 2) * (0.5 + pt.r2); }
        ctx.globalAlpha = al;
        if (k === 'petals' || k === 'leaves') {
          const cols = k === 'leaves' ? LEAVES : PETALS[fx.flower ?? 'rose'] ?? PETALS['rose'];
          petal(ctx, x, y, S.fs * (0.08 + 0.06 * pt.r3), pt.r1 * 6 + age * 5 * (pt.r2 - 0.5), cols[Math.floor(pt.r3 * cols.length)], k === 'leaves');
        } else if (k === 'smoke') {
          const g = ctx.createRadialGradient(x, y, 0, x, y, sz);
          g.addColorStop(0, fx.color ?? 'rgba(200,200,200,1)'); g.addColorStop(1, 'rgba(200,200,200,0)');
          ctx.fillStyle = g; ctx.fillRect(x - sz, y - sz, sz * 2, sz * 2);
        } else if (k === 'sparkles') {
          const tw = 0.5 + 0.5 * Math.sin(now * 12 + pt.r1 * 30);
          ctx.fillStyle = fx.color ?? '#fff3b0';
          ctx.shadowColor = fx.color ?? '#ffd54a'; ctx.shadowBlur = sz * 6;
          ctx.beginPath(); ctx.arc(x, y, sz * (0.8 + tw), 0, Math.PI * 2); ctx.fill();
          ctx.shadowBlur = 0;
        } else {
          ctx.fillStyle = k === 'ash' ? fx.color ?? '#3a3a3a' : k === 'fire' ? (pt.r3 > 0.5 ? '#ffb347' : '#ff5a1f') : fx.color ?? pt.col;
          ctx.fillRect(x, y, sz, sz);
        }
      }
      ctx.globalAlpha = 1;
      return;
    }
    case 'ink': case 'drop': {
      const P = prep(S, fx, key);
      ctx.drawImage(remaining(P, S, 1 - (1 - q) * 1.05, null), S.x, S.y);
      if (k === 'drop' && q > 0.02 && q < 0.98) {
        const r0 = Math.max(S.w, S.h) * 0.55 * (1 - q);
        ctx.strokeStyle = fx.color ?? 'rgba(200,235,255,.8)';
        for (let i = 0; i < 3; i++) {
          const r = r0 * (1 - i * 0.22);
          if (r <= 0) continue;
          ctx.globalAlpha = (1 - i * 0.3) * (1 - (1 - q)) * 0.9;
          ctx.lineWidth = Math.max(1, S.fs / 25);
          ctx.beginPath(); ctx.ellipse(S.x + S.w / 2, S.y + S.h / 2, r, r / 1.6, 0, 0, Math.PI * 2); ctx.stroke();
        }
        ctx.globalAlpha = 1;
      }
      return;
    }
    case 'ripple': {
      const amp = S.fs * 0.35 * str * q, rows = Math.max(1, Math.round(S.fs / 30));
      ctx.globalAlpha = 1 - q;
      for (let y = 0; y < S.h; y += rows) {
        const dx = Math.sin(y / (S.fs * 0.12) + now * 7) * amp;
        ctx.drawImage(S.c, 0, y, S.w, rows, S.x + dx, S.y + y, S.w, rows);
      }
      ctx.globalAlpha = 1;
      return;
    }
    case 'shatter': {
      const P = prep(S, fx, key);
      if (!P.pieces) {
        const R = rng(seed), cols = 9, rws = 3, pts: [number, number][][] = [];
        const gx = (i: number, j: number): [number, number] => [ (i / cols) * S.w + (i > 0 && i < cols ? (R() - 0.5) * S.w / cols * 0.6 : 0), (j / rws) * S.h + (j > 0 && j < rws ? (R() - 0.5) * S.h / rws * 0.6 : 0)];
        const grid: [number, number][][] = [];
        for (let i = 0; i <= cols; i++) { grid.push([]); for (let j = 0; j <= rws; j++) grid[i].push(gx(i, j)); }
        for (let i = 0; i < cols; i++) for (let j = 0; j < rws; j++) {
          const A = grid[i][j], B = grid[i + 1][j], C = grid[i + 1][j + 1], D = grid[i][j + 1];
          if (R() > 0.5) { pts.push([A, B, C]); pts.push([A, C, D]); } else { pts.push([A, B, D]); pts.push([B, C, D]); }
        }
        P.pieces = pts.map((t) => ({ pts: t, cx: (t[0][0] + t[1][0] + t[2][0]) / 3, cy: (t[0][1] + t[1][1] + t[2][1]) / 3, r1: R(), r2: R() }));
      }
      const e = ease(q);
      for (const pc of P.pieces) {
        const dx = (pc.cx - S.w / 2) / S.w, dy = (pc.cy - S.h / 2) / S.h;
        const ox = (dx * S.fs * 6 + wx * S.fs * 3 * pc.r1) * e * (0.5 + str), oy = (dy * S.fs * 4 + q * q * S.fs * 5 * pc.r2) * e * (0.5 + str);
        ctx.save();
        ctx.globalAlpha = 1 - clamp(q * 1.2 - 0.2);
        ctx.translate(S.x + pc.cx + ox, S.y + pc.cy + oy);
        ctx.rotate((pc.r1 - 0.5) * 6 * e);
        ctx.beginPath();
        pc.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x - pc.cx, y - pc.cy) : ctx.moveTo(x - pc.cx, y - pc.cy)));
        ctx.closePath(); ctx.clip();
        ctx.drawImage(S.c, -pc.cx, -pc.cy);
        ctx.restore();
      }
      return;
    }
    case 'typewriter': {
      // letters one by one, line after line, with a cursor
      const total = S.lines.reduce((s, l) => s + l.w, 0) || S.w;
      let left = (1 - q) * total;
      const cw = S.fs * 0.55;
      left = Math.floor(left / cw) * cw;
      for (const l of S.lines) {
        const show = Math.min(l.w, left);
        left -= l.w;
        if (show <= 0) break;
        ctx.save();
        ctx.beginPath(); ctx.rect(S.x + l.x0 - S.fs * 0.2, S.y + l.y - S.fs * 0.8, show + S.fs * 0.2, S.fs * 1.6); ctx.clip();
        ctx.drawImage(S.c, S.x, S.y);
        ctx.restore();
        if (left < 0 && q > 0 && q < 1 && Math.floor(now * 2) % 2 === 0) {
          ctx.fillStyle = fx.color ?? '#ffffff';
          ctx.fillRect(S.x + l.x0 + show + S.fs * 0.05, S.y + l.y - S.fs * 0.5, Math.max(2, S.fs * 0.06), S.fs);
        }
      }
      return;
    }
    case 'sweep': {
      const tmp = document.createElement('canvas'); tmp.width = S.w; tmp.height = S.h;
      const g = tmp.getContext('2d')!;
      g.drawImage(S.c, 0, 0);
      g.globalCompositeOperation = 'source-atop';
      const pos = (1 - q) * (S.w + S.h) * 1.2 - S.h;
      const gr = g.createLinearGradient(pos, 0, pos + S.h, S.h);
      gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.5, fx.color ?? 'rgba(255,255,255,.95)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.fillRect(0, 0, S.w, S.h);
      ctx.globalAlpha = going ? 1 - q : clamp((1 - q) * 3);
      ctx.drawImage(tmp, S.x, S.y);
      ctx.globalAlpha = 1;
      return;
    }
    case 'behind': {
      // an object's edge at `edge` % of the width; the text is hidden on the far side of it
      const ex = ((fx.edge ?? 50) / 100) * W, right = (fx.side ?? 'right') === 'right';
      const travel = right ? S.x + S.w - ex : ex - S.x;
      const off = Math.max(0, travel) * ease(q) * (right ? -1 : 1);
      ctx.save();
      ctx.beginPath();
      if (right) ctx.rect(ex, -H, W * 3, H * 3); else ctx.rect(-W * 2, -H, ex + W * 2, H * 3);
      ctx.clip();
      ctx.drawImage(S.c, S.x + off, S.y);
      ctx.restore();
      return;
    }
    case 'rise': {
      const fy = fx.floor != null ? (fx.floor / 100) * H : S.y + S.h - S.fs * 0.15;
      const off = (fy - S.y + S.fs * 0.1) * ease(q);
      ctx.save();
      ctx.beginPath(); ctx.rect(-W, -H, W * 3, fy + H); ctx.clip();
      ctx.drawImage(S.c, S.x, S.y + off);
      ctx.restore();
      return;
    }
  }
}

/** Looks that last the whole time: an underwater wave, or standing on the floor with a reflection. */
export function drawTextHold(ctx: CanvasRenderingContext2D, S: Sprite, h: TextHold, now: number) {
  const str = clamp((h.strength ?? 50) / 100, 0.05, 1);
  if (h.kind === 'wave') {
    const rows = Math.max(1, Math.round(S.fs / 40)), amp = S.fs * 0.12 * str;
    for (let y = 0; y < S.h; y += rows) {
      const dx = Math.sin(y / (S.fs * 0.25) + now * 2.2) * amp;
      const dy = Math.sin(y / (S.fs * 0.5) + now * 1.4) * amp * 0.3;
      ctx.drawImage(S.c, 0, y, S.w, rows, S.x + dx, S.y + y + dy, S.w, rows);
    }
    return;
  }
  // floor: narrower at the top (lying back), soft shadow, reflection under it
  const tilt = clamp((h.tilt ?? 40) / 100, 0, 0.8) * str * 1.2;
  const rows = Math.max(1, Math.round(S.fs / 45));
  const base = S.y + S.h - S.fs * 0.15;
  const row = (y: number) => 1 - tilt * (1 - y / S.h);
  ctx.save();
  const sh = ctx.createRadialGradient(S.x + S.w / 2, base, 0, S.x + S.w / 2, base, S.w * 0.55);
  sh.addColorStop(0, 'rgba(0,0,0,.45)'); sh.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = sh;
  ctx.save(); ctx.translate(S.x + S.w / 2, base); ctx.scale(1, 0.12); ctx.translate(-(S.x + S.w / 2), -base);
  ctx.fillRect(S.x - S.w * 0.1, base - S.w * 0.55, S.w * 1.2, S.w * 1.1); ctx.restore();
  // reflection
  const refl = clamp((h.reflect ?? 35) / 100);
  if (refl > 0.01) {
    for (let y = 0; y < S.h; y += rows) {
      const k = row(y), dw = S.w * k, a = refl * (y / S.h) * (y / S.h);
      if (a < 0.01) continue;
      ctx.globalAlpha = a;
      ctx.drawImage(S.c, 0, y, S.w, rows, S.x + (S.w - dw) / 2, base + (base - (S.y + y)) - rows, dw, rows);
    }
  }
  ctx.globalAlpha = 1;
  for (let y = 0; y < S.h; y += rows) {
    const k = row(y), dw = S.w * k;
    ctx.drawImage(S.c, 0, y, S.w, rows, S.x + (S.w - dw) / 2, S.y + y, dw, rows);
  }
  ctx.restore();
}
