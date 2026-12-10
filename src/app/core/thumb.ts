/**
 * Thumbnails: a stack of layers (pictures, text, badges, shapes, emoji, icons, brush strokes,
 * textures) drawn on a canvas. The same drawing is used on the Thumbnail page and for the saved file.
 * Positions are parts of the thumbnail (0..1), so a design keeps its look at any size.
 */
import { Effect, defaultEffect, uid } from './models';
import { Api } from './tauri';

export type LayerKind = 'image' | 'text' | 'shape' | 'icon' | 'stroke' | 'texture';
export type Blend = 'normal' | 'multiply' | 'screen' | 'overlay' | 'soft-light' | 'color-dodge' | 'lighten' | 'darken' | 'difference' | 'color';

export interface LayerFx {
  outline?: { w: number; color: string } | null; // w: part of the thumbnail height
  shadow?: { blur: number; x: number; y: number; color: string } | null;
  glow?: { blur: number; color: string } | null;
  fade?: number; // soft edges 0..100 (pictures)
}
export interface Stroke { pts: [number, number][]; r: number; erase?: boolean }
export interface ImageData2 {
  src: string; // file path (or data URL in the browser)
  // which part of the picture (0..1)
  crop?: { l: number; t: number; r: number; b: number } | null;
  grade?: Effect | null;
  look?: 'none' | 'bw' | 'duo';
  duo?: [string, string]; // dark and light colour of the two-colour look
  darken?: number; // 0..100
  vignette?: number; // 0..100
  blur?: number; // the whole picture, 0..100
  /** keep a part sharp and blur the rest */
  sharp?: { on: boolean; shape: 'ellipse' | 'rect'; x: number; y: number; w: number; h: number; feather: number; blur: number } | null;
  /** blur painted with the brush (and blur spots) */
  blurPaint?: { strokes: Stroke[]; blur: number } | null;
  /** cut out: an outline drawn around the person, plus brush / eraser touch-ups */
  cut?: { on: boolean; pts: [number, number][]; strokes: Stroke[]; feather: number } | null;
  /** thick border around a cut-out (sticker look) */
  sticker?: { w: number; color: string } | null;
  /** green screen */
  key?: { color: string; sim: number } | null;
}
export interface TextData {
  text: string;
  font: string;
  size: number; // part of the thumbnail height
  bold: boolean;
  italic: boolean;
  color: string;
  colors?: string[] | null; // a colour for each letter (repeats)
  gradient?: [string, string] | null;
  hollow?: boolean; // outline only
  spacing: number; // letter spacing, part of the size
  lineHeight: number; // 1 = the size
  align: 'left' | 'center' | 'right';
  decor?: 'none' | 'box' | 'pill' | 'lines';
  decorColor?: string;
}
export interface ShapeData {
  shape: 'rect' | 'pill' | 'circle' | 'arrow' | 'line' | 'banner' | 'star' | 'burst';
  fill: string | null;
  stroke: string | null;
  strokeW: number;
  radius: number; // 0..1 of the short side
  text?: string; textColor?: string; font?: string; bold?: boolean; text2?: string; // badges
  icon?: string | null; // e.g. the play triangle of a subscribe button
}
export interface IconData { name: string; color: string; fill: boolean }
export interface StrokeData { pts: [number, number][]; w: number; color: string; alpha: number; glow: number; neon: boolean; rough: boolean }
export interface TextureData { name: TextureName; color: string; seed: number; scale: number }
export type TextureName = 'lines' | 'splash' | 'grunge' | 'paper' | 'leak' | 'fog' | 'brush' | 'halftone' | 'fade-white' | 'fade-black';

export interface Layer {
  id: string;
  kind: LayerKind;
  name: string;
  x: number; y: number; // centre (0..1)
  w: number; h: number; // size (0..1 of width / height); text and icons use w as their box
  rot: number; // degrees
  flipH?: boolean; flipV?: boolean;
  opacity: number; // 0..100
  blend: Blend;
  hidden?: boolean;
  locked?: boolean;
  clip?: boolean; // show only inside the layer below
  group?: string | null;
  fx?: LayerFx;
  image?: ImageData2;
  text?: TextData;
  shape?: ShapeData;
  icon?: IconData;
  stroke?: StrokeData;
  texture?: TextureData;
}
export interface Thumb { id: string; name: string; w: number; h: number; bg: string; layers: Layer[] }

export const THUMB_SIZES: { id: string; l: string; w: number; h: number }[] = [
  { id: 'yt', l: 'YouTube 1280×720', w: 1280, h: 720 },
  { id: 'yt4k', l: 'YouTube 4K 3840×2160', w: 3840, h: 2160 },
  { id: 'shorts', l: 'Shorts / Reels 1080×1920', w: 1080, h: 1920 },
  { id: 'sq', l: 'Instagram square 1080×1080', w: 1080, h: 1080 },
  { id: 'ig45', l: 'Instagram 4:5 1080×1350', w: 1080, h: 1350 },
  { id: 'status', l: 'WhatsApp status 1080×1920', w: 1080, h: 1920 },
];
export const BLENDS: Blend[] = ['normal', 'multiply', 'screen', 'overlay', 'soft-light', 'color-dodge', 'lighten', 'darken', 'difference', 'color'];
const CBLEND: Record<Blend, GlobalCompositeOperation> = {
  normal: 'source-over', multiply: 'multiply', screen: 'screen', overlay: 'overlay', 'soft-light': 'soft-light',
  'color-dodge': 'color-dodge', lighten: 'lighten', darken: 'darken', difference: 'difference', color: 'color',
};

/* ------------------------------ new layers ------------------------------ */
const base = (kind: LayerKind, name: string, p: Partial<Layer> = {}): Layer => ({ id: uid(), kind, name, x: 0.5, y: 0.5, w: 0.4, h: 0.2, rot: 0, opacity: 100, blend: 'normal', fx: {}, ...p });
export const newThumb = (name = 'Thumbnail', w = 1280, h = 720): Thumb => ({ id: uid(), name, w, h, bg: '#14121f', layers: [] });
export const newImage = (src: string, name = 'Picture', p: Partial<Layer> = {}): Layer => base('image', name, { w: 1, h: 1, ...p, image: { src, grade: defaultEffect(), look: 'none', darken: 0, vignette: 0, blur: 0, ...(p.image ?? {}) } });
export const newText = (text = 'Song title', p: Partial<Layer> = {}, t: Partial<TextData> = {}): Layer => base('text', text.split('\n')[0].slice(0, 24) || 'Text', {
  w: 0.8, h: 0.2, fx: { outline: { w: 0.006, color: '#000000' }, shadow: { blur: 0.02, x: 0, y: 0.006, color: 'rgba(0,0,0,.6)' } }, ...p,
  text: { text, font: 'Baloo Thambi 2', size: 0.14, bold: true, italic: false, color: '#ffffff', spacing: 0, lineHeight: 1.05, align: 'center', decor: 'none', decorColor: '#e53935', ...t },
});
export const newShape = (s: Partial<ShapeData>, p: Partial<Layer> = {}, name = 'Shape'): Layer => base('shape', name, { ...p, shape: { shape: 'rect', fill: '#ffd54a', stroke: null, strokeW: 0.006, radius: 0.2, ...s } });
export const newIcon = (name: string, color = '#ffffff', p: Partial<Layer> = {}): Layer => base('icon', name, { w: 0.09, h: 0.16, ...p, icon: { name, color, fill: true } });
export const newStroke = (pts: [number, number][], s: Partial<StrokeData> = {}, name = 'Brush'): Layer => base('stroke', name, { x: 0.5, y: 0.5, w: 1, h: 1, stroke: { pts, w: 0.03, color: '#ffeb3b', alpha: 60, glow: 0, neon: false, rough: true, ...s } });
export const newTexture = (name: TextureName, color = '#ffffff', p: Partial<Layer> = {}): Layer => base('texture', TEXTURES.find((t) => t.v === name)?.l ?? name, { w: 1, h: 1, opacity: 70, ...p, texture: { name, color, seed: Math.floor(Math.random() * 1e6), scale: 1 } });

export const TEXTURES: { v: TextureName; l: string }[] = [
  { v: 'lines', l: 'Line pattern' }, { v: 'splash', l: 'Paint splash' }, { v: 'brush', l: 'Brush strokes' }, { v: 'grunge', l: 'Grunge' },
  { v: 'paper', l: 'Paper' }, { v: 'leak', l: 'Light leak' }, { v: 'fog', l: 'Fog / mist' }, { v: 'halftone', l: 'Halftone dots' },
  { v: 'fade-white', l: 'Fade to white' }, { v: 'fade-black', l: 'Fade to black' },
];

/* ------------------------------ icons (drawn here, 24×24) ------------------------------ */
export const ICONS: Record<string, { l: string; d: string; stroke?: boolean }> = {
  play: { l: 'Play', d: 'M8 5v14l11-7z' },
  bell: { l: 'Bell', d: 'M12 22a2.5 2.5 0 0 0 2.5-2.5h-5A2.5 2.5 0 0 0 12 22zM19 17v-6a7 7 0 0 0-5.5-6.8V3a1.5 1.5 0 0 0-3 0v1.2A7 7 0 0 0 5 11v6l-2 2v1h18v-1z' },
  like: { l: 'Like', d: 'M2 21h4V9H2zM23 10a2 2 0 0 0-2-2h-6.3l1-4.6v-.3a1.5 1.5 0 0 0-.5-1L14.2 1 7.6 7.6A2 2 0 0 0 7 9v10a2 2 0 0 0 2 2h9a2 2 0 0 0 1.8-1.2l3-7a2 2 0 0 0 .2-.8z' },
  heart: { l: 'Heart', d: 'M12 21l-1.5-1.3C5 15 2 12.2 2 8.6 2 5.6 4.4 3.3 7.4 3.3c1.7 0 3.4.8 4.6 2.1 1.2-1.3 2.9-2.1 4.6-2.1 3 0 5.4 2.3 5.4 5.3 0 3.6-3 6.4-8.5 11.1z' },
  note: { l: 'Music note', d: 'M12 3v10.6A4 4 0 1 0 14 17V7h4V3z' },
  notes: { l: 'Music notes', d: 'M21 3L9 5.5v10.1A3.5 3.5 0 1 0 11 19V9.2l8-1.7v6.1A3.5 3.5 0 1 0 21 17z' },
  headphones: { l: 'Headphones', d: 'M12 3a9 9 0 0 0-9 9v6a3 3 0 0 0 3 3h2v-8H5v-1a7 7 0 0 1 14 0v1h-3v8h2a3 3 0 0 0 3-3v-6a9 9 0 0 0-9-9z' },
  mic: { l: 'Microphone', d: 'M12 15a3.5 3.5 0 0 0 3.5-3.5v-6a3.5 3.5 0 0 0-7 0v6A3.5 3.5 0 0 0 12 15zM18 11.5a6 6 0 0 1-12 0H4a8 8 0 0 0 7 7.9V22h2v-2.6a8 8 0 0 0 7-7.9z' },
  camera: { l: 'Camera', d: 'M9 3L7.2 5H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-3.2L15 3zm3 15a5 5 0 1 1 0-10 5 5 0 0 1 0 10z' },
  star: { l: 'Star', d: 'M12 2l3.1 6.6 7.2.9-5.3 5 1.4 7.1L12 18.1 5.6 21.6 7 14.5l-5.3-5 7.2-.9z' },
  sparkle: { l: 'Sparkle', d: 'M12 1l2.4 8.6L23 12l-8.6 2.4L12 23l-2.4-8.6L1 12l8.6-2.4z' },
  arrowR: { l: 'Arrow right', d: 'M4 10h11V5l8 7-8 7v-5H4z' },
  arrowL: { l: 'Arrow left', d: 'M20 10H9V5l-8 7 8 7v-5h11z' },
  arrowD: { l: 'Arrow down', d: 'M10 3v12H5l7 8 7-8h-5V3z' },
  arrowCurve: { l: 'Curved arrow', d: 'M3 18c2-8 8-12 15-12V2l5 6-5 6v-4c-5 0-10 3-12 9z' },
  fire: { l: 'Fire', d: 'M13 1s1 3-1 6-5 4-5 9a7 7 0 0 0 14 0c0-4-3-6-3-6s0 3-2 3c0 0 2-6-3-12z' },
  crown: { l: 'Crown', d: 'M2 7l5 4 5-7 5 7 5-4-2 12H4zM4 20h16v2H4z' },
  check: { l: 'Tick', d: 'M9 16.2L4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z' },
  eye: { l: 'Eye', d: 'M12 5C6 5 2 12 2 12s4 7 10 7 10-7 10-7-4-7-10-7zm0 11a4 4 0 1 1 0-8 4 4 0 0 1 0 8z' },
  moon: { l: 'Moon', d: 'M21 13A9 9 0 1 1 11 3a7 7 0 0 0 10 10z' },
  sun: { l: 'Sun', d: 'M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10zM11 1h2v3h-2zM11 20h2v3h-2zM1 11h3v2H1zM20 11h3v2h-3zM4 2.6L6.1 4.7 4.7 6.1 2.6 4zM17.9 19.3l2.1 2.1-1.4 1.4-2.1-2.1zM2.6 20l2.1-2.1 1.4 1.4L4 21.4zM19.3 4.7l2.1-2.1 1.4 1.4-2.1 2.1z' },
  flower: { l: 'Flower', d: 'M12 8a4 4 0 0 1 0-6 4 4 0 0 1 0 6zm0 8a4 4 0 0 1 0 6 4 4 0 0 1 0-6zm4-4a4 4 0 0 1 6 0 4 4 0 0 1-6 0zm-8 0a4 4 0 0 1-6 0 4 4 0 0 1 6 0zm4-2.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z' },
  globe: { l: 'Globe', d: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm6.9 6h-3a15.7 15.7 0 0 0-1.4-3.6A8 8 0 0 1 18.9 8zM12 4c.8 1.2 1.5 2.5 1.9 4h-3.8c.4-1.5 1.1-2.8 1.9-4zM4.3 14a8.2 8.2 0 0 1 0-4h3.4a16.5 16.5 0 0 0 0 4zm.8 2h3a15.7 15.7 0 0 0 1.4 3.6A8 8 0 0 1 5.1 16zm3-8h-3a8 8 0 0 1 4.4-3.6A15.7 15.7 0 0 0 8.1 8zM12 20c-.8-1.2-1.5-2.5-1.9-4h3.8c-.4 1.5-1.1 2.8-1.9 4zm2.3-6H9.7a14.7 14.7 0 0 1 0-4h4.6a14.7 14.7 0 0 1 0 4zm.3 5.6a15.7 15.7 0 0 0 1.4-3.6h3a8 8 0 0 1-4.4 3.6zm1.7-5.6a16.5 16.5 0 0 0 0-4h3.4a8.2 8.2 0 0 1 0 4z' },
  ring: { l: 'Circle', d: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 3a7 7 0 1 1 0 14 7 7 0 0 1 0-14z' },
};
export const EMOJI = ['🔥', '❤️', '😍', '🎵', '🎶', '🎤', '🎧', '👉', '👈', '👇', '⭐', '✨', '💥', '💯', '😱', '😢', '😂', '🥰', '🙏', '🌹', '🌸', '🌺', '🌙', '☀️', '🌧️', '🌊', '🎉', '👑', '💔', '💕', '🎬', '📢', '🆕', '✅', '❗', '❓', '⚡', '🌈', '🕊️', '🪔'];

/* ------------------------------ pictures ------------------------------ */
const imgs = new Map<string, HTMLImageElement>();
let onLoad: (() => void) | null = null;
export function setThumbRedraw(f: (() => void) | null) { onLoad = f; }
export function thumbImage(src: string): HTMLImageElement | null {
  if (!src) return null;
  let im = imgs.get(src);
  if (!im) {
    im = new Image();
    im.crossOrigin = 'anonymous';
    im.onload = () => onLoad?.();
    im.src = Api.toUrl(src);
    imgs.set(src, im);
  }
  return im.complete && im.naturalWidth ? im : null;
}
/** wait until every picture of a thumbnail has loaded (before saving the file) */
export async function thumbReady(t: Thumb) {
  const srcs = t.layers.filter((l) => l.kind === 'image' && l.image?.src).map((l) => l.image!.src);
  await Promise.all(srcs.map((s) => new Promise<void>((res) => {
    const im = thumbImage(s);
    if (im) return res();
    const e = imgs.get(s)!;
    e.addEventListener('load', () => res(), { once: true });
    e.addEventListener('error', () => res(), { once: true });
    setTimeout(res, 8000);
  })));
  await (document as unknown as { fonts: { ready: Promise<unknown> } }).fonts.ready;
}

/* ------------------------------ fixed random numbers ------------------------------ */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const canvas = (w: number, h: number) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };

/* ------------------------------ drawing ------------------------------ */
export interface Box { x: number; y: number; w: number; h: number; rot: number }
/** where each layer was drawn last (for clicking and handles), in thumbnail pixels */
export const lastBoxes = new Map<string, Box>();

/** Draws the whole thumbnail at W × H. `skipHidden` false draws hidden layers too (never used for files). */
export function renderThumb(ctx: CanvasRenderingContext2D, t: Thumb, W: number, H: number) {
  ctx.save();
  ctx.fillStyle = t.bg || '#000';
  ctx.fillRect(0, 0, W, H);
  const ls = t.layers;
  for (let i = 0; i < ls.length; i++) {
    const L = ls[i];
    if (L.hidden || L.clip) continue;
    // layers right above that are clipped to this one
    const clipped: Layer[] = [];
    for (let j = i + 1; j < ls.length && ls[j].clip; j++) if (!ls[j].hidden) clipped.push(ls[j]);
    if (!clipped.length) { drawLayer(ctx, L, W, H); continue; }
    const c = canvas(W, H), g = c.getContext('2d')!;
    drawLayer(g, { ...L, opacity: 100, blend: 'normal' }, W, H);
    for (const k of clipped) { g.save(); g.globalCompositeOperation = 'source-atop'; drawLayer(g, { ...k, blend: 'normal' }, W, H, true); g.restore(); }
    ctx.save();
    ctx.globalAlpha = clamp(L.opacity / 100);
    ctx.globalCompositeOperation = CBLEND[L.blend] ?? 'source-over';
    ctx.drawImage(c, 0, 0);
    ctx.restore();
  }
  ctx.restore();
}

/** One layer, with its place, turn, flip, see-through, blend and layer effects. */
function drawLayer(ctx: CanvasRenderingContext2D, L: Layer, W: number, H: number, keepComposite = false) {
  const bw = L.w * W, bh = L.h * H;
  const cx = L.x * W, cy = L.y * H;
  // the content on its own canvas (effects like outline and glow need its outline)
  const pad = Math.ceil(Math.max(W, H) * 0.06);
  const art = content(L, W, H, bw, bh);
  if (!art) return;
  const aw = art.width, ah = art.height;
  lastBoxes.set(L.id, { x: cx - art.boxW / 2, y: cy - art.boxH / 2, w: art.boxW, h: art.boxH, rot: L.rot });
  const fx = L.fx ?? {};
  const c = canvas(aw + pad * 2, ah + pad * 2), g = c.getContext('2d')!;
  // glow, shadow and outline go under the content
  if (fx.outline && fx.outline.w > 0 && L.kind !== 'text') outlineOf(g, art.c, pad, pad, fx.outline.w * H, fx.outline.color);
  if (fx.glow && fx.glow.blur > 0) { g.save(); g.shadowColor = fx.glow.color; g.shadowBlur = fx.glow.blur * H; g.drawImage(art.c, pad, pad); g.drawImage(art.c, pad, pad); g.restore(); }
  if (fx.shadow && (fx.shadow.blur > 0 || fx.shadow.x || fx.shadow.y)) {
    g.save(); g.shadowColor = fx.shadow.color; g.shadowBlur = fx.shadow.blur * H; g.shadowOffsetX = fx.shadow.x * H; g.shadowOffsetY = fx.shadow.y * H;
    g.drawImage(art.c, pad, pad); g.restore();
  }
  g.drawImage(art.c, pad, pad);
  ctx.save();
  if (!keepComposite) ctx.globalCompositeOperation = CBLEND[L.blend] ?? 'source-over';
  ctx.globalAlpha = clamp(L.opacity / 100);
  ctx.translate(cx, cy);
  if (L.rot) ctx.rotate((L.rot * Math.PI) / 180);
  ctx.scale(L.flipH ? -1 : 1, L.flipV ? -1 : 1);
  ctx.drawImage(c, -aw / 2 - pad + art.ox, -ah / 2 - pad + art.oy);
  ctx.restore();
}

/** a thick border around whatever is drawn on `src` (sticker look, outlines of pictures and shapes) */
function outlineOf(g: CanvasRenderingContext2D, src: HTMLCanvasElement, x: number, y: number, w: number, color: string) {
  const sil = canvas(src.width, src.height), s = sil.getContext('2d')!;
  s.drawImage(src, 0, 0);
  s.globalCompositeOperation = 'source-in'; s.fillStyle = color; s.fillRect(0, 0, sil.width, sil.height);
  const n = 24;
  for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; g.drawImage(sil, x + Math.cos(a) * w, y + Math.sin(a) * w); }
  g.drawImage(sil, x, y);
}

interface Art { c: HTMLCanvasElement; width: number; height: number; boxW: number; boxH: number; ox: number; oy: number }
function content(L: Layer, W: number, H: number, bw: number, bh: number): Art | null {
  const wrap = (c: HTMLCanvasElement, boxW = c.width, boxH = c.height, ox = 0, oy = 0): Art => ({ c, width: c.width, height: c.height, boxW, boxH, ox, oy });
  switch (L.kind) {
    case 'image': { const c = imageArt(L.image!, bw, bh, H); return c ? wrap(c) : null; }
    case 'text': return textArt(L, W, H);
    case 'shape': return wrap(shapeArt(L.shape!, bw, bh, H));
    case 'icon': {
      const c = canvas(bw, bh), g = c.getContext('2d')!, ic = ICONS[L.icon!.name];
      if (!ic) return null;
      const s = Math.min(bw, bh) / 24;
      g.translate((bw - 24 * s) / 2, (bh - 24 * s) / 2); g.scale(s, s);
      g.fillStyle = L.icon!.color; g.fill(new Path2D(ic.d), 'evenodd');
      return wrap(c);
    }
    case 'stroke': return wrap(strokeArt(L.stroke!, W, H));
    case 'texture': return wrap(textureArt(L.texture!, bw, bh));
  }
  return null;
}

/* ---- pictures: crop, grade, looks, blur (all, part, painted), cut out, sticker border, green screen */
function imageArt(d: ImageData2, bw: number, bh: number, H: number): HTMLCanvasElement | null {
  const im = thumbImage(d.src);
  if (!im) return null;
  const cr = d.crop ?? { l: 0, t: 0, r: 0, b: 0 };
  const sx = im.naturalWidth * cr.l, sy = im.naturalHeight * cr.t, sw = im.naturalWidth * (1 - cr.l - cr.r), sh = im.naturalHeight * (1 - cr.t - cr.b);
  const c = canvas(bw, bh), g = c.getContext('2d')!;
  // fill the box like "Fill" (no stretching)
  const k = Math.max(bw / sw, bh / sh), dw = sw * k, dh = sh * k;
  const draw = (gg: CanvasRenderingContext2D, filter: string) => { gg.filter = filter; gg.drawImage(im, sx, sy, sw, sh, (bw - dw) / 2, (bh - dh) / 2, dw, dh); gg.filter = 'none'; };
  const e = d.grade ?? defaultEffect();
  const f: string[] = [];
  if (e.brightness) f.push(`brightness(${1 + e.brightness})`);
  if (e.contrast !== 1) f.push(`contrast(${e.contrast})`);
  if (e.saturation !== 1) f.push(`saturate(${e.saturation})`);
  if (e.hue) f.push(`hue-rotate(${e.hue}deg)`);
  if (e.grayscale || d.look === 'bw' || d.look === 'duo') f.push('grayscale(1)');
  if (e.sepia) f.push('sepia(1)');
  const base = f.join(' ') || 'none';
  const blurAll = (d.blur ?? 0) / 100 * bw * 0.03;
  draw(g, blurAll > 0.3 ? `${base === 'none' ? '' : base + ' '}blur(${blurAll}px)` : base);
  // keep a part sharp: blur everything, then the sharp part on top with a soft edge
  if (d.sharp?.on) {
    const b = Math.max(1, (d.sharp.blur / 100) * bw * 0.03);
    const sharp = canvas(bw, bh), sg = sharp.getContext('2d')!; sg.drawImage(c, 0, 0);
    g.clearRect(0, 0, bw, bh); draw(g, `${base === 'none' ? '' : base + ' '}blur(${b}px)`);
    const m = canvas(bw, bh), mg = m.getContext('2d')!;
    mg.filter = `blur(${(d.sharp.feather / 100) * Math.min(bw, bh) * 0.08 + 0.5}px)`;
    mg.fillStyle = '#fff'; mg.beginPath();
    const s = d.sharp;
    if (s.shape === 'rect') mg.rect((s.x - s.w / 2) * bw, (s.y - s.h / 2) * bh, s.w * bw, s.h * bh);
    else mg.ellipse(s.x * bw, s.y * bh, (s.w / 2) * bw, (s.h / 2) * bh, 0, 0, Math.PI * 2);
    mg.fill();
    sg.globalCompositeOperation = 'destination-in'; sg.drawImage(m, 0, 0);
    g.drawImage(sharp, 0, 0);
  }
  // blur painted with the brush
  if (d.blurPaint && d.blurPaint.strokes.length) {
    const b = Math.max(1, (d.blurPaint.blur / 100) * bw * 0.03);
    const bl = canvas(bw, bh), bg = bl.getContext('2d')!; bg.filter = `blur(${b}px)`; bg.drawImage(c, 0, 0); bg.filter = 'none';
    const m = strokeMask(d.blurPaint.strokes, bw, bh, 2);
    bg.globalCompositeOperation = 'destination-in'; bg.drawImage(m, 0, 0);
    g.drawImage(bl, 0, 0);
  }
  if (d.look === 'duo') {
    const [dk, lt] = d.duo ?? ['#2b1055', '#ffcc33'];
    g.save(); g.globalCompositeOperation = 'multiply'; g.fillStyle = lt; g.fillRect(0, 0, bw, bh);
    g.globalCompositeOperation = 'screen'; g.fillStyle = dk; g.fillRect(0, 0, bw, bh); g.restore();
  }
  if (d.darken) { g.fillStyle = `rgba(0,0,0,${d.darken / 100})`; g.fillRect(0, 0, bw, bh); }
  if (d.vignette) {
    const v = g.createRadialGradient(bw / 2, bh / 2, Math.min(bw, bh) * 0.3, bw / 2, bh / 2, Math.hypot(bw, bh) / 2);
    v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, `rgba(0,0,0,${d.vignette / 100})`);
    g.fillStyle = v; g.fillRect(0, 0, bw, bh);
  }
  // green screen
  if (d.key) {
    const m = /^#?([0-9a-f]{6})$/i.exec(d.key.color);
    if (m) {
      const n = parseInt(m[1], 16), kr = n >> 16, kg = (n >> 8) & 255, kb = n & 255, lim = (d.key.sim / 100) * 255 * 1.2;
      const px = g.getImageData(0, 0, bw, bh), a = px.data;
      for (let i = 0; i < a.length; i += 4) { const dd = Math.hypot(a[i] - kr, a[i + 1] - kg, a[i + 2] - kb); if (dd < lim) a[i + 3] = dd < lim * 0.7 ? 0 : Math.round(255 * (dd - lim * 0.7) / (lim * 0.3)); }
      g.putImageData(px, 0, 0);
    }
  }
  // cut out: keep only inside the outline (+ brush, - eraser)
  if (d.cut?.on && (d.cut.pts.length > 2 || d.cut.strokes.some((s) => !s.erase))) {
    const m = canvas(bw, bh), mg = m.getContext('2d')!;
    mg.fillStyle = '#fff';
    if (d.cut.pts.length > 2) { mg.beginPath(); d.cut.pts.forEach(([x, y], i) => (i ? mg.lineTo(x * bw, y * bh) : mg.moveTo(x * bw, y * bh))); mg.closePath(); mg.fill(); }
    paintStrokes(mg, d.cut.strokes, bw, bh);
    let mask = m;
    if (d.cut.feather > 0) { mask = canvas(bw, bh); const fg = mask.getContext('2d')!; fg.filter = `blur(${(d.cut.feather / 100) * Math.min(bw, bh) * 0.02 + 0.3}px)`; fg.drawImage(m, 0, 0); }
    g.save(); g.globalCompositeOperation = 'destination-in'; g.drawImage(mask, 0, 0); g.restore();
  }
  if (d.sticker && d.sticker.w > 0) {
    const sw = Math.ceil(d.sticker.w * H), out = canvas(bw + sw * 2, bh + sw * 2), og = out.getContext('2d')!;
    outlineOf(og, c, sw, sw, sw, d.sticker.color);
    og.drawImage(c, sw, sw);
    return out;
  }
  return c;
}
/** white where strokes paint, cleared where the eraser goes */
function strokeMask(strokes: Stroke[], bw: number, bh: number, soft = 0): HTMLCanvasElement {
  const m = canvas(bw, bh), g = m.getContext('2d')!;
  if (soft) g.filter = `blur(${soft}px)`;
  g.fillStyle = '#fff';
  paintStrokes(g, strokes, bw, bh);
  return m;
}
function paintStrokes(g: CanvasRenderingContext2D, strokes: Stroke[], bw: number, bh: number) {
  for (const s of strokes) {
    g.save();
    g.globalCompositeOperation = s.erase ? 'destination-out' : 'source-over';
    g.strokeStyle = '#fff'; g.lineCap = 'round'; g.lineJoin = 'round'; g.lineWidth = Math.max(1, s.r * 2 * bw);
    g.beginPath();
    s.pts.forEach(([x, y], i) => (i ? g.lineTo(x * bw, y * bh) : g.moveTo(x * bw, y * bh)));
    if (s.pts.length === 1) g.lineTo(s.pts[0][0] * bw + 0.1, s.pts[0][1] * bh);
    g.stroke();
    g.restore();
  }
}

/* ---- text: colour per letter, gradient, hollow, box / pill / side lines */
const graphemes = (s: string): string[] => {
  const Seg = (Intl as unknown as { Segmenter?: new (l: string, o: { granularity: string }) => { segment(s: string): Iterable<{ segment: string }> } }).Segmenter;
  return Seg ? [...new Seg('ta', { granularity: 'grapheme' }).segment(s)].map((x) => x.segment) : [...s];
};
function textArt(L: Layer, W: number, H: number): Art | null {
  const t = L.text!;
  const fs = Math.max(4, t.size * H);
  const font = `${t.italic ? 'italic ' : ''}${t.bold ? 700 : 400} ${fs}px "${t.font}", "Nirmala UI", "Noto Sans Tamil", "Segoe UI Emoji", sans-serif`;
  const probe = canvas(2, 2).getContext('2d')!;
  probe.font = font;
  const sp = t.spacing * fs;
  const lines = t.text.split('\n').map((ln) => {
    const gs = graphemes(ln);
    const ws = gs.map((g) => probe.measureText(g).width + sp);
    return { gs, ws, w: ws.reduce((a, b) => a + b, 0) - (gs.length ? sp : 0) };
  });
  const lh = fs * t.lineHeight;
  const tw = Math.max(1, ...lines.map((l) => l.w)), th = lh * lines.length;
  const decor = t.decor ?? 'none';
  const padX = decor === 'none' ? 0 : decor === 'lines' ? fs * 1.6 : fs * 0.45, padY = decor === 'none' || decor === 'lines' ? 0 : fs * 0.22;
  const ow = (L.fx?.outline?.w ?? 0) * H;
  const m = Math.ceil(ow + fs * 0.15);
  const cw = tw + padX * 2 + m * 2, ch = th + padY * 2 + m * 2;
  const c = canvas(cw, ch), g = c.getContext('2d')!;
  g.font = font; g.textBaseline = 'middle'; g.lineJoin = 'round';
  if (decor === 'box' || decor === 'pill') {
    g.fillStyle = t.decorColor ?? '#e53935';
    g.beginPath();
    const r = decor === 'pill' ? (th + padY * 2) / 2 : fs * 0.12;
    g.roundRect(m, m, tw + padX * 2, th + padY * 2, r);
    g.fill();
  }
  if (decor === 'lines') {
    g.strokeStyle = t.decorColor ?? t.color; g.lineWidth = Math.max(1, fs * 0.06);
    const y = m + th / 2;
    g.beginPath(); g.moveTo(m, y); g.lineTo(m + fs * 1.3, y); g.moveTo(cw - m - fs * 1.3, y); g.lineTo(cw - m, y); g.stroke();
  }
  let k = 0;
  lines.forEach((ln, li) => {
    const x0 = m + padX + (t.align === 'left' ? 0 : t.align === 'right' ? tw - ln.w : (tw - ln.w) / 2);
    const y = m + padY + lh * li + lh / 2;
    let x = x0;
    const grad = t.gradient ? (() => { const gr = g.createLinearGradient(0, y - fs / 2, 0, y + fs / 2); gr.addColorStop(0, t.gradient![0]); gr.addColorStop(1, t.gradient![1]); return gr; })() : null;
    ln.gs.forEach((ch2, i) => {
      const col = t.colors && t.colors.length ? t.colors[k % t.colors.length] : t.color;
      if (ow > 0 && L.fx?.outline) { g.strokeStyle = L.fx.outline.color; g.lineWidth = ow * 2; g.strokeText(ch2, x, y); }
      if (t.hollow) { g.strokeStyle = col; g.lineWidth = Math.max(1.5, fs * 0.05); g.strokeText(ch2, x, y); }
      else { g.fillStyle = grad && !(t.colors && t.colors.length) ? grad : col; g.fillText(ch2, x, y); }
      if (ch2.trim()) k++;
      x += ln.ws[i];
    });
  });
  return { c, width: cw, height: ch, boxW: cw, boxH: ch, ox: 0, oy: 0 };
}

/* ---- badges and shapes */
function shapeArt(s: ShapeData, bw: number, bh: number, H: number): HTMLCanvasElement {
  const c = canvas(bw, bh), g = c.getContext('2d')!;
  const sw = s.stroke ? Math.max(1, s.strokeW * H) : 0, r = Math.min(bw, bh) * clamp(s.radius, 0, 0.5);
  g.beginPath();
  const x = sw / 2, y = sw / 2, w = bw - sw, h = bh - sw;
  switch (s.shape) {
    case 'rect': g.roundRect(x, y, w, h, r); break;
    case 'pill': g.roundRect(x, y, w, h, h / 2); break;
    case 'circle': g.ellipse(bw / 2, bh / 2, w / 2, h / 2, 0, 0, Math.PI * 2); break;
    case 'arrow': g.moveTo(x, y + h * 0.3); g.lineTo(x + w * 0.6, y + h * 0.3); g.lineTo(x + w * 0.6, y); g.lineTo(x + w, y + h / 2); g.lineTo(x + w * 0.6, y + h); g.lineTo(x + w * 0.6, y + h * 0.7); g.lineTo(x, y + h * 0.7); g.closePath(); break;
    case 'line': g.rect(x, y + h * 0.4, w, h * 0.2); break;
    case 'banner': g.moveTo(x, y); g.lineTo(x + w, y); g.lineTo(x + w - h * 0.35, y + h / 2); g.lineTo(x + w, y + h); g.lineTo(x, y + h); g.lineTo(x + h * 0.35, y + h / 2); g.closePath(); break;
    case 'star': case 'burst': {
      const n = s.shape === 'star' ? 5 : 14, ro = Math.min(w, h) / 2, ri = ro * (s.shape === 'star' ? 0.45 : 0.78);
      for (let i = 0; i < n * 2; i++) { const a = (i / (n * 2)) * Math.PI * 2 - Math.PI / 2, rr = i % 2 ? ri : ro; const px = bw / 2 + Math.cos(a) * rr * (w / Math.min(w, h)), py = bh / 2 + Math.sin(a) * rr * (h / Math.min(w, h)); i ? g.lineTo(px, py) : g.moveTo(px, py); }
      g.closePath(); break;
    }
  }
  if (s.fill) { g.fillStyle = s.fill; g.fill(); }
  if (s.stroke) { g.strokeStyle = s.stroke; g.lineWidth = sw; g.stroke(); }
  // label text (badges): one or two lines
  let ix = 0;
  if (s.icon && ICONS[s.icon]) {
    const sz = bh * 0.55, sc = sz / 24;
    g.save(); g.translate(bh * 0.25, (bh - sz) / 2); g.scale(sc, sc); g.fillStyle = s.textColor ?? '#fff'; g.fill(new Path2D(ICONS[s.icon].d)); g.restore();
    ix = bh * 0.7;
  }
  if (s.text) {
    const lines = [s.text, s.text2].filter(Boolean) as string[];
    const fsz = Math.min(bh / (lines.length === 2 ? 2.3 : 1.6), (bw - ix) / Math.max(2, Math.max(...lines.map((l) => l.length)) * 0.62));
    g.fillStyle = s.textColor ?? '#111'; g.textAlign = 'center'; g.textBaseline = 'middle';
    lines.forEach((ln, i) => {
      const big = i === 0 && lines.length === 2 && /^\d/.test(ln);
      const f2 = big ? fsz * 1.25 : lines.length === 2 && i === 1 ? fsz * 0.7 : fsz;
      g.font = `${s.bold === false ? 400 : 800} ${f2}px "${s.font ?? 'Poppins'}", "Nirmala UI", sans-serif`;
      g.fillText(ln, ix + (bw - ix) / 2, lines.length === 2 ? bh * (i === 0 ? 0.4 : 0.78) : bh / 2);
    });
  }
  return c;
}

/* ---- highlight brush: marker, see-through, glow / neon, rough edge */
function strokeArt(s: StrokeData, W: number, H: number): HTMLCanvasElement {
  const c = canvas(W, H), g = c.getContext('2d')!;
  if (s.pts.length < 1) return c;
  const lw = Math.max(1, s.w * H);
  const path = () => { g.beginPath(); s.pts.forEach(([x, y], i) => (i ? g.lineTo(x * W, y * H) : g.moveTo(x * W, y * H))); if (s.pts.length === 1) g.lineTo(s.pts[0][0] * W + 0.5, s.pts[0][1] * H); };
  g.lineCap = s.rough ? 'butt' : 'round'; g.lineJoin = 'round';
  g.globalAlpha = clamp(s.alpha / 100);
  if (s.glow > 0 || s.neon) { g.shadowColor = s.color; g.shadowBlur = (s.glow / 100) * lw * 2 + (s.neon ? lw : 0); }
  g.strokeStyle = s.color; g.lineWidth = lw; path(); g.stroke();
  if (s.rough) {
    // a few thinner passes so the edge looks like a real marker
    const R = rng(Math.round(s.pts[0][0] * 1e6));
    for (let k = 0; k < 3; k++) {
      g.save(); g.globalAlpha *= 0.5; g.lineWidth = lw * (0.35 + R() * 0.3);
      g.translate((R() - 0.5) * lw * 0.3, (R() - 0.5) * lw * 0.45); path(); g.stroke(); g.restore();
    }
  }
  if (s.neon) { g.shadowBlur = lw * 0.6; g.shadowColor = s.color; g.globalAlpha = 1; g.strokeStyle = '#ffffff'; g.lineWidth = lw * 0.3; path(); g.stroke(); }
  return c;
}

/* ---- textures (drawn, not files) */
function textureArt(t: TextureData, bw: number, bh: number): HTMLCanvasElement {
  const c = canvas(bw, bh), g = c.getContext('2d')!, R = rng(t.seed), col = t.color, sc = Math.max(0.2, t.scale);
  switch (t.name) {
    case 'lines': { g.fillStyle = col; const step = Math.max(3, bh / 90 * sc); for (let y = 0; y < bh; y += step) g.fillRect(0, y, bw, step * 0.4); break; }
    case 'halftone': { g.fillStyle = col; const step = Math.max(6, bw / 70 * sc); for (let y = 0; y < bh; y += step) for (let x = 0; x < bw; x += step) { const r = step * 0.45 * (x / bw); g.beginPath(); g.arc(x + (Math.floor(y / step) % 2 ? step / 2 : 0), y, r, 0, Math.PI * 2); g.fill(); } break; }
    case 'splash': {
      g.fillStyle = col;
      for (let i = 0; i < 9; i++) {
        const x = R() * bw, y = R() * bh, r = (0.08 + R() * 0.18) * Math.min(bw, bh) * sc;
        g.beginPath();
        for (let k = 0; k <= 26; k++) { const a = (k / 26) * Math.PI * 2, rr = r * (0.7 + R() * 0.6); k ? g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr) : g.moveTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); }
        g.fill();
        for (let k = 0; k < 14; k++) { const a = R() * Math.PI * 2, d = r * (1.1 + R() * 1.2); g.beginPath(); g.arc(x + Math.cos(a) * d, y + Math.sin(a) * d, r * (0.03 + R() * 0.08), 0, Math.PI * 2); g.fill(); }
      }
      break;
    }
    case 'brush': {
      g.strokeStyle = col; g.lineCap = 'round';
      for (let i = 0; i < 6; i++) {
        const y = R() * bh, w = (0.04 + R() * 0.08) * bh * sc;
        for (let k = 0; k < 6; k++) { g.globalAlpha = 0.25 + R() * 0.35; g.lineWidth = w * (0.3 + R() * 0.7); g.beginPath(); g.moveTo(-10, y + (R() - 0.5) * w); g.bezierCurveTo(bw * 0.3, y + (R() - 0.5) * w * 2, bw * 0.7, y + (R() - 0.5) * w * 2, bw + 10, y + (R() - 0.5) * w); g.stroke(); }
      }
      g.globalAlpha = 1;
      break;
    }
    case 'grunge': {
      g.fillStyle = col;
      const n = Math.round(bw * bh / 600);
      for (let i = 0; i < n; i++) { g.globalAlpha = R() * 0.6; const r = R() * 2.2 * sc; g.fillRect(R() * bw, R() * bh, r, r); }
      for (let i = 0; i < 40; i++) { g.globalAlpha = R() * 0.25; g.lineWidth = R() * 1.5; g.strokeStyle = col; g.beginPath(); const x = R() * bw, y = R() * bh; g.moveTo(x, y); g.lineTo(x + (R() - 0.5) * bw * 0.2, y + (R() - 0.5) * bh * 0.2); g.stroke(); }
      g.globalAlpha = 1;
      break;
    }
    case 'paper': {
      g.fillStyle = col; g.globalAlpha = 0.85; g.fillRect(0, 0, bw, bh);
      const n = Math.round(bw * bh / 300);
      for (let i = 0; i < n; i++) { g.globalAlpha = R() * 0.08; g.fillStyle = R() > 0.5 ? '#000' : '#fff'; g.fillRect(R() * bw, R() * bh, 1.5, 1.5); }
      g.globalAlpha = 1;
      break;
    }
    case 'leak': {
      for (let i = 0; i < 3; i++) {
        const x = R() * bw, y = R() * bh, r = (0.3 + R() * 0.4) * Math.max(bw, bh) * sc;
        const gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, col); gr.addColorStop(1, 'rgba(0,0,0,0)');
        g.globalAlpha = 0.6; g.fillStyle = gr; g.fillRect(0, 0, bw, bh);
      }
      g.globalAlpha = 1;
      break;
    }
    case 'fog': {
      for (let i = 0; i < 14; i++) {
        const x = R() * bw, y = bh * (0.35 + R() * 0.7), r = (0.2 + R() * 0.35) * bw * sc;
        const gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, col); gr.addColorStop(1, 'rgba(255,255,255,0)');
        g.globalAlpha = 0.35; g.fillStyle = gr; g.fillRect(0, 0, bw, bh);
      }
      g.globalAlpha = 1;
      break;
    }
    case 'fade-white': case 'fade-black': {
      const gr = g.createLinearGradient(0, bh * (1 - 0.6 * sc), 0, bh);
      const cc = t.name === 'fade-white' ? '255,255,255' : '0,0,0';
      gr.addColorStop(0, `rgba(${cc},0)`); gr.addColorStop(1, `rgba(${cc},1)`);
      g.fillStyle = gr; g.fillRect(0, 0, bw, bh);
      break;
    }
  }
  return c;
}

/* ------------------------------ saving the file ------------------------------ */
/** JPG under the size limit (or PNG): the best quality that fits. */
export async function thumbFile(t: Thumb, type: 'jpg' | 'png', maxBytes = 2 * 1024 * 1024, W = t.w, H = t.h): Promise<{ url: string; bytes: number; quality: number }> {
  await thumbReady(t);
  const c = canvas(W, H), g = c.getContext('2d')!;
  renderThumb(g, t, W, H);
  if (type === 'png') { const url = c.toDataURL('image/png'); return { url, bytes: Math.round(url.length * 0.75), quality: 1 }; }
  let q = 0.95, url = '';
  for (; q >= 0.4; q -= 0.05) { url = c.toDataURL('image/jpeg', q); if (url.length * 0.75 <= maxBytes) break; }
  return { url, bytes: Math.round(url.length * 0.75), quality: q };
}

/* ------------------------------ ready-made designs ------------------------------ */
export interface ThumbStart { bg?: string | null; title: string; title2?: string; credits?: string; photo?: string | null }
export const THUMB_TEMPLATES: { id: string; name: string; make: (s: ThumbStart, w: number, h: number) => Thumb }[] = [
  { id: 'sticker', name: 'Sticker cut-out', make: (s, w, h) => tpl(w, h, '#3b0a5c', [
    newTexture('lines', '#9b30ff', { opacity: 55 }),
    newTexture('splash', '#ffb300', { opacity: 90, x: 0.75, w: 0.6 }),
    ...(s.photo ? [newImage(s.photo, 'Singer', { x: 0.72, y: 0.55, w: 0.42, h: 0.95, image: { src: s.photo, look: 'bw', sticker: { w: 0.012, color: '#ffffff' }, cut: { on: false, pts: [], strokes: [], feather: 10 } } })] : []),
    newText(s.title.toUpperCase(), { x: 0.3, y: 0.45, w: 0.55 }, { font: 'Bungee', size: 0.16, colors: ['#ff6d00', '#ffe600', '#e91e63', '#ff9800', '#00e5ff'], hollow: false }),
    newShape({ shape: 'pill', fill: '#ffeb3b', text: 'NEW SONG', textColor: '#1a1a1a' }, { x: 0.17, y: 0.13, w: 0.2, h: 0.07 }, 'Badge'),
  ]) },
  { id: 'fog', name: 'Fog poster', make: (s, w, h) => tpl(w, h, '#cfd6dc', [
    ...(s.bg ? [newImage(s.bg, 'Background', { image: { src: s.bg, look: 'none', darken: 0, vignette: 20 } })] : []),
    newTexture('fog', '#ffffff', { opacity: 85 }),
    newText(s.title, { x: 0.5, y: 0.3, w: 0.7 }, { font: 'Catamaran', size: 0.15, color: '#5a3b2e' }),
    newText(s.title2 ?? '', { x: 0.5, y: 0.45, w: 0.6 }, { font: 'Poppins', size: 0.045, color: '#5a3b2e', spacing: 0.15, bold: true }),
    newText(s.credits ?? '', { x: 0.5, y: 0.55, w: 0.7 }, { font: 'Inter', size: 0.022, color: '#4a4a4a', lineHeight: 1.4 }),
  ]) },
  { id: 'film', name: 'Two-person film title', make: (s, w, h) => tpl(w, h, '#1a0b05', [
    ...(s.bg ? [newImage(s.bg, 'Scene', { image: { src: s.bg, look: 'none', vignette: 45, darken: 10 } })] : []),
    newTexture('fade-black', '#000', { opacity: 70 }),
    newText(s.title.toUpperCase(), { x: 0.5, y: 0.1, w: 0.95 }, { font: 'Oswald', size: 0.14, color: '#ffffff', spacing: 0.06 }),
    newText('LYRIC\nVIDEO', { x: 0.08, y: 0.85, w: 0.14 }, { font: 'Oswald', size: 0.07, color: '#ffffff', align: 'left' }),
    newText(s.title2 ?? '', { x: 0.82, y: 0.82, w: 0.3 }, { font: 'Baloo Thambi 2', size: 0.08, color: '#ffffff' }),
  ]) },
  { id: 'behind', name: 'Text behind person', make: (s, w, h) => tpl(w, h, '#ff8f00', [
    newTexture('brush', '#ff6f00', { opacity: 90 }),
    newText(s.title, { x: 0.5, y: 0.2, w: 0.95 }, { font: 'Permanent Marker', size: 0.2, color: '#5e35b1' }),
    ...(s.photo ? [newImage(s.photo, 'Person (cut out)', { x: 0.5, y: 0.62, w: 0.55, h: 0.8, image: { src: s.photo, cut: { on: false, pts: [], strokes: [], feather: 10 } } })] : []),
    newText('VIDEO SONG', { x: 0.5, y: 0.37, w: 0.4 }, { font: 'Playfair Display', size: 0.05, color: '#6a3fb1', spacing: 0.1 }),
  ]) },
  { id: 'views', name: 'Views badge', make: (s, w, h) => tpl(w, h, '#000', [
    ...(s.bg ? [newImage(s.bg, 'Scene', { image: { src: s.bg, look: 'none' } })] : []),
    newText(s.title.toUpperCase(), { x: 0.68, y: 0.2, w: 0.55 }, { font: 'Poppins', size: 0.08, color: '#ffffff' }),
    newShape({ shape: 'rect', fill: '#ff2d87', text: '190', textColor: '#ffffff', radius: 0.05 }, { x: 0.72, y: 0.5, w: 0.36, h: 0.24 }, 'Number box'),
    newText('MILLION+\nVIEWS', { x: 0.72, y: 0.76, w: 0.36 }, { font: 'Poppins', size: 0.07, color: '#ffffff', lineHeight: 1 }),
  ]) },
  { id: 'credits', name: 'Credits poster', make: (s, w, h) => tpl(w, h, '#0d1b2a', [
    ...(s.bg ? [newImage(s.bg, 'Background', { image: { src: s.bg, look: 'none', darken: 35 } })] : []),
    newText(s.title, { x: 0.5, y: 0.32, w: 0.8 }, { font: 'Catamaran', size: 0.14, color: '#ffffff' }),
    newText(s.credits ?? 'Lyrics · Music · Singer', { x: 0.5, y: 0.55, w: 0.8 }, { font: 'Inter', size: 0.025, color: '#e0e0e0', lineHeight: 1.5 }),
    newShape({ shape: 'rect', fill: null, stroke: '#ffffff', strokeW: 0.004, text: 'RELEASING SOON', textColor: '#ffffff', radius: 0 }, { x: 0.5, y: 0.82, w: 0.34, h: 0.09 }, 'Date badge'),
  ]) },
  { id: 'neon', name: 'Neon glow title', make: (s, w, h) => tpl(w, h, '#05010f', [
    ...(s.bg ? [newImage(s.bg, 'Background', { image: { src: s.bg, look: 'none', darken: 60, blur: 30 } })] : []),
    newText(s.title, { x: 0.5, y: 0.5, w: 0.9, fx: { glow: { blur: 0.04, color: '#ff00d4' }, outline: null } }, { font: 'Monoton', size: 0.16, color: '#ffe9ff' }),
    newStroke([[0.2, 0.68], [0.5, 0.7], [0.8, 0.68]], { color: '#00e5ff', neon: true, w: 0.012, alpha: 100, rough: false }, 'Neon line'),
  ]) },
  { id: 'banner', name: 'Brush-stroke banner', make: (s, w, h) => tpl(w, h, '#111', [
    ...(s.bg ? [newImage(s.bg, 'Background', { image: { src: s.bg, look: 'none', vignette: 40 } })] : []),
    newStroke([[0.12, 0.72], [0.88, 0.7]], { color: '#e53935', w: 0.16, alpha: 95, rough: true }, 'Brush banner'),
    newText(s.title, { x: 0.5, y: 0.71, w: 0.8, fx: {} }, { font: 'Baloo Thambi 2', size: 0.11, color: '#ffffff' }),
  ]) },
  { id: 'double', name: 'Double exposure', make: (s, w, h) => tpl(w, h, '#e8e8e8', [
    newTexture('paper', '#f2f2f2', { opacity: 100 }),
    ...(s.photo ? [newImage(s.photo, 'Person', { x: 0.75, y: 0.5, w: 0.45, h: 1, image: { src: s.photo, look: 'bw' } })] : [newShape({ shape: 'circle', fill: '#333' }, { x: 0.75, y: 0.5, w: 0.4, h: 0.8 }, 'Person shape')]),
    ...(s.bg ? [newImage(s.bg, 'Landscape inside', { x: 0.75, y: 0.5, w: 0.45, h: 1, clip: true, blend: 'screen', image: { src: s.bg } })] : []),
    newText(s.title, { x: 0.32, y: 0.45, w: 0.55 }, { font: 'Catamaran', size: 0.13, color: '#111111' }),
  ]) },
  { id: 'minimal', name: 'Minimal clean', make: (s, w, h) => tpl(w, h, '#101014', [
    ...(s.bg ? [newImage(s.bg, 'Background', { image: { src: s.bg, look: 'none', darken: 30 } })] : []),
    newText(s.title, { x: 0.5, y: 0.5, w: 0.8, fx: { shadow: { blur: 0.03, x: 0, y: 0.008, color: 'rgba(0,0,0,.7)' } } }, { font: 'Poppins', size: 0.1, color: '#ffffff', bold: false }),
  ]) },
];
function tpl(w: number, h: number, bg: string, layers: Layer[]): Thumb {
  const t = newThumb('Thumbnail', w, h); t.bg = bg; t.layers = layers.filter((l) => !(l.kind === 'text' && !l.text!.text.trim())); return t;
}
