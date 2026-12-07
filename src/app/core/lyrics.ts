import { Lyric, Title, uid } from './models';

/** Lyrics that have a start time, in time order. */
export const timed = (ls: Lyric[]) => ls.filter((l) => l.start != null).sort((a, b) => a.start! - b.start!);

/** End time of a line: its own end, else the next line's start on the same lyric track, else 4 s (or the project end). */
export function effEnd(ls: Lyric[], l: Lyric, total: number): number {
  if (l.start == null) return 0;
  if (l.end != null) return l.end;
  const tr = l.track ?? '';
  const next = timed(ls).find((x) => x.start! > l.start! && (x.track ?? '') === tr);
  if (next) return next.start!;
  return Math.max(l.start + 0.5, Math.min(total > l.start ? total : Infinity, l.start + 4));
}

export function splitLines(text: string): string[] {
  return text.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
}

/** Keep only lyric lines from song-tag text: drops [Intro]-style markers and swara/instrumental notes. */
export function lyricsFromTagText(text: string, tamilOnly: boolean): string[] {
  return splitLines(text).filter((l) => {
    if (/^\[.*\]$/.test(l)) return false;
    if (tamilOnly) return /[஀-௿]/.test(l);
    return true;
  });
}

export function makeLyrics(main: string[], sub: string[]): Lyric[] {
  return main.map((text, i) => ({ id: uid(), text, sub: sub[i] ?? '', start: null, end: null, y: null, size: null, color: null, words: null }));
}

const pad = (n: number, w = 2) => String(Math.floor(n)).padStart(w, '0');
export function srtTime(t: number): string {
  const ms = Math.round(t * 1000);
  return `${pad(ms / 3600000)}:${pad((ms % 3600000) / 60000)}:${pad((ms % 60000) / 1000)},${pad(ms % 1000, 3)}`;
}

export function toSrt(ls: Lyric[], total: number, includeSub: boolean): string {
  return (
    timed(ls)
      .map((l, i) => `${i + 1}\n${srtTime(l.start!)} --> ${srtTime(effEnd(ls, l, total))}\n${l.text.split('|').map((x) => x.trim()).join('\n')}${includeSub && l.sub ? '\n' + l.sub : ''}\n`)
      .join('\n')
  );
}

/** .lrc lyrics file (music players show the line at its time; an empty line where a line ends before the next). */
export function toLrc(ls: Lyric[], total: number, title = ''): string {
  const tm = (t: number) => { const cs = Math.round(t * 100); return `[${String(Math.floor(cs / 6000)).padStart(2, '0')}:${String(Math.floor((cs % 6000) / 100)).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}]`; };
  const out: string[] = [];
  if (title) out.push(`[ti:${title}]`);
  out.push('[re:V Edit]');
  const list = timed(ls);
  list.forEach((l, i) => {
    out.push(tm(l.start!) + l.text.split('|').map((x) => x.trim()).join(' / '));
    const e = effEnd(ls, l, total), nx = list[i + 1]?.start;
    if (nx == null || nx - e > 0.5) out.push(tm(e));
  });
  return out.join('\n') + '\n';
}

const parseTs = (s: string) => {
  const m = s.trim().match(/(\d+):(\d+):(\d+)[,.](\d+)/);
  return m ? +m[1] * 3600 + +m[2] * 60 + +m[3] + +m[4].padEnd(3, '0').slice(0, 3) / 1000 : null;
};

export function parseSrt(text: string): Lyric[] {
  const out: Lyric[] = [];
  for (const block of text.replace(/\r/g, '').split(/\n\s*\n/)) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    const ti = lines.findIndex((l) => l.includes('-->'));
    if (ti < 0) continue;
    const [a, b] = lines[ti].split('-->');
    const start = parseTs(a), end = parseTs(b);
    const body = lines.slice(ti + 1);
    if (start == null || !body.length) continue;
    out.push({ id: uid(), text: body[0], sub: body.slice(1).join(' '), start, end, y: null, size: null, color: null, words: null });
  }
  return out;
}

/** A title drawn with the lyric renderer. */
export const titleAsLyric = (t: Title): Lyric => ({
  id: t.id, text: t.text, sub: '', start: t.start, end: t.end, y: null, size: null, color: null, words: null,
  segStarts: t.segs?.map((g, i) => (i === 0 ? t.start : t.start + Math.max(0, g?.delay ?? 0))) ?? null,
  segEnters: t.segs?.map((g) => g?.enter ?? '') ?? null,
});

/** Joins rows i and i+1 into one two-line row (the | marks the break). */
export function joinRows(a: Lyric, b: Lyric): Lyric {
  const clean = (s: string) => s.replace(/\s*\|\s*/g, ' ').trim();
  return { ...a, text: clean(a.text) + ' | ' + clean(b.text), sub: [a.sub, b.sub].filter((x) => x.trim()).map(clean).join(' | '), end: b.end ?? a.end, words: null, segStarts: null, segEnters: null };
}

/** LRC lyrics ("[01:23.45] line"). Returns null when the text has no LRC times. */
export function parseLrc(text: string): Lyric[] | null {
  const out: { t: number; s: string }[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const tags = [...raw.matchAll(/\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g)];
    if (!tags.length) continue;
    const s = raw.replace(/\[[^\]]*\]/g, '').trim();
    for (const m of tags) out.push({ t: +m[1] * 60 + parseFloat(m[2].replace(':', '.')), s });
  }
  if (out.length < 2) return null;
  out.sort((a, b) => a.t - b.t);
  const ls: Lyric[] = [];
  out.forEach((x, i) => {
    if (!x.s || /^[\[(].*[\])]$/.test(x.s)) return;
    const next = out[i + 1];
    ls.push({ id: uid(), text: x.s, sub: '', start: +x.t.toFixed(2), end: next && !next.s ? +next.t.toFixed(2) : null, y: null, size: null, color: null, words: null });
  });
  return ls;
}

/** Timed lines from an ID3 SYLT frame. */
export function lyricsFromSync(sync: { t: number; s: string }[]): Lyric[] {
  return sync.filter((x) => x.s && !/^[\[(].*[\])]$/.test(x.s))
    .map((x) => ({ id: uid(), text: x.s, sub: '', start: +x.t.toFixed(2), end: null, y: null, size: null, color: null, words: null }));
}
