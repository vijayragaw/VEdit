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

/** Seconds a clip must stay visible after its end so the next clip can dissolve/slide in over it. */
export function holdAfter(c: Clip, all: Clip[]): number {
  const end = c.start + c.length;
  for (const o of all) {
    if (o.track === c.track && o.id !== c.id && Math.abs(o.start - end) < 0.06 && o.transitionIn && o.transitionIn.kind !== 'fade' && o.transitionIn.duration > 0.01) {
      return Math.min(o.transitionIn.duration, o.length);
    }
  }
  return 0;
}
