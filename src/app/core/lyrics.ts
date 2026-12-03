import { Lyric, uid } from './models';

/** Lyrics that have a start time, in time order. */
export const timed = (ls: Lyric[]) => ls.filter((l) => l.start != null).sort((a, b) => a.start! - b.start!);

/** End time of a line: its own end, else the next line's start, else 4 s (or the project end). */
export function effEnd(ls: Lyric[], l: Lyric, total: number): number {
  if (l.start == null) return 0;
  if (l.end != null) return l.end;
  const next = timed(ls).find((x) => x.start! > l.start!);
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
  return main.map((text, i) => ({ id: uid(), text, sub: sub[i] ?? '', start: null, end: null, y: null, size: null, color: null }));
}

const pad = (n: number, w = 2) => String(Math.floor(n)).padStart(w, '0');
export function srtTime(t: number): string {
  const ms = Math.round(t * 1000);
  return `${pad(ms / 3600000)}:${pad((ms % 3600000) / 60000)}:${pad((ms % 60000) / 1000)},${pad(ms % 1000, 3)}`;
}

export function toSrt(ls: Lyric[], total: number, includeSub: boolean): string {
  return (
    timed(ls)
      .map((l, i) => `${i + 1}\n${srtTime(l.start!)} --> ${srtTime(effEnd(ls, l, total))}\n${l.text}${includeSub && l.sub ? '\n' + l.sub : ''}\n`)
      .join('\n')
  );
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
    out.push({ id: uid(), text: body[0], sub: body.slice(1).join(' '), start, end, y: null, size: null, color: null });
  }
  return out;
}
