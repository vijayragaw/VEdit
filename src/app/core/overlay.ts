import { Motion, Movable, NO_MOTION, applyMotion, hasMotion, motionAt } from './motion';
/**
 * Draws lyrics, branding and title cards. The SAME code draws the live preview and the PNG images
 * that FFmpeg overlays during export, so the picture you check is the picture you get.
 * Tamil shaping is done by the browser engine (correct vowel signs and conjuncts).
 */
import { Api } from './tauri';
import { Sprite, TextFx, drawTextFx, drawTextHold } from './textfx';
import { Branding, Card, EnterAnim, Lyric, LyricStyle, WIDE_ANIMS } from './models';

export const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const ease = (q: number) => 1 - Math.pow(1 - clamp(q), 3);
const FALLBACK = '"Nirmala UI","Latha","Tamil Sangam MN","Noto Sans Tamil",sans-serif';
const SAMPLE = 'தமிழ் Abc';

export const fontStr = (family: string, size: number, bold: boolean, italic: boolean) =>
  `${italic ? 'italic ' : ''}${bold ? 700 : 400} ${size}px "${family}",${FALLBACK}`;

export async function ensureFonts(style: LyricStyle, extra: string[] = []) {
  if (!document.fonts) return;
  const fams = [style.font, style.subFont, ...extra].filter(Boolean);
  await Promise.all(
    fams.flatMap((f) => [
      document.fonts.load(fontStr(f, 32, style.bold, style.italic), SAMPLE).catch(() => []),
      document.fonts.load(fontStr(f, 32, false, false), SAMPLE).catch(() => []),
    ]),
  );
}

/** Loads every font used by these styles (and extra families) before drawing. */
export async function ensureStyles(styles: LyricStyle[], extra: string[] = []) {
  await Promise.all([...styles.map((st) => ensureFonts(st)), ensureFonts(styles[0] ?? ({ font: 'Inter', subFont: 'Inter', bold: true, italic: false } as LyricStyle), extra)]);
}

interface WordBox { w: string; x: number; width: number; accent?: boolean }
interface Line { words: WordBox[]; y: number; width: number; sub: boolean; seg: number }
export interface Layout {
  fs: number;
  sfs: number;
  lines: Line[];
  xc: number;
  yc: number;
  total: number;
  nWords: number;
  segFirst: number[]; // index of the first word of each '|' line
  nSegs: number;
  bbox: { x: number; y: number; w: number; h: number };
  sx: number; sy: number; // width / height stretch (1 = normal)
}

const baseSize = (W: number, H: number) => (H > W ? W * 0.085 : W * 0.05);

/** Words of a line ('|' only marks a line break). */
export const wordsOf = (s: string) => String(s).replace(/\|/g, ' ').split(/\s+/).filter((w) => w && w !== '*');

function wrap(ctx: CanvasRenderingContext2D, text: string, maxW: number, spaceW: number): { words: WordBox[]; width: number }[] {
  const words = text.split(/\s+/).filter(Boolean);
  const rows: { words: WordBox[]; width: number }[] = [];
  let row: WordBox[] = [], rw = 0, inAcc = false;
  for (let w of words) {
    // *word* or *several words* get the accent colour
    let acc = inAcc;
    if (w.startsWith('*') && w.length > 1) { acc = true; inAcc = true; w = w.slice(1); }
    if (w.endsWith('*') && w.length > 1) { w = w.slice(0, -1); inAcc = false; } else if (w === '*') { inAcc = !inAcc; continue; }
    const ww = ctx.measureText(w).width;
    if (row.length && rw + spaceW + ww > maxW) { rows.push({ words: row, width: rw }); row = []; rw = 0; }
    row.push({ w, x: rw + (row.length ? spaceW : 0), width: ww, accent: acc });
    rw += (row.length > 1 ? spaceW : 0) + ww;
  }
  if (row.length) rows.push({ words: row, width: rw });
  return rows;
}

export function layoutLyric(ctx: CanvasRenderingContext2D, ly: Lyric, st: LyricStyle, W: number, H: number): Layout {
  const fs = baseSize(W, H) * ((ly.size ?? st.size) / 100);
  const sfs = fs * (st.subSize / 100);
  const ls = (st.letterSpacing * fs) / 50;
  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.font = fontStr(st.font, fs, st.bold, st.italic);
  (ctx as any).letterSpacing = ls + 'px';
  const space = ctx.measureText(' ').width * (st.wordSpacing / 100);
  const main = ly.text.split('|').flatMap((seg, si) => wrap(ctx, seg, W * 0.88, space).map((r) => ({ ...r, seg: si })));
  let sub: { words: WordBox[]; width: number; seg: number }[] = [];
  if (st.showSub && ly.sub.trim()) {
    ctx.font = fontStr(st.subFont, sfs, st.bold, st.italic);
    (ctx as any).letterSpacing = '0px';
    sub = ly.sub.split('|').flatMap((seg, si) => wrap(ctx, seg, W * 0.88, ctx.measureText(' ').width).map((r) => ({ ...r, seg: si })));
  }
  ctx.restore();
  const lh = fs * (st.lineSpacing / 100), slh = sfs * 1.35, gap = sub.length ? fs * 0.2 : 0;
  const total = main.length * lh + gap + sub.length * slh;
  const yc = H * ((ly.y ?? st.y) / 100);
  const xc = W * ((st.x ?? 50) / 100);
  let y = yc - total / 2;
  const lines: Line[] = [];
  for (const r of main) { lines.push({ words: r.words, width: r.width, y: y + lh / 2, sub: false, seg: r.seg }); y += lh; }
  y += gap;
  for (const r of sub) { lines.push({ words: r.words, width: r.width, y: y + slh / 2, sub: true, seg: r.seg }); y += slh; }
  let minX = W, maxX = 0;
  for (const l of lines) { const x0 = xc - l.width / 2; minX = Math.min(minX, x0); maxX = Math.max(maxX, x0 + l.width); }
  const pad = fs * 0.55 + st.outlineWidth * fs / 30;
  const x = Math.max(0, Math.floor(minX - pad)), y0 = Math.max(0, Math.floor(yc - total / 2 - pad));
  const x1 = Math.min(W, Math.ceil(maxX + pad)), y1 = Math.min(H, Math.ceil(yc + total / 2 + pad));
  const segFirst: number[] = [];
  let wi = 0;
  for (const r of main) { if (segFirst[r.seg] == null) segFirst[r.seg] = wi; wi += r.words.length; }
  return {
    fs, sfs, lines, xc, yc, total, segFirst, nSegs: segFirst.length,
    nWords: wi,
    bbox: { x, y: y0, w: Math.max(2, x1 - x), h: Math.max(2, y1 - y0) },
    sx: (st.sx ?? 100) / 100, sy: (st.sy ?? 100) / 100,
  };
}

/** Time each word is sung: tapped times where set, the rest spread evenly in between. */
export function wordTimes(words: (number | null)[] | null | undefined, n: number, t0: number, end: number): number[] {
  const span = isFinite(end) ? end : t0 + n * 0.5;
  const K: (number | null)[] = new Array(n + 2).fill(null); // K[i+1] = time of word i; K[0] = start, K[n+1] = end
  K[0] = t0;
  const w = words ?? [];
  for (let i = 0; i < n; i++) if (w[i] != null) K[i + 1] = w[i]!;
  K[n + 1] = Math.max(span, t0 + 0.1);
  const out: number[] = [];
  let p = 0;
  for (let i = 1; i <= n; i++) {
    if (K[i] != null) { out.push(K[i]!); p = i; continue; }
    let q = i;
    while (K[q] == null) q++;
    const pt = K[p]!, nt = K[q]!;
    out.push(p === 0 ? pt + ((nt - pt) * (i - 1)) / (q - 1 || 1) : pt + ((nt - pt) * (i - p)) / (q - p));
  }
  return out;
}
/** Start time and enter animation of each '|' line of a row. Lines without their own time start with the row. */
export function segInfo(ly: Lyric, st: LyricStyle, L: Layout, start: number): { starts: number[]; enters: EnterAnim[] } {
  const starts: number[] = [], enters: EnterAnim[] = [];
  for (let s = 0; s < Math.max(1, L.nSegs); s++) {
    const v = s === 0 ? start : ly.segStarts?.[s];
    starts.push(v != null && v >= start ? v : start);
    enters.push((ly.segEnters?.[s] || st.enter) as EnterAnim);
  }
  return { starts, enters };
}
/** Word times with each later line's first word anchored to that line's start. */
function lineWordTimes(ly: Lyric, L: Layout, starts: number[], start: number, end: number): number[] {
  const w = [...(ly.words ?? [])];
  while (w.length < L.nWords) w.push(null);
  for (let s = 1; s < L.nSegs; s++) { const i = L.segFirst[s]; if (i != null && w[i] == null && starts[s] > start) w[i] = starts[s]; }
  return wordTimes(w, L.nWords, start, end);
}

const wordTimed = (st: LyricStyle, ly: Lyric) =>
  st.enter === 'karaoke' || ((st.enter === 'word' || st.enter === 'wordup') && !!ly.words?.some((v) => v != null));

/** Moments of a line that change over time (used to decide which frames to render on export). */
export function animWindows(ly: Lyric, st: LyricStyle, L: Layout, start: number, end: number): [number, number][] {
  const out: [number, number][] = [];
  const { starts, enters } = segInfo(ly, st, L, start);
  if (wordTimed(st, ly)) {
    const wt = lineWordTimes(ly, L, starts, start, end);
    // smooth karaoke: the fill moves the whole time a word is sung
    if (st.enter === 'karaoke' && st.smooth) wt.forEach((t, i) => out.push([t, Math.min(end, wt[i + 1] ?? end, t + 3)]));
    else for (const t of wt) out.push([t, t + (st.enter === 'karaoke' ? 0.12 : 0.22)]);
  }
  starts.forEach((s0, i) => {
    if (enters[i] !== 'none') out.push([s0, s0 + Math.max(0.05, st.enterDur)]);
    else out.push([s0, s0 + 0.001]); // the moment a line appears
  });
  if (st.exit !== 'none') out.push([end - Math.max(0.05, st.exitDur), end]);
  if (st.fxIn && st.fxIn.on !== false) out.push([start, start + Math.max(0.05, st.fxIn.dur)]);
  if (st.fxOut && st.fxOut.on !== false && isFinite(end)) out.push([end - Math.max(0.05, st.fxOut.dur), end]);
  if (st.hold && st.hold.on !== false) out.push([start, end]);
  return out;
}

export interface DrawOpts {
  /** inside: draw the plain text without text effects (used to make the effect's picture) */
  noFx?: boolean;
  originX?: number; // subtract from positions (for cropped PNGs)
  originY?: number;
  noAnim?: boolean; // draw the fully shown line (thumbnails in pickers)
  /** keyframes / loop animation of a title, and the frame size it moves in */
  mo?: Motion; W?: number; H?: number;
}

/* easing for the ways in and out */
const backOut = (q: number) => { const b = clamp(q) - 1; return 1 + 2.70158 * b * b * b + 1.70158 * b * b; };
const bounceOut = (q: number) => {
  let x = clamp(q); const n1 = 7.5625, d1 = 2.75;
  if (x < 1 / d1) return n1 * x * x;
  if (x < 2 / d1) { x -= 1.5 / d1; return n1 * x * x + 0.75; }
  if (x < 2.5 / d1) { x -= 2.25 / d1; return n1 * x * x + 0.9375; }
  x -= 2.625 / d1; return n1 * x * x + 0.984375;
};
const elasticOut = (q: number) => { const x = clamp(q); return x === 0 ? 0.01 : x === 1 ? 1 : Math.pow(2, -10 * x) * Math.sin((x * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1; };
/** fixed random number for word i (same every frame and in the export) */
const rh = (i: number, k: number) => { const v = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453; return v - Math.floor(v); };

/**
 * Draws one lyric line (or title) as it looks at time t. Used by the live preview AND to make the
 * PNG frames FFmpeg overlays on export, so the preview matches the exported video.
 */
export function drawLyricAt(ctx: CanvasRenderingContext2D, L: Layout, ly: Lyric, st: LyricStyle, t: number, start: number, end: number, o: DrawOpts = {}) {
  const ex = o.noAnim ? 'none' : st.exit;
  const dE = Math.max(0.05, st.enterDur), dX = Math.max(0.05, st.exitDur);
  const fs = L.fs, n = L.nWords;
  const seg = segInfo(ly, st, L, start);
  const timedWords = !o.noAnim && wordTimed(st, ly);
  const WT = timedWords ? lineWordTimes(ly, L, seg.starts, start, end) : null;
  const x = ex === 'none' || !isFinite(end) ? 0 : clamp((t - (end - dX)) / dX);
  const ox = o.originX ?? 0, oy = o.originY ?? 0;
  ctx.save();
  if (o.mo && o.mo !== NO_MOTION) applyMotion(ctx, o.mo, L.xc - ox, L.yc - oy, o.W ?? 1920, o.H ?? 1080);
  // text effects: the text is drawn once on its own, then broken up / waved / hidden by the effect
  if (!o.noAnim && !o.noFx) {
    const fxa = activeFx(st, t, start, end);
    if (fxa) {
      const W = o.W ?? ctx.canvas.width, H = o.H ?? ctx.canvas.height;
      const S = textSprite(L, ly, st, t, start, end, W, H, fxa.mode === 'hold');
      const key = ly.id + '|' + ly.text + '|' + JSON.stringify(st) + '|' + L.fs;
      ctx.translate(-ox, -oy);
      if (fxa.mode === 'hold') drawTextHold(ctx, S, st.hold!, t);
      else drawTextFx(ctx, S, fxa.fx!, fxa.p, fxa.mode === 'out', key, W, H, t - start);
      ctx.restore();
      return;
    }
  }
  if (L.sx !== 1 || L.sy !== 1) {
    // width / height stretch about the centre of the text
    ctx.translate(L.xc - ox, L.yc - oy); ctx.scale(L.sx, L.sy); ctx.translate(-(L.xc - ox), -(L.yc - oy));
  }
  const A0 = ctx.globalAlpha;
  if (A0 <= 0.003) { ctx.restore(); return; }
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.lineJoin = 'round';
  if (st.box) {
    // rounded box behind the text (titles)
    const en0 = o.noAnim ? 'none' : seg.enters[0];
    let a = en0 === 'none' || en0 === 'karaoke' ? 1 : ease(clamp((t - start) / dE));
    if (x > 0) a *= 1 - x;
    const b = L.bbox, r = fs * 0.25;
    ctx.globalAlpha = clamp(a) * A0;
    ctx.fillStyle = st.box;
    ctx.beginPath();
    (ctx as any).roundRect ? (ctx as any).roundRect(b.x + fs * 0.25 - ox, b.y + fs * 0.25 - oy, b.w - fs * 0.5, b.h - fs * 0.5, r) : ctx.rect(b.x - ox, b.y - oy, b.w, b.h);
    ctx.fill();
  }
  // words of each '|' line counted from that line's first word
  const segN = (s: number) => (s + 1 < L.nSegs ? L.segFirst[s + 1] : n) - L.segFirst[s];
  let idx = 0;
  const lastA: number[] = [];
  for (const l of L.lines) {
    const lfs = l.sub ? L.sfs : fs;
    ctx.font = fontStr(l.sub ? st.subFont : st.font, lfs, st.bold, st.italic);
    (ctx as any).letterSpacing = l.sub ? '0px' : (st.letterSpacing * lfs) / 50 + 'px';
    const x0 = L.xc - l.width / 2;
    const s = Math.min(l.seg, seg.starts.length - 1);
    const s0 = seg.starts[s];
    const en = o.noAnim ? 'none' : seg.enters[s];
    if (t < s0 - 1e-6 && !o.noAnim) { if (!l.sub) idx += l.words.length; continue; } // this line has not appeared yet
    const q = en === 'none' ? 1 : clamp((t - s0) / dE), p = ease(q);
    const sn = Math.max(1, segN(s)), sf = L.segFirst[s] ?? 0;
    for (const w of l.words) {
      let a = 1, dx = 0, dy = 0, sc = 1, bl = 0, sung = 0, sweep = 0, clipLine = false;
      let rot = 0, wsx = 1, wsy = 1, glowUp = 0, reveal = 1, hideFrom = 0;
      const i = idx, li = i - sf;
      // each word starts a little after the one before it (stagger over the first half)
      const stag = (qq: number) => clamp((qq - (0.5 * li) / Math.max(1, sn - 1)) / 0.5);
      switch (en) {
        case 'pop': { a = clamp(q * 3); sc = 0.3 + 0.7 * backOut(q); break; }
        case 'drop': { a = clamp(q * 5); dy = -(1 - bounceOut(q)) * fs * 3; break; }
        case 'spin': { const v = stag(q), e = ease(v); a = v; rot = (1 - e) * -Math.PI * 0.6; wsx = wsy = 0.4 + 0.6 * e; break; }
        case 'flip': { const v = stag(q); a = clamp(v * 3); wsy = Math.max(0.02, ease(v)); break; }
        case 'stretch': { a = p; wsx = 1 + (1 - p) * 1.6; wsy = 1 - (1 - p) * 0.4; break; }
        case 'shake': { a = clamp(q * 5); dx = Math.sin(q * 46) * (1 - q) * fs * 0.18; break; }
        case 'glow': { a = p; glowUp = 1 - q; break; }
        case 'wave': { const v = stag(q); a = clamp(v * 3); dy = (1 - backOut(v)) * fs * 0.7; break; }
        case 'scatter': { a = p; dx = (rh(i, 1) - 0.5) * fs * 8 * (1 - p); dy = (rh(i, 2) - 0.5) * fs * 5 * (1 - p); rot = (rh(i, 3) - 0.5) * 1.6 * (1 - p); break; }
        case 'slam': { a = clamp(q * 4); const e = 1 - Math.pow(1 - clamp(q / 0.45), 3); sc = 3 - 2 * e; if (q > 0.45) dy = Math.sin((q - 0.45) * 50) * (1 - q) * fs * 0.12; break; }
        case 'flicker': { a = q >= 0.85 ? 1 : (Math.sin(q * 61) + Math.sin(q * 97 + 1.3) > 0.4 ? 1 : 0.15); break; }
        case 'wipe': { reveal = p; break; }
        case 'split': { a = p; dx = (li % 2 ? 1 : -1) * (1 - p) * fs * 4; break; }
        case 'elastic': { a = clamp(q * 4); wsx = elasticOut(q); wsy = 2 - Math.min(1.4, elasticOut(q)); break; }
        case 'fade': a = p; break;
        case 'up': a = p; dy = (1 - p) * fs * 0.7; break;
        case 'down': a = p; dy = -(1 - p) * fs * 0.7; break;
        case 'left': a = p; dx = (1 - p) * fs * 1.5; break;
        case 'right': a = p; dx = -(1 - p) * fs * 1.5; break;
        case 'zin': a = p; sc = 0.7 + 0.3 * p; break;
        case 'zout': a = p; sc = 1.5 - 0.5 * p; break;
        case 'blur': a = p; bl = (1 - p) * fs * 0.25; break;
        case 'bounce': { const b = q - 1, pb = 1 + 2.70158 * b * b * b + 1.70158 * b * b; dy = (1 - pb) * fs; a = clamp(q * 4); break; }
        case 'word':
          if (l.sub) { a = lastA[s] ?? 1; break; }
          a = WT ? clamp((t - WT[i]) / 0.15) : clamp(q * sn - li); break;
        case 'wordup': {
          if (l.sub) { a = lastA[s] ?? 1; break; }
          const v = WT ? clamp((t - WT[i]) / 0.2) : clamp(q * sn - li); a = v; dy = (1 - v) * fs * 0.5; break;
        }
        case 'karaoke': {
          if (l.sub || !WT) break;
          if (st.smooth) {
            // part of the word already sung, from its tap to the next word's tap
            const t1 = Math.min(WT[i + 1] ?? end, WT[i] + 3, end);
            sweep = clamp((t - WT[i]) / Math.max(0.05, t1 - WT[i]));
            break;
          }
          const v = clamp((t - WT[i]) / 0.12); a = 0.35 + 0.65 * v; sung = v; break;
        }
      }
      void clipLine;
      if (!l.sub) { lastA[s] = a; idx++; }
      if (x > 0) {
        switch (ex) {
          case 'fade': a *= 1 - x; break;
          case 'up': dy -= x * fs * 0.7; a *= 1 - x; break;
          case 'down': dy += x * fs * 0.7; a *= 1 - x; break;
          case 'zoom': sc *= 1 - 0.3 * x; a *= 1 - x; break;
          case 'blur': bl += x * fs * 0.25; a *= 1 - x; break;
          case 'pop': sc *= 1 + 0.4 * ease(x); a *= 1 - x; break;
          case 'drop': dy += x * x * fs * 4; a *= 1 - clamp((x - 0.5) * 2); break;
          case 'spin': rot += x * Math.PI * 0.6; wsx *= 1 - 0.6 * x; wsy *= 1 - 0.6 * x; a *= 1 - x; break;
          case 'scatter': dx += (rh(i, 4) - 0.5) * fs * 8 * ease(x); dy += (rh(i, 5) - 0.5) * fs * 5 * ease(x); rot += (rh(i, 6) - 0.5) * 1.6 * x; a *= 1 - x; break;
          case 'left': dx -= ease(x) * fs * 3; a *= 1 - x; break;
          case 'right': dx += ease(x) * fs * 3; a *= 1 - x; break;
          case 'flicker': a *= x <= 0.15 ? 1 : (Math.sin(x * 61) + Math.sin(x * 97 + 1.3) > 0.4 ? 0.15 : 1) * (x > 0.9 ? 0 : 1); break;
          case 'wipe': hideFrom = x; break;
          case 'split': dx += (li % 2 ? 1 : -1) * ease(x) * fs * 4; a *= 1 - x; break;
        }
      }
      if (a <= 0.003) continue;
      ctx.save();
      ctx.globalAlpha = clamp(a) * A0;
      ctx.filter = bl > 0.3 ? `blur(${bl}px)` : 'none';
      // scale around the centre of the text block
      ctx.translate(L.xc + dx - ox, L.yc + dy - oy);
      ctx.scale(sc, sc);
      const px = x0 + w.x - L.xc, py = l.y - L.yc;
      if (rot || wsx !== 1 || wsy !== 1) {
        // turn / squash each word about its own centre
        const cx = px + w.width / 2;
        ctx.translate(cx, py); ctx.rotate(rot); ctx.scale(wsx, wsy); ctx.translate(-cx, -py);
      }
      if (reveal < 1 || hideFrom > 0) {
        // wipe: only the part of the line left of the edge shows (way in), or right of it (way out)
        const lx = x0 - L.xc, edgeIn = lx + l.width * reveal, edgeOut = lx + l.width * hideFrom;
        ctx.beginPath();
        if (reveal < 1) ctx.rect(lx - lfs, py - lfs * 1.5, edgeIn - lx + lfs * (reveal > 0 ? 1 : 0), lfs * 3);
        else ctx.rect(edgeOut, py - lfs * 1.5, l.width + lfs * 2, lfs * 3);
        ctx.clip();
      }
      if (st.outlineWidth > 0) {
        ctx.shadowBlur = 0;
        ctx.strokeStyle = st.outlineColor;
        ctx.lineWidth = (st.outlineWidth * lfs) / 30;
        ctx.strokeText(w.w, px, py);
      }
      ctx.shadowColor = st.shadowColor || '#000';
      ctx.shadowBlur = (lfs * st.shadow) / 100 * 0.4;
      if (glowUp > 0) { ctx.shadowColor = st.shadowColor && st.shadowColor !== '#000000' ? st.shadowColor : st.color; ctx.shadowBlur = Math.max(ctx.shadowBlur, lfs * 1.2 * glowUp); }
      ctx.fillStyle = wordFill(ctx, l, w, st, ly, lfs, px, py, x0 - L.xc, l.width);
      if (sung > 0) {
        ctx.fillStyle = st.hiColor;
        if (st.glow > 0) { ctx.shadowColor = st.hiColor; ctx.shadowBlur = Math.max(ctx.shadowBlur, lfs * (st.glow / 100) * 0.5 * sung); }
      }
      ctx.fillText(w.w, px, py);
      if (sweep > 0) {
        // smooth karaoke: paint the sung part of the word in the sung colour
        ctx.save();
        ctx.beginPath();
        ctx.rect(px - lfs * 0.1, py - lfs, (w.width + lfs * 0.1) * sweep + (sweep >= 1 ? lfs * 0.2 : 0), lfs * 2);
        ctx.clip();
        ctx.fillStyle = st.hiColor;
        if (st.glow > 0) { ctx.shadowColor = st.hiColor; ctx.shadowBlur = Math.max(ctx.shadowBlur, lfs * (st.glow / 100) * 0.5); }
        ctx.fillText(w.w, px, py);
        ctx.restore();
      }
      ctx.restore();
    }
  }
  ctx.restore();
}

/** Which text effect runs at time t: way in, way out, or the look while on screen (null = none). */
export function activeFx(st: LyricStyle, t: number, start: number, end: number): { mode: 'in' | 'out' | 'hold'; fx?: TextFx; p: number } | null {
  const fi = st.fxIn && st.fxIn.on !== false ? st.fxIn : null, fo = st.fxOut && st.fxOut.on !== false ? st.fxOut : null;
  if (fi && t < start + Math.max(0.05, fi.dur)) return { mode: 'in', fx: fi, p: Math.max(0, (t - start) / Math.max(0.05, fi.dur)) };
  if (fo && isFinite(end) && t > end - Math.max(0.05, fo.dur)) return { mode: 'out', fx: fo, p: Math.min(1, (t - (end - Math.max(0.05, fo.dur))) / Math.max(0.05, fo.dur)) };
  if (st.hold && st.hold.on !== false) return { mode: 'hold', p: 1 };
  return null;
}
const sprites = new Map<string, Sprite>();
/** The text on its own canvas: fully shown (for in / out effects), or as it is now (for looks that last). */
function textSprite(L: Layout, ly: Lyric, st: LyricStyle, t: number, start: number, end: number, W: number, H: number, live: boolean): Sprite {
  const key = ly.id + '|' + ly.text + '|' + JSON.stringify(st) + '|' + L.fs + '|' + W + 'x' + H;
  if (!live) { const hit = sprites.get(key); if (hit) return hit; }
  const vb = visBox(L), m = L.fs * 0.45;
  const x = Math.floor(vb.x - m), y = Math.floor(vb.y - m), w = Math.ceil(vb.w + m * 2), h = Math.ceil(vb.h + m * 2);
  const c = document.createElement('canvas');
  c.width = Math.max(2, w); c.height = Math.max(2, h);
  drawLyricAt(c.getContext('2d')!, L, ly, st, live ? t : end - 0.001, start, live ? end : Infinity, { originX: x, originY: y, noAnim: !live, noFx: true, W, H });
  const lines = L.lines.filter((l) => !l.sub).map((l) => ({ y: l.y - y, x0: L.xc - l.width / 2 - x, w: l.width }));
  const S: Sprite = { c, x, y, w: c.width, h: c.height, fs: L.fs, lines };
  if (!live) { if (sprites.size > 60) sprites.delete(sprites.keys().next().value!); sprites.set(key, S); }
  return S;
}

/** Fill of one word: accent colour for *starred* words, line-2 colour, gradient, or the plain colour. */
function wordFill(ctx: CanvasRenderingContext2D, l: Line, w: WordBox, st: LyricStyle, ly: Lyric, lfs: number, px: number, py: number, lineX: number, lineW: number): string | CanvasGradient {
  if (w.accent) return st.accentColor || '#ffd54a';
  const base = l.sub ? st.subColor : l.seg >= 1 && st.line2Color ? st.line2Color : ly.color ?? st.color;
  if (st.fill !== 'gradient' || l.sub) return base;
  const g = st.gradDir === 'h' ? ctx.createLinearGradient(lineX, 0, lineX + lineW, 0) : ctx.createLinearGradient(0, py - lfs * 0.45, 0, py + lfs * 0.45);
  g.addColorStop(0, base);
  g.addColorStop(1, st.color2 || base);
  void px;
  return g;
}

/* ------------------------------ PNG rendering ------------------------------ */
export interface Png { b64: string; x: number; y: number; w: number; h: number }
const strip = (url: string) => url.replace(/^data:image\/png;base64,/, '');

/** The part of the frame a line can reach while it animates (full width, its height plus room for motion). */
/** The text's box as drawn (with its width / height stretch). */
export function visBox(L: Layout) {
  const b = L.bbox;
  if (L.sx === 1 && L.sy === 1) return b;
  return { x: L.xc + (b.x - L.xc) * L.sx, y: L.yc + (b.y - L.yc) * L.sy, w: b.w * L.sx, h: b.h * L.sy };
}

export function lyricBand(L: Layout, W: number, H: number) {
  const m = L.fs * 1.4 * Math.max(1, L.sy);
  const vb = visBox(L);
  const y = Math.max(0, Math.floor(vb.y - m)), y1 = Math.min(H, Math.ceil(vb.y + vb.h + m));
  return { x: 0, y, w: W, h: Math.max(2, y1 - y) };
}

/**
 * The strip of the picture that moving text passes through (all its keyframes and loops), so its
 * export frames stay small.
 */
export function motionBand(L: Layout, mv: Movable, start: number, end: number, W: number, H: number) {
  const len = Math.max(0.01, end - start);
  const ts: number[] = [];
  for (let i = 0; i <= 60; i++) ts.push((len * i) / 60);
  for (const k of mv.keys ?? []) ts.push(Math.min(len, Math.max(0, k.t)));
  let y0 = Infinity, y1 = -Infinity;
  const b = visBox(L), cx = L.xc, cy = L.yc;
  for (const tau of ts) {
    const m = motionAt(mv, tau, len);
    const cs = Math.cos(m.r), sn = Math.sin(m.r);
    for (const [px, py] of [[b.x, b.y], [b.x + b.w, b.y], [b.x, b.y + b.h], [b.x + b.w, b.y + b.h]]) {
      const dx = (px - cx) * m.s, dy = (py - cy) * m.s;
      const y = cy + dx * sn + dy * cs + m.y * H;
      y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
  }
  const mg = L.fs * 1.4 * Math.max(1, L.sy);
  const y = Math.max(0, Math.floor(y0 - mg)), ye = Math.min(H, Math.ceil(y1 + mg));
  if (ye - y < 2) return { x: 0, y: 0, w: W, h: H };
  return { x: 0, y, w: W, h: ye - y };
}

/** dust, petals and other effects that leave the text's own strip */
export function hasTextFx(st: LyricStyle) { return !!((st.fxIn && st.fxIn.on !== false) || (st.fxOut && st.fxOut.on !== false) || (st.hold && st.hold.on !== false)); }

export interface FrameSeq { x: number; y: number; w: number; h: number; frames: { b64: string; dur: number }[] }

/**
 * Renders a line as a list of PNG frames with durations: one frame for every 1/fps step while it
 * animates, and a single frame for each still part. Identical neighbours are merged.
 */
export function lyricFrames(ly: Lyric, st: LyricStyle, W: number, H: number, start: number, end: number, fps: number, mv?: Movable): FrameSeq {
  const probe = document.createElement('canvas').getContext('2d')!;
  const L = layoutLyric(probe, ly, st, W, H);
  const moving = hasMotion(mv);
  // text that moves (or flies apart as dust or petals) can go anywhere, so its frames cover the whole picture
  const wide = WIDE_ANIMS.has(st.enter) || WIDE_ANIMS.has(st.exit) || (ly.segEnters ?? []).some((e) => !!e && WIDE_ANIMS.has(e));
  const band = moving || hasTextFx(st) || wide ? (moving && !hasTextFx(st) && !wide ? motionBand(L, mv!, start, end, W, H) : { x: 0, y: 0, w: W, h: H }) : lyricBand(L, W, H);
  const c = document.createElement('canvas');
  c.width = band.w; c.height = band.h;
  const g = c.getContext('2d')!;
  const ts = new Set<number>([start]);
  const step = 1 / Math.max(10, Math.min(60, fps));
  let budget = st.hold && st.hold.on !== false ? 100000 : 1800;
  if (moving) {
    // moving the whole time: a frame every step (coarser for very long texts)
    const st2 = Math.max(step, (end - start) / 2400);
    for (let t = start; t < end; t += st2) ts.add(+t.toFixed(4));
  }
  for (const [a, b] of animWindows(ly, st, L, start, end)) {
    for (let t = Math.max(start, a); t < Math.min(end, b + step) && budget > 0; t += step, budget--) ts.add(+t.toFixed(4));
    if (b < end) ts.add(+Math.max(start, b).toFixed(4));
  }
  const times = [...ts].filter((t) => t >= start && t < end).sort((a, b) => a - b);
  const frames: { b64: string; dur: number }[] = [];
  for (let k = 0; k < times.length; k++) {
    const t = times[k], next = k + 1 < times.length ? times[k + 1] : end;
    g.clearRect(0, 0, band.w, band.h);
    drawLyricAt(g, L, ly, st, t, start, end, { originX: band.x, originY: band.y, mo: moving ? motionAt(mv, t - start, end - start) : undefined, W, H });
    const b64 = strip(c.toDataURL('image/png'));
    const last = frames[frames.length - 1];
    if (last && last.b64 === b64) last.dur += next - t;
    else frames.push({ b64, dur: next - t });
  }
  return { ...band, frames };
}

/** One still PNG of a line at time t (thumbnails). */
export function lyricPngAt(ly: Lyric, st: LyricStyle, W: number, H: number, t: number, start: number, end: number, mv?: Movable): Png {
  const probe = document.createElement('canvas').getContext('2d')!;
  const L = layoutLyric(probe, ly, st, W, H);
  const moving = hasMotion(mv);
  const band = moving ? motionBand(L, mv!, start, end, W, H) : lyricBand(L, W, H);
  const c = document.createElement('canvas');
  c.width = band.w; c.height = band.h;
  drawLyricAt(c.getContext('2d')!, L, ly, st, t, start, end, { originX: band.x, originY: band.y, mo: moving ? motionAt(mv, t - start, end - start) : undefined, W, H });
  return { b64: strip(c.toDataURL('image/png')), ...band };
}

/* -------------------------------- branding -------------------------------- */
const imgCache = new Map<string, HTMLImageElement | 'loading' | 'error'>();
export function getImage(path: string, onLoad?: () => void): HTMLImageElement | null {
  const c = imgCache.get(path);
  if (c instanceof HTMLImageElement) return c;
  if (c) return null;
  imgCache.set(path, 'loading');
  const im = new Image();
  im.onload = () => { imgCache.set(path, im); onLoad?.(); };
  im.onerror = () => imgCache.set(path, 'error');
  im.src = Api.toUrl(path);
  return null;
}
export function loadImage(path: string): Promise<HTMLImageElement | null> {
  return new Promise((res) => {
    const c = imgCache.get(path);
    if (c instanceof HTMLImageElement) return res(c);
    const im = new Image();
    im.onload = () => { imgCache.set(path, im); res(im); };
    im.onerror = () => res(null);
    im.src = Api.toUrl(path);
  });
}

export function hasBranding(b: Branding): boolean {
  return (b.showChannel && !!b.channelName.trim()) || (b.showLogo && !!b.logoPath) || (b.showCopyright && !!b.copyright.trim());
}

/** Draws the logo + channel name and the copyright line. Returns the logo group's box (for dragging on the player). */
export function drawBranding(ctx: CanvasRenderingContext2D, b: Branding, W: number, H: number, onLoad?: () => void): { x: number; y: number; w: number; h: number } | null {
  if (!hasBranding(b)) return null;
  let box: { x: number; y: number; w: number; h: number } | null = null;
  ctx.save();
  ctx.globalAlpha = clamp(b.opacity);
  ctx.textBaseline = 'middle';
  const m = H * 0.035, size = (H * b.size) / 100;
  const items: { w: number; h: number; draw: (x: number, y: number) => void }[] = [];
  if (b.showLogo && b.logoPath) {
    const im = getImage(b.logoPath, onLoad);
    if (im) { const h = size, w = (im.width / im.height) * h; items.push({ w, h, draw: (x, y) => ctx.drawImage(im, x, y, w, h) }); }
  }
  if (b.showChannel && b.channelName.trim()) {
    const fs = size * 0.55;
    ctx.font = fontStr(b.font, fs, true, false);
    const w = ctx.measureText(b.channelName).width;
    items.push({ w, h: size, draw: (x, y) => { ctx.font = fontStr(b.font, fs, true, false); ctx.textAlign = 'left'; ctx.shadowColor = 'rgba(0,0,0,.7)'; ctx.shadowBlur = fs * 0.3; ctx.fillStyle = '#fff'; ctx.fillText(b.channelName, x, y + size / 2); ctx.shadowBlur = 0; } });
  }
  if (items.length) {
    const gap = size * 0.3, totalW = items.reduce((s, i) => s + i.w, 0) + gap * (items.length - 1);
    let x: number, y: number;
    if (b.x != null && b.y != null) {
      x = (W * b.x) / 100 - totalW / 2;
      y = (H * b.y) / 100 - size / 2;
    } else {
      const left = b.corner === 'tl' || b.corner === 'bl';
      const top = b.corner === 'tl' || b.corner === 'tr';
      x = left ? m : W - m - totalW;
      y = top ? m : H - m - size - (b.showCopyright && b.copyright.trim() ? H * 0.04 : 0);
    }
    box = { x, y, w: totalW, h: size };
    for (const it of items) { it.draw(x, y); x += it.w + gap; }
  }
  if (b.showCopyright && b.copyright.trim()) {
    const fs = H * 0.022;
    ctx.font = fontStr(b.font, fs, false, false);
    ctx.textAlign = 'center';
    ctx.shadowColor = 'rgba(0,0,0,.8)'; ctx.shadowBlur = fs * 0.4;
    ctx.fillStyle = 'rgba(255,255,255,.85)';
    ctx.fillText(b.copyright, W / 2, H - H * 0.03);
  }
  ctx.restore();
  return box;
}

export async function brandingPng(b: Branding, W: number, H: number): Promise<string | null> {
  if (!hasBranding(b)) return null;
  if (b.showLogo && b.logoPath) await loadImage(b.logoPath);
  await document.fonts?.load(fontStr(b.font, 20, true, false), SAMPLE).catch(() => undefined);
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  drawBranding(c.getContext('2d')!, b, W, H);
  return strip(c.toDataURL('image/png'));
}

/* ------------------------------ intro / outro cards ------------------------------ */
/** A card's title and subtitle as text items (own look and animation), for the player and the export. */
export function cardItems(card: Card, cs: number, ce: number): { ly: Lyric; st: LyricStyle; a: number; b: number }[] {
  const out: { ly: Lyric; st: LyricStyle; a: number; b: number }[] = [];
  const mk = (id: string, text: string, a: number): Lyric => ({ id, text, sub: '', start: a, end: ce, y: null, size: null, color: null, words: null });
  if (card.title.trim()) out.push({ ly: mk('card-t', card.title, cs), st: card.style, a: cs, b: ce });
  if (card.subtitle.trim()) { const a = Math.min(ce - 0.2, cs + Math.max(0, card.subDelay)); out.push({ ly: mk('card-s', card.subtitle, a), st: card.subStyle, a, b: ce }); }
  return out;
}
/** Darkening behind a card: fades in and out over half a second. */
export function cardDim(card: Card, t: number, cs: number, ce: number): number {
  return clamp(card.dim) * clamp(Math.min((t - cs) / 0.5, (ce - t) / 0.5));
}
export function cardDimPng(card: Card, W: number, H: number): string {
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d')!;
  g.fillStyle = `rgba(0,0,0,${clamp(card.dim)})`;
  g.fillRect(0, 0, W, H);
  return strip(c.toDataURL('image/png'));
}
