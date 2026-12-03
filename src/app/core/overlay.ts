/**
 * Draws lyrics, branding and title cards. The SAME code draws the live preview and the PNG images
 * that FFmpeg overlays during export, so the picture you check is the picture you get.
 * Tamil shaping is done by the browser engine (correct vowel signs and conjuncts).
 */
import { Api } from './tauri';
import { Branding, Card, EnterAnim, Lyric, LyricStyle } from './models';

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

interface WordBox { w: string; x: number; width: number }
interface Line { words: WordBox[]; y: number; width: number; sub: boolean }
export interface Layout {
  fs: number;
  sfs: number;
  lines: Line[];
  nWords: number;
  bbox: { x: number; y: number; w: number; h: number };
}

const baseSize = (W: number, H: number) => (H > W ? W * 0.085 : W * 0.05);

function wrap(ctx: CanvasRenderingContext2D, text: string, maxW: number, spaceW: number): { words: WordBox[]; width: number }[] {
  const words = text.split(/\s+/).filter(Boolean);
  const rows: { words: WordBox[]; width: number }[] = [];
  let row: WordBox[] = [], rw = 0;
  for (const w of words) {
    const ww = ctx.measureText(w).width;
    if (row.length && rw + spaceW + ww > maxW) { rows.push({ words: row, width: rw }); row = []; rw = 0; }
    row.push({ w, x: rw + (row.length ? spaceW : 0), width: ww });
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
  const main = wrap(ctx, ly.text, W * 0.88, space);
  let sub: { words: WordBox[]; width: number }[] = [];
  if (st.showSub && ly.sub.trim()) {
    ctx.font = fontStr(st.subFont, sfs, st.bold, st.italic);
    (ctx as any).letterSpacing = '0px';
    sub = wrap(ctx, ly.sub, W * 0.88, ctx.measureText(' ').width);
  }
  ctx.restore();
  const lh = fs * (st.lineSpacing / 100), slh = sfs * 1.35, gap = sub.length ? fs * 0.2 : 0;
  const total = main.length * lh + gap + sub.length * slh;
  const yc = H * ((ly.y ?? st.y) / 100);
  let y = yc - total / 2;
  const lines: Line[] = [];
  for (const r of main) { lines.push({ words: r.words, width: r.width, y: y + lh / 2, sub: false }); y += lh; }
  y += gap;
  for (const r of sub) { lines.push({ words: r.words, width: r.width, y: y + slh / 2, sub: true }); y += slh; }
  let minX = W, maxX = 0;
  for (const l of lines) { const x0 = (W - l.width) / 2; minX = Math.min(minX, x0); maxX = Math.max(maxX, x0 + l.width); }
  const pad = fs * 0.55 + st.outlineWidth * fs / 30;
  const x = Math.max(0, Math.floor(minX - pad)), y0 = Math.max(0, Math.floor(yc - total / 2 - pad));
  const x1 = Math.min(W, Math.ceil(maxX + pad)), y1 = Math.min(H, Math.ceil(yc + total / 2 + pad));
  return { fs, sfs, lines, nWords: main.reduce((n, r) => n + r.words.length, 0), bbox: { x, y: y0, w: Math.max(2, x1 - x), h: Math.max(2, y1 - y0) } };
}

export interface DrawOpts {
  alpha?: number;
  dx?: number;
  dy?: number;
  wordAlpha?: (i: number) => number; // main-line words
  subAlpha?: number;
  originX?: number; // subtract from positions (for cropped PNGs)
  originY?: number;
}

export function drawLyric(ctx: CanvasRenderingContext2D, L: Layout, ly: Lyric, st: LyricStyle, W: number, o: DrawOpts = {}) {
  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.lineJoin = 'round';
  const ox = o.originX ?? 0, oy = o.originY ?? 0;
  let idx = 0;
  for (const l of L.lines) {
    const fs = l.sub ? L.sfs : L.fs;
    ctx.font = fontStr(l.sub ? st.subFont : st.font, fs, st.bold, st.italic);
    (ctx as any).letterSpacing = l.sub ? '0px' : (st.letterSpacing * fs) / 50 + 'px';
    const x0 = (W - l.width) / 2;
    for (const w of l.words) {
      const a = (o.alpha ?? 1) * (l.sub ? o.subAlpha ?? 1 : o.wordAlpha ? o.wordAlpha(idx) : 1);
      if (!l.sub) idx++;
      if (a <= 0.003) continue;
      ctx.globalAlpha = clamp(a);
      const px = x0 + w.x - ox + (o.dx ?? 0), py = l.y - oy + (o.dy ?? 0);
      if (st.outlineWidth > 0) {
        ctx.shadowBlur = 0;
        ctx.strokeStyle = st.outlineColor;
        ctx.lineWidth = (st.outlineWidth * fs) / 30;
        ctx.strokeText(w.w, px, py);
      }
      ctx.shadowColor = 'rgba(0,0,0,.8)';
      ctx.shadowBlur = (fs * st.shadow) / 100 * 0.4;
      ctx.fillStyle = l.sub ? st.subColor : ly.color ?? st.color;
      ctx.fillText(w.w, px, py);
    }
  }
  ctx.restore();
}

/** Enter/exit animation state at time t for a line shown from `start` to `end`. */
export function animState(st: LyricStyle, L: Layout, t: number, start: number, end: number) {
  const q = st.enter === 'none' ? 1 : clamp((t - start) / Math.max(0.05, st.enterDur));
  const p = ease(q);
  let alpha = 1, dx = 0, dy = 0, words: number | null = null;
  const dist = slideDistance(st.enter, L.fs);
  switch (st.enter as EnterAnim) {
    case 'fade': alpha = p; break;
    case 'up': alpha = p; dy = (1 - p) * dist; break;
    case 'down': alpha = p; dy = -(1 - p) * dist; break;
    case 'left': alpha = p; dx = (1 - p) * dist; break;
    case 'right': alpha = p; dx = -(1 - p) * dist; break;
    case 'word': words = q * L.nWords; break;
  }
  if (st.exit === 'fade') alpha *= 1 - clamp((t - (end - st.exitDur)) / Math.max(0.05, st.exitDur));
  return { alpha, dx, dy, words };
}
export const slideDistance = (e: EnterAnim, fs: number) => (e === 'left' || e === 'right' ? fs * 2.2 : fs * 0.9);

/* ------------------------------ PNG rendering ------------------------------ */
export interface Png { b64: string; x: number; y: number; w: number; h: number }
const strip = (url: string) => url.replace(/^data:image\/png;base64,/, '');

export function lyricPng(ly: Lyric, st: LyricStyle, W: number, H: number, wordsShown?: number): Png {
  const probe = document.createElement('canvas').getContext('2d')!;
  const L = layoutLyric(probe, ly, st, W, H);
  const c = document.createElement('canvas');
  c.width = L.bbox.w; c.height = L.bbox.h;
  const g = c.getContext('2d')!;
  const wa = wordsShown == null ? undefined : (i: number) => (i < wordsShown ? 1 : 0);
  drawLyric(g, L, ly, st, W, { originX: L.bbox.x, originY: L.bbox.y, wordAlpha: wa, subAlpha: wordsShown == null || wordsShown >= L.nWords ? 1 : 0 });
  return { b64: strip(c.toDataURL('image/png')), ...L.bbox };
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

export function drawBranding(ctx: CanvasRenderingContext2D, b: Branding, W: number, H: number, onLoad?: () => void) {
  if (!hasBranding(b)) return;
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
    const left = b.corner === 'tl' || b.corner === 'bl';
    const top = b.corner === 'tl' || b.corner === 'tr';
    let x = left ? m : W - m - totalW;
    const y = top ? m : H - m - size - (b.showCopyright && b.copyright.trim() ? H * 0.04 : 0);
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
export function drawCard(ctx: CanvasRenderingContext2D, card: Card, st: LyricStyle, W: number, H: number, alpha = 1) {
  ctx.save();
  ctx.fillStyle = `rgba(0,0,0,${0.6 * alpha})`;
  ctx.fillRect(0, 0, W, H);
  ctx.globalAlpha = clamp(alpha);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0,0,0,.7)';
  const tf = H > W ? W * 0.09 : H * 0.085;
  ctx.fillStyle = '#fff';
  const maxW = W * 0.86;
  const drawWrapped = (text: string, family: string, fs: number, bold: boolean, yc: number, color: string) => {
    ctx.font = fontStr(family, fs, bold, false);
    ctx.fillStyle = color;
    ctx.shadowBlur = fs * 0.25;
    const sp = ctx.measureText(' ').width;
    const rows = wrap(ctx, text, maxW, sp);
    const lh = fs * 1.35;
    rows.forEach((r, i) => ctx.fillText(r.words.map((w) => w.w).join(' '), W / 2, yc + (i - (rows.length - 1) / 2) * lh));
    return rows.length * lh;
  };
  const has2 = !!card.subtitle.trim();
  const yc = H * (has2 ? 0.45 : 0.5);
  const h1 = card.title.trim() ? drawWrapped(card.title, st.font, tf, true, yc, '#fff') : 0;
  if (has2) drawWrapped(card.subtitle, st.font, tf * 0.5, false, yc + h1 / 2 + tf * 0.7, 'rgba(255,255,255,.85)');
  ctx.restore();
}
export async function cardPng(card: Card, st: LyricStyle, W: number, H: number): Promise<string> {
  await ensureFonts(st);
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  drawCard(c.getContext('2d')!, card, st, W, H, 1);
  return strip(c.toDataURL('image/png'));
}
