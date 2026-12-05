/**
 * Movement of a picture, video clip or text over time: keyframes (size, position, turn, opacity) and
 * ready-made In / Out / Loop animations. The player uses motionAt(); render.rs has the same formulas
 * (keep the two in step).
 */
export interface Key {
  t: number; // seconds from the item's start
  s: number; // size, 1 = as placed
  x: number; // move right, % of the frame width
  y: number; // move down, % of the frame height
  r: number; // turn, degrees clockwise
  a: number; // opacity 0..1
}
export interface PicAnim { kind: string; dur: number }
/** Anything that can move: clips and titles carry these optional fields. */
export interface Movable { keys?: Key[] | null; animIn?: PicAnim | null; animOut?: PicAnim | null; animLoop?: PicAnim | null; motionOff?: boolean }
export interface Motion { s: number; x: number; y: number; r: number; a: number } // x, y: part of the frame; r: radians

export const NO_MOTION: Motion = { s: 1, x: 0, y: 0, r: 0, a: 1 };

export const ANIM_IN: { id: string; name: string; desc: string }[] = [
  { id: 'fade', name: 'Fade in', desc: 'Appears slowly from nothing.' },
  { id: 'zoom-in', name: 'Grow', desc: 'Grows from small to full size.' },
  { id: 'zoom-out', name: 'Shrink in', desc: 'Starts big and settles to its size.' },
  { id: 'slide-left', name: 'From the right', desc: 'Slides in from the right edge.' },
  { id: 'slide-right', name: 'From the left', desc: 'Slides in from the left edge.' },
  { id: 'slide-up', name: 'From below', desc: 'Rises in from the bottom.' },
  { id: 'slide-down', name: 'From above', desc: 'Drops in from the top.' },
  { id: 'rotate', name: 'Turn in', desc: 'Turns and grows into place.' },
  { id: 'bounce', name: 'Pop', desc: 'Pops in with a small bounce.' },
];
export const ANIM_OUT: { id: string; name: string; desc: string }[] = [
  { id: 'fade', name: 'Fade out', desc: 'Disappears slowly.' },
  { id: 'zoom-in', name: 'Grow away', desc: 'Grows bigger while it fades.' },
  { id: 'zoom-out', name: 'Shrink away', desc: 'Shrinks to nothing.' },
  { id: 'slide-left', name: 'To the left', desc: 'Slides out to the left.' },
  { id: 'slide-right', name: 'To the right', desc: 'Slides out to the right.' },
  { id: 'slide-up', name: 'Up and away', desc: 'Moves up and out.' },
  { id: 'slide-down', name: 'Down and away', desc: 'Drops down and out.' },
  { id: 'rotate', name: 'Turn away', desc: 'Turns and shrinks away.' },
  { id: 'bounce', name: 'Pop away', desc: 'A small bump, then gone.' },
];
export const ANIM_LOOP: { id: string; name: string; desc: string }[] = [
  { id: 'kenburns', name: 'Slow zoom (Ken Burns)', desc: 'A slow, steady zoom over the whole clip. Brings photos to life.' },
  { id: 'pulse', name: 'Pulse', desc: 'Gently grows and shrinks, like breathing.' },
  { id: 'heartbeat', name: 'Heartbeat', desc: 'Two quick beats, then rest.' },
  { id: 'float', name: 'Float', desc: 'Drifts slowly up and down.' },
  { id: 'swing', name: 'Swing', desc: 'Rocks a little from side to side.' },
  { id: 'shake', name: 'Shake', desc: 'A small, fast shake.' },
  { id: 'spin', name: 'Spin', desc: 'Turns round slowly and keeps turning.' },
];

const cl = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = (u: number) => { u = cl(u); return u * u * (3 - 2 * u); };

export function hasMotion(m: Movable | null | undefined): boolean {
  return !!m && !m.motionOff && (!!m.keys?.length || !!m.animIn || !!m.animOut || !!m.animLoop);
}

/** keyframe values at tau (smooth in and out between keys) */
export function keysAt(keys: Key[] | null | undefined, tau: number): Omit<Key, 't'> {
  if (!keys?.length) return { s: 1, x: 0, y: 0, r: 0, a: 1 };
  const k = [...keys].sort((p, q) => p.t - q.t);
  if (tau <= k[0].t) return k[0];
  for (let i = 1; i < k.length; i++) {
    if (tau <= k[i].t) {
      const a = k[i - 1], b = k[i], u = smooth((tau - a.t) / Math.max(1e-6, b.t - a.t));
      return { s: a.s + (b.s - a.s) * u, x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u, r: a.r + (b.r - a.r) * u, a: a.a + (b.a - a.a) * u };
    }
  }
  return k[k.length - 1];
}

/** How the item is moved at tau seconds after its start (len = its length). */
export function motionAt(m: Movable | null | undefined, tau: number, len: number): Motion {
  if (!hasMotion(m)) return NO_MOTION;
  const kv = keysAt(m!.keys, tau);
  let s = kv.s, x = kv.x / 100, y = kv.y / 100, r = (kv.r * Math.PI) / 180, a = kv.a;
  const ai = m!.animIn;
  if (ai && ai.dur > 0.01) {
    const p = cl(tau / ai.dur), e = 1 - Math.pow(1 - p, 3);
    switch (ai.kind) {
      case 'fade': a *= e; break;
      case 'zoom-in': s *= 0.3 + 0.7 * e; a *= e; break;
      case 'zoom-out': s *= 1.6 - 0.6 * e; a *= e; break;
      case 'slide-left': x += 1 - e; break;
      case 'slide-right': x -= 1 - e; break;
      case 'slide-up': y += 1 - e; break;
      case 'slide-down': y -= 1 - e; break;
      case 'rotate': r -= (1 - e) * Math.PI / 2; s *= 0.5 + 0.5 * e; a *= e; break;
      case 'bounce': { const b = p - 1; s *= 1 + 2.70158 * b * b * b + 1.70158 * b * b; a *= cl(p * 4); break; }
    }
  }
  const ao = m!.animOut;
  if (ao && ao.dur > 0.01) {
    const q = cl((tau - (len - ao.dur)) / ao.dur), e = q * q * q;
    switch (ao.kind) {
      case 'fade': a *= 1 - e; break;
      case 'zoom-in': s *= 1 + 0.6 * e; a *= 1 - e; break;
      case 'zoom-out': s *= 1 - 0.7 * e; a *= 1 - e; break;
      case 'slide-left': x -= e; break;
      case 'slide-right': x += e; break;
      case 'slide-up': y -= e; break;
      case 'slide-down': y += e; break;
      case 'rotate': r += e * Math.PI / 2; s *= 1 - 0.5 * e; a *= 1 - e; break;
      case 'bounce': s *= 1 - (2.70158 * q * q * q - 1.70158 * q * q); a *= 1 - cl((q - 0.75) * 4); break;
    }
  }
  const lp = m!.animLoop;
  if (lp) {
    const T = tau;
    switch (lp.kind) {
      case 'kenburns': s *= 1 + 0.15 * cl(T / Math.max(0.1, len)); break;
      case 'pulse': s *= 1 + 0.04 * Math.sin((2 * Math.PI * T) / 1.2); break;
      case 'heartbeat': s *= 1 + 0.06 * Math.pow(Math.max(0, Math.sin((2 * Math.PI * T) / 0.9)), 8); break;
      case 'float': y += 0.015 * Math.sin((2 * Math.PI * T) / 3); break;
      case 'swing': r += 0.06 * Math.sin((2 * Math.PI * T) / 2.4); break;
      case 'shake': x += 0.006 * Math.sin(T * 37); y += 0.006 * Math.cos(T * 29); break;
      case 'spin': r += (2 * Math.PI * T) / 6; break;
    }
  }
  return { s: Math.max(0, s), x, y, r, a: cl(a) };
}

/** Applies motion to a canvas about the centre (cx, cy) of the item (W, H: frame size). */
export function applyMotion(ctx: CanvasRenderingContext2D, mo: Motion, cx: number, cy: number, W: number, H: number) {
  if (mo === NO_MOTION) return;
  ctx.translate(cx + mo.x * W, cy + mo.y * H);
  if (mo.r) ctx.rotate(mo.r);
  ctx.scale(mo.s, mo.s);
  ctx.translate(-cx, -cy);
  ctx.globalAlpha *= mo.a;
}
