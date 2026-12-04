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
  if (c.loop && c.region > 0) return { t: c.inPoint + ((tau * sp + c.lead) % c.region), rate: sp };
  const L = c.length;
  const avail = srcDur > 0 ? Math.max(0, (srcDur - (c.inPoint + L * sp)) / sp) : 1e9;
  if (ext <= 0 || avail >= ext - 1e-3) return { t: c.inPoint + tau * sp, rate: sp };
  const S = Math.min(L + avail, Math.max(1, 2.5 * (ext - avail)));
  const f = (S + ext - avail) / S, X = L + avail - S;
  if (tau < X) return { t: c.inPoint + tau * sp, rate: sp };
  return { t: c.inPoint + (X + (tau - X) / f) * sp, rate: sp / f };
}
