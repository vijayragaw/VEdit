import { Clip, Project, Short, uid, defaultEffect } from './models';

export const contentEnd = (d: Project): number => {
  let m = 0;
  for (const c of d.clips) m = Math.max(m, c.start + c.length);
  for (const l of d.lyrics) m = Math.max(m, l.end ?? l.start ?? 0);
  for (const t of d.titles ?? []) m = Math.max(m, t.end);
  return m;
};

export const layerOf = (d: Project, trackId: string): number => {
  const vt = d.tracks.filter((t) => t.kind === 'video');
  const i = vt.findIndex((t) => t.id === trackId);
  return i < 0 ? 0 : vt.length - 1 - i;
};

/**
 * Clips that are actually shown. For a Short with its own background, the clips on the lowest
 * video track are replaced by that background, repeating for the whole Short.
 */
export function effectiveClips(d: Project, short?: Short | null): Clip[] {
  if (!short || !short.bgMediaId) return d.clips;
  const m = d.media.find((x) => x.id === short.bgMediaId);
  const vt = d.tracks.filter((t) => t.kind === 'video');
  const bottom = vt[vt.length - 1];
  if (!m || !bottom) return d.clips;
  const kept = d.clips.filter((c) => !(c.track === bottom.id && d.media.find((x) => x.id === c.mediaId)?.kind !== 'audio'));
  const len = Math.max(0.1, short.end - short.start);
  const region = m.kind === 'image' ? len : Math.min(m.duration, len);
  kept.push({
    id: 'short-bg-' + uid(), mediaId: m.id, track: bottom.id, start: short.start, inPoint: 0, region: m.kind === 'image' ? len : m.duration,
    lead: 0, length: len, loop: m.kind !== 'image', audioOn: false, volume: 1, fadeIn: 0, fadeOut: 0, transitionIn: null, transitionOut: null,
    effect: defaultEffect(), fit: 'cover', speed: 1, zoom: 1, panX: 0.5, panY: 0.5, darkness: 0, pip: false, boxX: 0.5, boxY: 0.5, boxW: 0.4,
  });
  void region;
  return kept;
}

/** Length of the transition into clip b from clip a (a ends where b starts on the same track). */
export const transLen = (b: Clip, a: Clip): number => Math.max(0, Math.min(b.transitionIn?.duration ?? 0, b.length, a.length));

/** The clip that a transition into c mixes with, or null (then c comes in from black / over the layers below). */
export function prevOf(c: Clip, all: Clip[]): Clip | null {
  if (c.pip || !c.transitionIn || c.transitionIn.duration <= 0.01) return null;
  let best: Clip | null = null;
  for (const o of all) {
    if (o.id === c.id || o.track !== c.track || o.pip) continue;
    if (Math.abs(o.start + o.length - c.start) < 0.06 && (!best || o.start > best.start)) best = o;
  }
  return best;
}

/** Seconds a clip keeps playing after its end, under the transition into the next clip. */
export function tailExt(c: Clip, all: Clip[]): number {
  for (const o of all) {
    if (o.track === c.track && o.id !== c.id && prevOf(o, all)?.id === c.id) return transLen(o, c);
  }
  return 0;
}

/**
 * Where a clip reads its source at `tau` seconds after its start. When a video has too little footage left
 * after its out point to cover the transition, its last part is slowed down instead of freezing
 * (render.rs does the same).
 */
export function srcAt(c: Clip, tau: number, ext: number, srcDur: number): { t: number; rate: number } {
  const sp = c.speed || 1;
  if (!c.loop) {
    if (c.freeze) return { t: c.inPoint, rate: 0 };
    if (c.reverse) return { t: c.inPoint + Math.max(0, (c.length - tau) * sp), rate: -sp };
    if (c.curve && c.curve.length > 1) { const k = curveAt(c, tau); return { t: c.inPoint + k.s, rate: k.v }; }
  }
  if (c.loop && c.region > 0) return { t: c.inPoint + ((tau * sp + c.lead) % c.region), rate: sp };
  const L = c.length;
  const avail = srcDur > 0 ? Math.max(0, (srcDur - (c.inPoint + L * sp)) / sp) : 1e9;
  if (ext <= 0 || avail >= ext - 1e-3) return { t: c.inPoint + tau * sp, rate: sp };
  const S = Math.min(L + avail, Math.max(1, 2.5 * (ext - avail)));
  const f = (S + ext - avail) / S, X = L + avail - S;
  if (tau < X) return { t: c.inPoint + tau * sp, rate: sp };
  return { t: c.inPoint + (X + (tau - X) / f) * sp, rate: sp / f };
}

/* ------------------------------ speed curves (render.rs does the same steps) ------------------------------ */
export const CURVE_STEPS = 24;
export const SPEED_CURVES: { id: string; l: string; d: string; pts: [number, number][] }[] = [
  { id: 'middle', l: 'Slow-motion moment', d: 'Normal, then slow in the middle, then normal again.', pts: [[0, 1.6], [0.35, 1.6], [0.5, 0.3], [0.65, 1.6], [1, 1.6]] },
  { id: 'up', l: 'Speed up', d: 'Starts slow and gets faster.', pts: [[0, 0.4], [1, 1.8]] },
  { id: 'down', l: 'Slow down', d: 'Starts fast and gets slower.', pts: [[0, 1.8], [1, 0.4]] },
  { id: 'end', l: 'Slow ending', d: 'Normal, then slows right down at the end.', pts: [[0, 1.3], [0.7, 1.3], [1, 0.25]] },
  { id: 'start', l: 'Slow start', d: 'Very slow at the start, then normal.', pts: [[0, 0.25], [0.3, 1.3], [1, 1.3]] },
  { id: 'pulse', l: 'Pulse', d: 'Fast and slow in turns, like a heartbeat.', pts: [[0, 1.5], [0.25, 0.5], [0.5, 1.5], [0.75, 0.5], [1, 1.5]] },
  { id: 'jump', l: 'Fast forward in the middle', d: 'Normal, a fast part in the middle, then normal.', pts: [[0, 0.7], [0.35, 0.7], [0.5, 3], [0.65, 0.7], [1, 0.7]] },
];
const relAt = (pts: [number, number][], x: number): number => {
  const p = [...pts].sort((a, b) => a[0] - b[0]);
  if (x <= p[0][0]) return p[0][1];
  for (let i = 1; i < p.length; i++) if (x <= p[i][0]) { const [x0, y0] = p[i - 1], [x1, y1] = p[i]; return y0 + ((y1 - y0) * (x - x0)) / Math.max(1e-6, x1 - x0); }
  return p[p.length - 1][1];
};
/** speed of each of the CURVE_STEPS equal parts of the clip (source seconds per second); they add up to speed × length */
export function curveSpeeds(c: Clip): number[] {
  const sp = c.speed || 1, K = CURVE_STEPS;
  const r = Array.from({ length: K }, (_, k) => Math.max(0.1, relAt(c.curve!, (k + 0.5) / K)));
  const mean = r.reduce((a, b) => a + b, 0) / K;
  return r.map((v) => (sp * v) / mean);
}
/** source seconds after the in point, and the speed, at tau seconds into a clip with a speed curve */
export function curveAt(c: Clip, tau: number): { s: number; v: number } {
  const v = curveSpeeds(c), K = v.length, d = c.length / K;
  let s = 0;
  for (let k = 0; k < K; k++) {
    if (tau < (k + 1) * d || k === K - 1 && tau <= c.length) return { s: s + (tau - k * d) * v[k], v: v[k] };
    s += d * v[k];
  }
  return { s: s + (tau - c.length) * v[K - 1], v: v[K - 1] };
}
