/**
 * Zoom-through and match cut transitions: pick a spot (an eye, a window, a flower) on the outgoing
 * clip; the camera dives into it and the next clip opens out of it. The player draws it here; the
 * export zooms with FFmpeg's zoompan using the same numbers (render.rs `spot_chain`) and shows the
 * next clip through mask frames drawn by spotMask below.
 */
export type SpotShape = 'circle' | 'oval' | 'eye' | 'heart' | 'keyhole' | 'window' | 'door';
export interface Spot {
  x: number; y: number; // the spot on the outgoing clip (0..1 of the frame)
  r: number; // its size (radius, part of the frame width)
  shape: SpotShape;
  x2?: number | null; y2?: number | null; // where the spot is at the end (follow a moving spot)
  bx?: number; by?: number; // match cut: the matching spot on the next clip
  zoom: number; // how far the camera dives (2..20)
  speed: 'smooth' | 'end' | 'spin';
  feather: number; // soft edge 0..100
  blur: boolean;
  flash: boolean;
}
export const defaultSpot = (): Spot => ({ x: 0.5, y: 0.45, r: 0.06, shape: 'eye', zoom: 8, speed: 'smooth', feather: 30, blur: true, flash: false, bx: 0.5, by: 0.5 });
export const SPOT_SHAPES: { v: SpotShape; l: string }[] = [
  { v: 'eye', l: 'Eye' }, { v: 'circle', l: 'Circle' }, { v: 'oval', l: 'Oval' }, { v: 'heart', l: 'Heart' },
  { v: 'keyhole', l: 'Keyhole' }, { v: 'window', l: 'Window' }, { v: 'door', l: 'Door' },
];
export const SPOT_KINDS = ['spot-zoom', 'spot-reveal', 'match-cut'];
export const isSpot = (k: string | null | undefined) => !!k && SPOT_KINDS.includes(k);

const cl = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = (q: number) => { q = cl(q); return q * q * (3 - 2 * q); };
/** easing of the camera move (same as render.rs) */
export function spotEase(sp: Spot, p: number) { return sp.speed === 'end' ? Math.pow(cl(p), 3) : smooth(p); }

export interface SpotState {
  za: number; ax: number; ay: number; // zoom of A and the window's top-left (0..1 of the frame)
  zb: number; bx0: number; by0: number; // same for B
  bAlpha: number; // match cut: how much of B shows over A
  shape: { cx: number; cy: number; r: number } | null; // B is seen inside this (frame pixels)
  rot: number; flash: number; blur: number;
}
/** where the zoom window sits so the point stays in view (zoompan's x / y, same clamp) */
function win(px: number, z: number) { return cl(px - 1 / z / 2, 0, 1 - 1 / z); }

export function spotState(kind: string, sp: Spot, p: number, W: number, H: number): SpotState {
  const e = spotEase(sp, p);
  const px = sp.x + ((sp.x2 ?? sp.x) - sp.x) * p, py = sp.y + ((sp.y2 ?? sp.y) - sp.y) * p;
  const Z = Math.max(1.5, sp.zoom);
  const za = kind === 'spot-reveal' ? 1 + 0.15 * e : 1 + (Z - 1) * e;
  const ax = win(px, za), ay = win(py, za);
  // where the spot is on the screen now, and how big
  const sx = (px - ax) * za * W, sy = (py - ay) * za * H, sr = sp.r * W * za;
  const st: SpotState = { za, ax, ay, zb: 1, bx0: 0, by0: 0, bAlpha: 0, shape: null, rot: 0, flash: 0, blur: 0 };
  if (kind === 'match-cut') {
    const zb = 1 + (Z - 1) * (1 - e);
    st.zb = zb; st.bx0 = win(sp.bx ?? 0.5, zb); st.by0 = win(sp.by ?? 0.5, zb);
    st.bAlpha = cl((p - 0.4) / 0.2);
  } else {
    const cover = Math.hypot(W, H);
    // the shape follows the spot while the camera dives, then opens to the whole screen
    const open = kind === 'spot-reveal' ? smooth(p) : smooth((p - 0.45) / 0.55);
    st.shape = { cx: sx + (W / 2 - sx) * open, cy: sy + (H / 2 - sy) * open, r: sr + (cover - sr) * open };
    if (kind === 'spot-zoom' && p < 0.25) st.shape.r *= smooth(p / 0.25);
  }
  if (sp.speed === 'spin') st.rot = Math.PI * 0.5 * e;
  if (sp.flash) st.flash = Math.max(0, 1 - Math.abs(p - 0.5) / 0.12) * 0.9;
  if (sp.blur && Math.abs(p - 0.5) < 0.2) st.blur = W * 0.004; // same window and size as the export's gblur
  return st;
}

/** the shape as a path, centred at (cx, cy) with "radius" r */
export function spotPath(x: CanvasRenderingContext2D, shape: SpotShape, cx: number, cy: number, r: number) {
  switch (shape) {
    case 'circle': x.arc(cx, cy, r, 0, Math.PI * 2); break;
    case 'oval': x.ellipse(cx, cy, r, r * 0.7, 0, 0, Math.PI * 2); break;
    case 'eye': {
      // two arcs meeting at the corners of the eye
      const h = r * 0.62;
      x.moveTo(cx - r, cy);
      x.quadraticCurveTo(cx, cy - h * 1.6, cx + r, cy);
      x.quadraticCurveTo(cx, cy + h * 1.6, cx - r, cy);
      x.closePath(); break;
    }
    case 'heart': {
      const s = r / 1.1;
      x.moveTo(cx, cy + s * 0.9);
      x.bezierCurveTo(cx - s * 1.6, cy - s * 0.1, cx - s * 0.8, cy - s * 1.3, cx, cy - s * 0.45);
      x.bezierCurveTo(cx + s * 0.8, cy - s * 1.3, cx + s * 1.6, cy - s * 0.1, cx, cy + s * 0.9);
      x.closePath(); break;
    }
    case 'keyhole':
      x.arc(cx, cy - r * 0.35, r * 0.5, 0, Math.PI * 2);
      x.moveTo(cx - r * 0.22, cy - r * 0.2); x.lineTo(cx + r * 0.22, cy - r * 0.2); x.lineTo(cx + r * 0.45, cy + r * 0.9); x.lineTo(cx - r * 0.45, cy + r * 0.9); x.closePath();
      break;
    case 'window': x.rect(cx - r, cy - r * 0.75, r * 2, r * 1.5); break;
    case 'door': {
      const w = r * 0.7, h = r * 1.3;
      x.moveTo(cx - w, cy + h); x.lineTo(cx - w, cy - h + w); x.arc(cx, cy - h + w, w, Math.PI, 0); x.lineTo(cx + w, cy + h); x.closePath();
      break;
    }
  }
}

/** One mask frame for the export: white where the next clip shows. */
export function spotMask(x: CanvasRenderingContext2D, kind: string, sp: Spot, p: number, W: number, H: number) {
  x.fillStyle = '#000'; x.fillRect(0, 0, W, H);
  const st = spotState(kind, sp, p, W, H);
  if (!st.shape) { x.fillStyle = `rgba(255,255,255,${st.bAlpha})`; x.fillRect(0, 0, W, H); return; }
  x.save();
  x.filter = sp.feather > 0 ? `blur(${(sp.feather / 100) * st.shape.r * 0.25 + 0.5}px)` : 'none';
  x.fillStyle = '#fff'; x.beginPath(); spotPath(x, sp.shape, st.shape.cx, st.shape.cy, st.shape.r); x.fill();
  x.restore();
}

/** The player: both clips (already drawn full frame on A and B) mixed at progress p. */
export function drawSpot(x: CanvasRenderingContext2D, kind: string, sp: Spot, A: CanvasImageSource | null, B: CanvasImageSource | null, p: number, W: number, H: number) {
  const st = spotState(kind, sp, p, W, H);
  const view = (src: CanvasImageSource | null, z: number, x0: number, y0: number, rot: number) => {
    x.save();
    if (rot) { x.translate(W / 2, H / 2); x.rotate(rot); x.translate(-W / 2, -H / 2); }
    if (src) x.drawImage(src, x0 * W, y0 * H, W / z, H / z, 0, 0, W, H); else { x.fillStyle = '#000'; x.fillRect(0, 0, W, H); }
    x.restore();
  };
  x.save();
  if (st.blur > 0.3) x.filter = `blur(${st.blur}px)`;
  view(A, st.za, st.ax, st.ay, st.rot);
  if (st.shape) {
    x.save();
    x.beginPath(); spotPath(x, sp.shape, st.shape.cx, st.shape.cy, st.shape.r); x.clip();
    view(B, st.zb, st.bx0, st.by0, 0);
    x.restore();
  } else if (st.bAlpha > 0) {
    x.globalAlpha = st.bAlpha;
    view(B, st.zb, st.bx0, st.by0, st.rot ? -(Math.PI * 0.5 - st.rot) : 0);
    x.globalAlpha = 1;
  }
  x.restore();
  if (st.flash > 0) { x.globalAlpha = st.flash; x.fillStyle = '#fff'; x.fillRect(0, 0, W, H); x.globalAlpha = 1; }
}
