/**
 * Every transition between two clips: name, group, help text and how the player draws it.
 * The export uses the same ids (render.rs maps each one to FFmpeg's own cross-fade or a short filter chain).
 * In both, clip A keeps playing under the transition (no frozen frame) while clip B comes in.
 */
import { defaultSpot, drawSpot } from './spot';
export type Src = CanvasImageSource | null;
export type Draw = (x: CanvasRenderingContext2D, A: Src, B: Src, p: number, W: number, H: number) => void;

export interface TransDef {
  id: string;
  name: string;
  group: string;
  desc: string;
  draw: Draw;
  /** the export needs frames drawn here: a moving shape mask, or a light leak */
  frames?: 'mask' | 'leak';
  seamless?: boolean;
}

export const TGROUPS = ['Seamless', 'Soft', 'Light', 'Slide and push', 'Wipe', 'Shape', 'Effect'];

const cl = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = (q: number) => { q = cl(q); return q * q * (3 - 2 * q); };
const smoother = (q: number) => { q = cl(q); return q * q * q * (q * (q * 6 - 15) + 10); };
const bump = (p: number) => Math.sin(Math.PI * cl(p));

function img(x: CanvasRenderingContext2D, s: Src, W: number, H: number, a = 1) {
  if (a <= 0.001) return;
  x.globalAlpha = a;
  if (s) x.drawImage(s, 0, 0, W, H); else { x.fillStyle = '#000'; x.fillRect(0, 0, W, H); }
  x.globalAlpha = 1;
}
function fill(x: CanvasRenderingContext2D, c: string, a: number, W: number, H: number) {
  if (a <= 0.001) return;
  x.globalAlpha = cl(a); x.fillStyle = c; x.fillRect(0, 0, W, H); x.globalAlpha = 1;
}
/** draws src through a clip path */
function clipped(x: CanvasRenderingContext2D, s: Src, W: number, H: number, path: (x: CanvasRenderingContext2D) => void) {
  x.save(); x.beginPath(); path(x); x.clip(); img(x, s, W, H); x.restore();
}
/** draws src moved / scaled / turned about the centre */
function moved(x: CanvasRenderingContext2D, s: Src, W: number, H: number, dx: number, dy: number, z = 1, rot = 0, a = 1) {
  x.save(); x.translate(W / 2 + dx, H / 2 + dy); if (rot) x.rotate(rot); x.scale(z, z); x.translate(-W / 2, -H / 2); img(x, s, W, H, a); x.restore();
}
let tmp: HTMLCanvasElement | null = null;
function scratch(W: number, H: number): CanvasRenderingContext2D {
  if (!tmp) tmp = document.createElement('canvas');
  if (tmp.width !== W || tmp.height !== H) { tmp.width = W; tmp.height = H; }
  const c = tmp.getContext('2d')!; c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = 1; c.globalCompositeOperation = 'source-over'; c.filter = 'none'; c.clearRect(0, 0, W, H);
  return c;
}
/** B shown through a soft edge that moves along (dx, dy) */
function softWipe(x: CanvasRenderingContext2D, A: Src, B: Src, p: number, W: number, H: number, dir: 'l' | 'r' | 'u' | 'd', soft = 0.25) {
  img(x, A, W, H);
  const s = scratch(W, H); img(s, B, W, H);
  const horiz = dir === 'l' || dir === 'r';
  const L = horiz ? W : H;
  const pos = (-soft + p * (1 + soft)) * L;
  const g = horiz ? s.createLinearGradient(dir === 'l' ? W : 0, 0, dir === 'l' ? 0 : W, 0) : s.createLinearGradient(0, dir === 'u' ? H : 0, 0, dir === 'u' ? 0 : H);
  const a = cl(pos / L), b = cl((pos + soft * L) / L);
  g.addColorStop(0, '#000'); g.addColorStop(a, '#000'); g.addColorStop(b, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0)');
  s.globalCompositeOperation = 'destination-in'; s.fillStyle = g; s.fillRect(0, 0, W, H);
  x.drawImage(s.canvas, 0, 0);
}

/* ---------------- shapes used for the shape transitions (player clip path and export mask frames) */
export function shapePath(x: CanvasRenderingContext2D, kind: string, p: number, W: number, H: number) {
  const cx = W / 2, cy = H / 2, R = Math.hypot(W, H) * 0.62 * smooth(p);
  if (kind === 'diamond') {
    x.moveTo(cx, cy - R * 1.15); x.lineTo(cx + R * 1.15, cy); x.lineTo(cx, cy + R * 1.15); x.lineTo(cx - R * 1.15, cy); x.closePath();
  } else if (kind === 'star') {
    for (let i = 0; i < 10; i++) {
      const r = (i % 2 ? 0.45 : 1) * R * 1.5, a = -Math.PI / 2 + (i * Math.PI) / 5;
      if (i) x.lineTo(cx + r * Math.cos(a), cy + r * Math.sin(a)); else x.moveTo(cx + r * Math.cos(a), cy + r * Math.sin(a));
    }
    x.closePath();
  } else {
    // heart
    const s = R * 1.35;
    x.moveTo(cx, cy + s * 0.75);
    x.bezierCurveTo(cx - s * 1.25, cy - s * 0.05, cx - s * 0.6, cy - s * 0.95, cx, cy - s * 0.38);
    x.bezierCurveTo(cx + s * 0.6, cy - s * 0.95, cx + s * 1.25, cy - s * 0.05, cx, cy + s * 0.75);
    x.closePath();
  }
}
/** a warm or cool light leak sweeping across, strongest in the middle of the transition */
export function leakLayer(x: CanvasRenderingContext2D, p: number, W: number, H: number, warm: boolean) {
  const k = bump(p);
  if (k < 0.01) return;
  const cx = W * (-0.2 + 1.4 * p), cy = H * (0.25 + 0.3 * p);
  const g = x.createRadialGradient(cx, cy, 0, cx, cy, Math.max(W, H) * 0.75);
  const c = warm ? ['255,236,180', '255,150,60', '200,40,20'] : ['225,245,255', '120,190,255', '90,60,220'];
  g.addColorStop(0, `rgba(${c[0]},${0.95 * k})`); g.addColorStop(0.35, `rgba(${c[1]},${0.7 * k})`); g.addColorStop(0.75, `rgba(${c[2]},${0.25 * k})`); g.addColorStop(1, `rgba(${c[2]},0)`);
  x.save(); x.globalCompositeOperation = 'screen'; x.fillStyle = g; x.fillRect(0, 0, W, H); x.restore();
}

const cross = (q: number): Draw => (x, A, B, p, W, H) => { img(x, A, W, H); img(x, B, W, H, q === 1 ? p : smooth(p)); };
const through = (c: string): Draw => (x, A, B, p, W, H) => {
  if (p < 0.5) { img(x, A, W, H); fill(x, c, p * 2, W, H); } else { img(x, B, W, H); fill(x, c, (1 - p) * 2, W, H); }
};
const push = (dx: number, dy: number): Draw => (x, A, B, p, W, H) => {
  const e = smooth(p); fill(x, '#000', 1, W, H);
  moved(x, A, W, H, -dx * W * e, -dy * H * e); moved(x, B, W, H, dx * W * (1 - e), dy * H * (1 - e));
};
const cover = (dx: number, dy: number): Draw => (x, A, B, p, W, H) => { const e = smooth(p); img(x, A, W, H); moved(x, B, W, H, dx * W * (1 - e), dy * H * (1 - e)); };
const reveal = (dx: number, dy: number): Draw => (x, A, B, p, W, H) => { const e = smooth(p); img(x, B, W, H); moved(x, A, W, H, -dx * W * e, -dy * H * e); };
const wipe = (dir: 'l' | 'r' | 'u' | 'd'): Draw => (x, A, B, p, W, H) => {
  img(x, A, W, H);
  clipped(x, B, W, H, (c) => {
    if (dir === 'l') c.rect(W * (1 - p), 0, W * p, H); else if (dir === 'r') c.rect(0, 0, W * p, H);
    else if (dir === 'u') c.rect(0, H * (1 - p), W, H * p); else c.rect(0, 0, W, H * p);
  });
};
const diag = (corner: 'tl' | 'br'): Draw => (x, A, B, p, W, H) => {
  img(x, A, W, H);
  const k = p * 2;
  clipped(x, B, W, H, (c) => {
    if (corner === 'tl') { c.moveTo(0, 0); c.lineTo(W * k, 0); c.lineTo(0, H * k); }
    else { c.moveTo(W, H); c.lineTo(W - W * k, H); c.lineTo(W, H - H * k); }
    c.closePath();
  });
};
const whip = (dx: number, dy: number): Draw => (x, A, B, p, W, H) => {
  const e = smoother(p), blur = bump(p) * (dx ? W : H) * 0.035;
  fill(x, '#000', 1, W, H);
  x.save(); if (blur > 0.5) x.filter = `blur(${blur.toFixed(1)}px)`;
  moved(x, A, W, H, -dx * W * e, -dy * H * e); moved(x, B, W, H, dx * W * (1 - e), dy * H * (1 - e));
  x.restore();
};
const shapeIn = (kind: string): Draw => (x, A, B, p, W, H) => { img(x, A, W, H); clipped(x, B, W, H, (c) => shapePath(c, kind, p, W, H)); };

export const TRANSITIONS: TransDef[] = [
  /* ---- into a spot: the player draws these with drawSpot (spot.ts), which needs the spot */
  { id: 'spot-zoom', name: 'Into the spot (eye…)', group: 'Seamless', seamless: true, frames: 'mask', desc: 'Pick a spot like an eye: the camera dives into it and the next clip opens out from inside.',
    draw: (x, A, B, p, W, H) => drawSpot(x, 'spot-zoom', defaultSpot(), A, B, p, W, H) },
  { id: 'spot-reveal', name: 'Shape reveal', group: 'Seamless', seamless: true, frames: 'mask', desc: 'The next clip shows through a shape (eye, door, window, heart, keyhole), then opens up.',
    draw: (x, A, B, p, W, H) => drawSpot(x, 'spot-reveal', defaultSpot(), A, B, p, W, H) },
  { id: 'match-cut', name: 'Match cut', group: 'Seamless', seamless: true, desc: 'Pick a spot on both clips (eye → moon): they line up and one turns into the other while zooming.',
    draw: (x, A, B, p, W, H) => drawSpot(x, 'match-cut', defaultSpot(), A, B, p, W, H) },
  /* ---- seamless: both clips move together */
  { id: 'zoom-thru', name: 'Zoom through', group: 'Seamless', seamless: true, desc: 'The camera pushes into this clip and comes out of the next one.',
    draw: (x, A, B, p, W, H) => { const q = cl((p - 0.4) / 0.2); moved(x, A, W, H, 0, 0, 1 + 2 * p * p); if (q > 0) moved(x, B, W, H, 0, 0, 1 + 2 * (1 - p) * (1 - p), 0, q); } },
  { id: 'whip-left', name: 'Whip pan left', group: 'Seamless', seamless: true, desc: 'A fast blurred camera swing to the left, straight into the next clip.', draw: whip(1, 0) },
  { id: 'whip-right', name: 'Whip pan right', group: 'Seamless', seamless: true, desc: 'A fast blurred camera swing to the right.', draw: whip(-1, 0) },
  { id: 'whip-up', name: 'Whip pan up', group: 'Seamless', seamless: true, desc: 'A fast blurred camera swing upwards.', draw: whip(0, 1) },
  { id: 'whip-down', name: 'Whip pan down', group: 'Seamless', seamless: true, desc: 'A fast blurred camera swing downwards.', draw: whip(0, -1) },
  { id: 'spin', name: 'Spin through', group: 'Seamless', seamless: true, desc: 'This clip spins away while the next one spins into place.',
    draw: (x, A, B, p, W, H) => { const e = smooth(p), q = cl((p - 0.4) / 0.2); fill(x, '#000', 1, W, H); moved(x, A, W, H, 0, 0, 1 + 0.6 * e, Math.PI * e); if (q > 0) moved(x, B, W, H, 0, 0, 1.6 - 0.6 * e, -Math.PI * (1 - e), q); } },
  { id: 'blur', name: 'Blur through', group: 'Seamless', seamless: true, desc: 'This clip goes soft and out of focus, the next one comes into focus.',
    draw: (x, A, B, p, W, H) => { const r = bump(p) * W * 0.03; x.save(); if (r > 0.5) x.filter = `blur(${r.toFixed(1)}px)`; img(x, A, W, H); img(x, B, W, H, cl((p - 0.4) / 0.2)); x.restore(); } },
  { id: 'shake', name: 'Shake cut', group: 'Seamless', seamless: true, desc: 'A camera shake that cuts on the beat. Good for a beat drop.',
    draw: (x, A, B, p, W, H) => { const k = bump(p), t = p * 2; const dx = W * 0.035 * Math.sin(t * 75) * k, dy = H * 0.035 * Math.cos(t * 61) * k; moved(x, p < 0.5 ? A : B, W, H, dx, dy, 1.12); } },
  { id: 'glitch', name: 'Glitch cut', group: 'Seamless', seamless: true, desc: 'Digital glitch: the picture jumps and splits into colours, then cuts.',
    draw: (x, A, B, p, W, H) => {
      const k = bump(p), s = p < 0.5 ? A : B, step = Math.floor(p * 24);
      moved(x, s, W, H, W * 0.05 * Math.sin(step * 12.9898) * k, 0, 1.12);
      if (p > 0.3 && p < 0.7) { x.save(); x.globalCompositeOperation = 'screen'; x.globalAlpha = 0.5; moved(x, s, W, H, -W * 0.012, 0, 1.12); x.restore(); }
    } },
  { id: 'push-left', name: 'Push left', group: 'Seamless', seamless: true, desc: 'The next clip pushes this one out to the left; both keep playing.', draw: push(1, 0) },

  /* ---- soft */
  { id: 'cross', name: 'Cross dissolve', group: 'Soft', desc: 'This clip slowly turns into the next. The classic.', draw: cross(1) },
  { id: 'film', name: 'Film dissolve', group: 'Soft', desc: 'A softer, film-like dissolve that eases in and out.', draw: cross(2) },
  { id: 'black', name: 'Fade through black', group: 'Soft', desc: 'Fades down to black, then up into the next clip.', draw: through('#000') },
  { id: 'white', name: 'Dip to white', group: 'Soft', desc: 'Fades up to white, then into the next clip. Nice on a beat.', draw: through('#fff') },
  { id: 'grey', name: 'Fade through grey', group: 'Soft', desc: 'Colour drains to grey, then the next clip fades in.',
    draw: (x, A, B, p, W, H) => { x.save(); x.filter = `grayscale(${bump(p).toFixed(2)})`; img(x, A, W, H); img(x, B, W, H, p); x.restore(); } },
  { id: 'quick', name: 'Quick fade', group: 'Soft', desc: 'A dissolve that happens mostly at the start.', draw: (x, A, B, p, W, H) => { img(x, A, W, H); img(x, B, W, H, Math.sqrt(p)); } },
  { id: 'dither', name: 'Dot dissolve', group: 'Soft', desc: 'The next clip appears dot by dot.',
    draw: (x, A, B, p, W, H) => { img(x, A, W, H); const s = scratch(W, H); img(s, B, W, H); s.globalCompositeOperation = 'destination-in'; s.fillStyle = dots(p); s.fillRect(0, 0, W, H); x.drawImage(s.canvas, 0, 0); } },

  /* ---- light */
  { id: 'luma', name: 'Luma fade', group: 'Light', desc: 'The next clip shows through the brightest parts first.', draw: cross(2) },
  { id: 'flash', name: 'Flash', group: 'Light', desc: 'A quick white flash at the cut.',
    draw: (x, A, B, p, W, H) => { img(x, A, W, H); img(x, B, W, H, cl((p - 0.45) / 0.1)); fill(x, '#fff', bump(cl((p - 0.15) / 0.7)), W, H); } },
  { id: 'glow', name: 'Glow', group: 'Light', desc: 'A soft warm glow that blooms and fades into the next clip.',
    draw: (x, A, B, p, W, H) => { img(x, A, W, H); img(x, B, W, H, smooth((p - 0.3) / 0.4)); fill(x, '#fff3d6', 0.55 * bump(p), W, H); } },
  { id: 'leak-warm', name: 'Light leak (warm)', group: 'Light', frames: 'leak', desc: 'Warm orange film light sweeps across while the clips dissolve.',
    draw: (x, A, B, p, W, H) => { img(x, A, W, H); img(x, B, W, H, smooth((p - 0.3) / 0.4)); leakLayer(x, p, W, H, true); } },
  { id: 'leak-cool', name: 'Light leak (cool)', group: 'Light', frames: 'leak', desc: 'Cool blue light sweeps across while the clips dissolve.',
    draw: (x, A, B, p, W, H) => { img(x, A, W, H); img(x, B, W, H, smooth((p - 0.3) / 0.4)); leakLayer(x, p, W, H, false); } },

  /* ---- slide and push */
  { id: 'push-right', name: 'Push right', group: 'Slide and push', desc: 'The next clip pushes this one out to the right.', draw: push(-1, 0) },
  { id: 'push-up', name: 'Push up', group: 'Slide and push', desc: 'The next clip pushes this one up and out.', draw: push(0, 1) },
  { id: 'push-down', name: 'Push down', group: 'Slide and push', desc: 'The next clip pushes this one down and out.', draw: push(0, -1) },
  { id: 'slide-left', name: 'Slide in from right', group: 'Slide and push', desc: 'The next clip slides in from the right, over this one.', draw: cover(1, 0) },
  { id: 'slide-right', name: 'Slide in from left', group: 'Slide and push', desc: 'The next clip slides in from the left.', draw: cover(-1, 0) },
  { id: 'slide-up', name: 'Slide in from below', group: 'Slide and push', desc: 'The next clip slides up from the bottom.', draw: cover(0, 1) },
  { id: 'slide-down', name: 'Slide in from above', group: 'Slide and push', desc: 'The next clip slides down from the top.', draw: cover(0, -1) },
  { id: 'reveal-left', name: 'Reveal left', group: 'Slide and push', desc: 'This clip slides away to the left, showing the next one underneath.', draw: reveal(1, 0) },
  { id: 'reveal-right', name: 'Reveal right', group: 'Slide and push', desc: 'This clip slides away to the right, showing the next one.', draw: reveal(-1, 0) },

  /* ---- wipe */
  { id: 'wipe-left', name: 'Wipe left', group: 'Wipe', desc: 'A straight edge sweeps from right to left.', draw: wipe('l') },
  { id: 'wipe-right', name: 'Wipe right', group: 'Wipe', desc: 'A straight edge sweeps from left to right.', draw: wipe('r') },
  { id: 'wipe-up', name: 'Wipe up', group: 'Wipe', desc: 'A straight edge sweeps upwards.', draw: wipe('u') },
  { id: 'wipe-down', name: 'Wipe down', group: 'Wipe', desc: 'A straight edge sweeps downwards.', draw: wipe('d') },
  { id: 'soft-left', name: 'Soft wipe left', group: 'Wipe', desc: 'A wipe with a soft, feathered edge.', draw: (x, A, B, p, W, H) => softWipe(x, A, B, p, W, H, 'l') },
  { id: 'soft-right', name: 'Soft wipe right', group: 'Wipe', desc: 'A soft-edged wipe to the right.', draw: (x, A, B, p, W, H) => softWipe(x, A, B, p, W, H, 'r') },
  { id: 'diag-tl', name: 'Diagonal wipe', group: 'Wipe', desc: 'A diagonal edge sweeps from the top-left corner.', draw: diag('tl') },
  { id: 'diag-br', name: 'Diagonal wipe (up)', group: 'Wipe', desc: 'A diagonal edge sweeps from the bottom-right corner.', draw: diag('br') },
  { id: 'clock', name: 'Clock wipe', group: 'Wipe', desc: 'Sweeps round like the hand of a clock.',
    draw: (x, A, B, p, W, H) => { img(x, A, W, H); clipped(x, B, W, H, (c) => { c.moveTo(W / 2, H / 2); c.arc(W / 2, H / 2, Math.hypot(W, H), -Math.PI / 2, -Math.PI / 2 + p * Math.PI * 2); c.closePath(); }); } },

  /* ---- shape */
  { id: 'circle-open', name: 'Circle open', group: 'Shape', desc: 'The next clip opens from a circle in the middle.',
    draw: (x, A, B, p, W, H) => { img(x, A, W, H); clipped(x, B, W, H, (c) => c.arc(W / 2, H / 2, (Math.hypot(W, H) / 2) * p, 0, Math.PI * 2)); } },
  { id: 'circle-close', name: 'Circle close', group: 'Shape', desc: 'This clip closes into a circle, showing the next one around it.',
    draw: (x, A, B, p, W, H) => { img(x, B, W, H); clipped(x, A, W, H, (c) => c.arc(W / 2, H / 2, (Math.hypot(W, H) / 2) * (1 - p), 0, Math.PI * 2)); } },
  { id: 'iris', name: 'Iris', group: 'Shape', desc: 'Old-film iris: closes to black, then opens on the next clip.',
    draw: (x, A, B, p, W, H) => { fill(x, '#000', 1, W, H); const r = (Math.hypot(W, H) / 2) * Math.abs(1 - 2 * p); clipped(x, p < 0.5 ? A : B, W, H, (c) => c.arc(W / 2, H / 2, r, 0, Math.PI * 2)); } },
  { id: 'box', name: 'Box', group: 'Shape', desc: 'Closes to a small box, then opens on the next clip.',
    draw: (x, A, B, p, W, H) => { fill(x, '#000', 1, W, H); const k = Math.abs(1 - 2 * p); clipped(x, p < 0.5 ? A : B, W, H, (c) => c.rect(W / 2 * (1 - k), H / 2 * (1 - k), W * k, H * k)); } },
  { id: 'doors-open', name: 'Barn doors open', group: 'Shape', desc: 'The next clip opens from a line down the middle, like doors.',
    draw: (x, A, B, p, W, H) => { img(x, A, W, H); clipped(x, B, W, H, (c) => c.rect(W / 2 * (1 - p), 0, W * p, H)); } },
  { id: 'doors-close', name: 'Barn doors close', group: 'Shape', desc: 'The next clip closes in from both sides.',
    draw: (x, A, B, p, W, H) => { img(x, A, W, H); clipped(x, B, W, H, (c) => { c.rect(0, 0, W / 2 * p, H); c.rect(W - W / 2 * p, 0, W / 2 * p, H); }); } },
  { id: 'heart', name: 'Heart', group: 'Shape', frames: 'mask', desc: 'The next clip opens from a growing heart. For love songs.', draw: shapeIn('heart') },
  { id: 'diamond', name: 'Diamond', group: 'Shape', frames: 'mask', desc: 'The next clip opens from a growing diamond.', draw: shapeIn('diamond') },
  { id: 'star', name: 'Star', group: 'Shape', frames: 'mask', desc: 'The next clip opens from a growing star.', draw: shapeIn('star') },

  /* ---- effect */
  { id: 'zoom-in', name: 'Zoom in', group: 'Effect', desc: 'This clip zooms in fast and dissolves into the next.',
    draw: (x, A, B, p, W, H) => { moved(x, A, W, H, 0, 0, 1 + 3 * p * p); img(x, B, W, H, smooth((p - 0.3) / 0.6)); } },
  { id: 'pixelate', name: 'Pixelate', group: 'Effect', desc: 'The picture breaks into big squares, then sharpens on the next clip.',
    draw: (x, A, B, p, W, H) => {
      const k = Math.max(1, Math.round(bump(p) * 40)), sw = Math.max(2, Math.round(W / k)), sh = Math.max(2, Math.round(H / k));
      const s = scratch(sw, sh); img(s, A, sw, sh); img(s, B, sw, sh, cl((p - 0.4) / 0.2));
      x.save(); x.imageSmoothingEnabled = false; x.drawImage(s.canvas, 0, 0, sw, sh, 0, 0, W, H); x.restore();
    } },
  { id: 'slices', name: 'Slices', group: 'Effect', desc: 'The next clip arrives in vertical slices.',
    draw: (x, A, B, p, W, H) => { img(x, A, W, H); const n = 10; clipped(x, B, W, H, (c) => { for (let i = 0; i < n; i++) { const q = cl(p * 1.6 - (i / n) * 0.6); c.rect((i * W) / n, 0, (W / n) * q + 0.5, H); } }); } },
  { id: 'wind', name: 'Wind', group: 'Effect', desc: 'A streaky edge blows across, like wind.', draw: (x, A, B, p, W, H) => softWipe(x, A, B, p, W, H, 'r', 0.4) },
  { id: 'squeeze', name: 'Squeeze', group: 'Effect', desc: 'This clip squeezes flat, the next one opens out.',
    draw: (x, A, B, p, W, H) => { img(x, B, W, H); x.save(); x.translate(0, H / 2); x.scale(1, Math.max(0.001, 1 - smooth(p))); x.translate(0, -H / 2); img(x, A, W, H); x.restore(); } },
  { id: 'flip', name: 'Flip', group: 'Effect', desc: 'Turns over like a card to show the next clip.',
    draw: (x, A, B, p, W, H) => { fill(x, '#000', 1, W, H); const k = Math.cos(Math.PI * smooth(p)); x.save(); x.translate(W / 2, 0); x.scale(Math.max(0.001, Math.abs(k)), 1); x.translate(-W / 2, 0); img(x, k > 0 ? A : B, W, H); x.restore(); } },
];

let dotCache: { p: number; pat: CanvasPattern | null } | null = null;
let noise: HTMLCanvasElement | null = null;
function dots(p: number): CanvasPattern | string {
  if (!noise) {
    noise = document.createElement('canvas'); noise.width = noise.height = 64;
    const c = noise.getContext('2d')!; const d = c.createImageData(64, 64);
    let s = 7; for (let i = 0; i < 64 * 64; i++) { s = (s * 16807) % 2147483647; d.data[i * 4 + 3] = s % 256; }
    c.putImageData(d, 0, 0);
  }
  if (dotCache && Math.abs(dotCache.p - p) < 0.01 && dotCache.pat) return dotCache.pat;
  const m = document.createElement('canvas'); m.width = m.height = 64;
  const c = m.getContext('2d')!; const src = noise.getContext('2d')!.getImageData(0, 0, 64, 64); const out = c.createImageData(64, 64);
  for (let i = 0; i < 64 * 64; i++) out.data[i * 4 + 3] = src.data[i * 4 + 3] < p * 256 ? 255 : 0;
  c.putImageData(out, 0, 0);
  const pat = c.createPattern(m, 'repeat');
  dotCache = { p, pat };
  return pat ?? '#000';
}

/** old projects used other names */
const OLD: Record<string, string> = { fade: 'black', dissolve: 'cross' };
export const transId = (k: string): string => OLD[k] ?? k;
export const transDef = (k: string | null | undefined): TransDef | null => (k ? TRANSITIONS.find((t) => t.id === transId(k)) ?? null : null);
/** the 8 shown first in the quick menu (recently used ones go in front of these) */
export const QUICK = ['cross', 'film', 'luma', 'black', 'white', 'leak-warm', 'zoom-thru', 'whip-left'];
