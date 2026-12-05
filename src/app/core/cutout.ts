/**
 * Picture tools: crop / turn / flip, shape masks and green screen. The player uses prepPicture();
 * the export gets the same mask as a picture (maskPng) and FFmpeg's crop / transpose / colorkey.
 */
export interface Crop { l: number; t: number; r: number; b: number; on?: boolean }
export interface Mask { shape: 'circle' | 'rect' | 'heart' | 'star' | 'diamond'; x: number; y: number; w: number; h: number; feather: number; invert: boolean; on?: boolean }
export interface Chroma { color: string; sim: number; blend: number; on?: boolean }
export type Blend = 'normal' | 'screen' | 'overlay' | 'multiply' | 'lighten' | 'darken' | 'add' | 'softlight' | 'difference';

export const MASK_SHAPES: { id: Mask['shape']; name: string }[] = [
  { id: 'circle', name: 'Circle' }, { id: 'rect', name: 'Rectangle' }, { id: 'heart', name: 'Heart' }, { id: 'star', name: 'Star' }, { id: 'diamond', name: 'Diamond' },
];
export const BLENDS: { id: Blend; name: string; desc: string }[] = [
  { id: 'normal', name: 'Normal', desc: 'Covers what is below.' },
  { id: 'screen', name: 'Screen', desc: 'Only the light parts show: black disappears. For light leaks, flares, dust, bokeh.' },
  { id: 'add', name: 'Add (glow)', desc: 'Adds the light: brighter than Screen.' },
  { id: 'lighten', name: 'Lighten', desc: 'Keeps whichever is lighter.' },
  { id: 'overlay', name: 'Overlay', desc: 'Adds contrast and colour from this clip.' },
  { id: 'softlight', name: 'Soft light', desc: 'A gentle Overlay.' },
  { id: 'multiply', name: 'Multiply', desc: 'Only the dark parts show: white disappears. For textures, paper, shadows.' },
  { id: 'darken', name: 'Darken', desc: 'Keeps whichever is darker.' },
  { id: 'difference', name: 'Difference', desc: 'An inverted, trippy look.' },
];
/** canvas names for the blend modes */
export const CANVAS_BLEND: Record<Blend, GlobalCompositeOperation> = {
  normal: 'source-over', screen: 'screen', add: 'lighter', lighten: 'lighten', overlay: 'overlay', softlight: 'soft-light', multiply: 'multiply', darken: 'darken', difference: 'difference',
};
export const defaultMask = (): Mask => ({ shape: 'circle', x: 0.5, y: 0.5, w: 0.6, h: 0.6, feather: 0.05, invert: false, on: true });
export const defaultChroma = (): Chroma => ({ color: '#00ff00', sim: 0.3, blend: 0.1, on: true });

/** path of a mask shape centred at (cx, cy), size w x h */
export function maskPath(x: CanvasRenderingContext2D, shape: Mask['shape'], cx: number, cy: number, w: number, h: number) {
  const rx = w / 2, ry = h / 2;
  switch (shape) {
    case 'rect': x.rect(cx - rx, cy - ry, w, h); break;
    case 'diamond': x.moveTo(cx, cy - ry); x.lineTo(cx + rx, cy); x.lineTo(cx, cy + ry); x.lineTo(cx - rx, cy); x.closePath(); break;
    case 'star':
      for (let i = 0; i < 10; i++) {
        const r = i % 2 ? 0.45 : 1, a = -Math.PI / 2 + (i * Math.PI) / 5;
        const px = cx + r * rx * Math.cos(a), py = cy + r * ry * Math.sin(a);
        if (i) x.lineTo(px, py); else x.moveTo(px, py);
      }
      x.closePath(); break;
    case 'heart':
      x.moveTo(cx, cy + ry);
      x.bezierCurveTo(cx - rx * 1.6, cy + ry * 0.05, cx - rx * 0.9, cy - ry * 1.15, cx, cy - ry * 0.45);
      x.bezierCurveTo(cx + rx * 0.9, cy - ry * 1.15, cx + rx * 1.6, cy + ry * 0.05, cx, cy + ry);
      x.closePath(); break;
    default: x.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
  }
}

/** Draws the mask on a W x H canvas: white where the picture shows, black where it is cut away. */
export function drawMask(x: CanvasRenderingContext2D, m: Mask, W: number, H: number) {
  x.save();
  x.fillStyle = m.invert ? '#fff' : '#000';
  x.fillRect(0, 0, W, H);
  const f = m.feather * Math.min(W, H);
  if (f > 0.5) x.filter = `blur(${f.toFixed(1)}px)`;
  x.fillStyle = m.invert ? '#000' : '#fff';
  x.beginPath();
  maskPath(x, m.shape, m.x * W, m.y * H, m.w * W, m.h * H);
  x.fill();
  x.restore();
}

const hex = (c: string) => { const v = parseInt(c.replace('#', ''), 16) || 0; return [(v >> 16) & 255, (v >> 8) & 255, v & 255]; };
/** Green screen on pixels, the same sum as FFmpeg's colorkey. */
export function keyPixels(d: ImageData, k: Chroma) {
  const [kr, kg, kb] = hex(k.color), p = d.data, sim = Math.max(0.01, k.sim), bl = k.blend;
  const norm = 1 / (255 * 255 * 3);
  for (let i = 0; i < p.length; i += 4) {
    const dr = p[i] - kr, dg = p[i + 1] - kg, db = p[i + 2] - kb;
    const diff = Math.sqrt((dr * dr + dg * dg + db * db) * norm);
    const a = bl > 0.0001 ? Math.min(1, Math.max(0, (diff - sim) / bl)) : diff > sim ? 1 : 0;
    p[i + 3] = Math.round(p[i + 3] * a);
  }
}

export interface PicTools { crop?: Crop | null; rot?: number; flipH?: boolean; flipV?: boolean; mask?: Mask | null; key?: Chroma | null }
export const hasPicTools = (c: PicTools) =>
  !!((c.crop?.on !== false && c.crop && c.crop.l + c.crop.t + c.crop.r + c.crop.b > 1e-4) || c.rot || c.flipH || c.flipV || (c.mask && c.mask.on !== false) || (c.key && c.key.on !== false));

const cans = new Map<string, HTMLCanvasElement>();
function can(id: string, w: number, h: number): CanvasRenderingContext2D {
  let c = cans.get(id);
  if (!c) { c = document.createElement('canvas'); cans.set(id, c); }
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  const x = c.getContext('2d', { willReadFrequently: true })!;
  x.setTransform(1, 0, 0, 1, 0, 0); x.globalCompositeOperation = 'source-over'; x.globalAlpha = 1; x.filter = 'none';
  x.clearRect(0, 0, w, h);
  return x;
}

/** The picture after crop, turn, flip, green screen and mask (for the player). */
export function prepPicture(id: string, c: PicTools, src: CanvasImageSource, sw: number, sh: number): { src: HTMLCanvasElement; w: number; h: number } | null {
  if (!hasPicTools(c)) return null;
  const cr = c.crop && c.crop.on !== false ? c.crop : { l: 0, t: 0, r: 0, b: 0 };
  const sx = sw * cr.l, sy = sh * cr.t, cw = Math.max(2, sw * (1 - cr.l - cr.r)), ch = Math.max(2, sh * (1 - cr.t - cr.b));
  const keyOn = !!(c.key && c.key.on !== false);
  const k = Math.min(1, (keyOn ? 960 : 1600) / Math.max(cw, ch));
  const rot = ((c.rot ?? 0) % 360 + 360) % 360, side = rot === 90 || rot === 270;
  const dw = Math.round(cw * k), dh = Math.round(ch * k), ow = side ? dh : dw, oh = side ? dw : dh;
  const x = can(id, ow, oh);
  x.translate(ow / 2, oh / 2);
  x.rotate((rot * Math.PI) / 180);
  x.scale(c.flipH ? -1 : 1, c.flipV ? -1 : 1);
  x.drawImage(src, sx, sy, cw, ch, -dw / 2, -dh / 2, dw, dh);
  x.setTransform(1, 0, 0, 1, 0, 0);
  if (keyOn) { const d = x.getImageData(0, 0, ow, oh); keyPixels(d, c.key!); x.putImageData(d, 0, 0); }
  if (c.mask && c.mask.on !== false) {
    const mk = can(id + ':m', ow, oh);
    drawMask(mk, c.mask, ow, oh);
    // white = shown: turn the mask's brightness into see-through
    const md = mk.getImageData(0, 0, ow, oh), p = md.data;
    for (let i = 0; i < p.length; i += 4) { p[i + 3] = p[i]; p[i] = p[i + 1] = p[i + 2] = 255; }
    mk.putImageData(md, 0, 0);
    x.globalCompositeOperation = 'destination-in';
    x.drawImage(mk.canvas, 0, 0);
    x.globalCompositeOperation = 'source-over';
  }
  return { src: x.canvas, w: ow, h: oh };
}

/** The mask as a picture for the export (white = shown), with the picture's shape. */
export function maskPng(m: Mask, aspect: number): string {
  const W = aspect >= 1 ? 640 : Math.round(640 * aspect), H = aspect >= 1 ? Math.round(640 / aspect) : 640;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  drawMask(c.getContext('2d')!, m, W, H);
  return c.toDataURL('image/png').split(',')[1];
}
