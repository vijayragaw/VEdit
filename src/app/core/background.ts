/**
 * What is behind the clips: a colour, a gradient or a pattern. Drawn here for the player and saved as a
 * picture for the export (render.rs puts it under all the video), so both look the same.
 */
import { Background } from './models';

export const PATTERNS: { v: Background['pattern']; l: string }[] = [
  { v: 'dots', l: 'Dots' }, { v: 'stripes', l: 'Stripes' }, { v: 'grid', l: 'Grid' },
  { v: 'checks', l: 'Checks' }, { v: 'waves', l: 'Waves' }, { v: 'diamonds', l: 'Diamonds' },
];

export function drawBackground(ctx: CanvasRenderingContext2D, b: Background | null | undefined, W: number, H: number) {
  ctx.save();
  if (!b || !b.on) { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H); ctx.restore(); return; }
  if (b.kind === 'gradient') {
    const a = (b.angle * Math.PI) / 180, r = Math.hypot(W, H) / 2;
    const dx = Math.cos(a) * r, dy = Math.sin(a) * r;
    const g = ctx.createLinearGradient(W / 2 - dx, H / 2 - dy, W / 2 + dx, H / 2 + dy);
    g.addColorStop(0, b.color); g.addColorStop(1, b.color2);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
    return;
  }
  ctx.fillStyle = b.color;
  ctx.fillRect(0, 0, W, H);
  if (b.kind === 'pattern') {
    const s = Math.max(4, (Math.min(W, H) / 18) * (b.scale / 100));
    ctx.fillStyle = b.color2; ctx.strokeStyle = b.color2;
    ctx.lineWidth = Math.max(1, s * 0.12);
    switch (b.pattern) {
      case 'dots':
        for (let y = 0, r = 0; y < H + s; y += s, r++) for (let x = r % 2 ? s / 2 : 0; x < W + s; x += s) { ctx.beginPath(); ctx.arc(x, y, s * 0.16, 0, Math.PI * 2); ctx.fill(); }
        break;
      case 'stripes':
        ctx.lineWidth = s * 0.35;
        for (let x = -H; x < W + H; x += s) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x + H, H); ctx.stroke(); }
        break;
      case 'grid':
        for (let x = 0; x < W; x += s) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
        for (let y = 0; y < H; y += s) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
        break;
      case 'checks':
        for (let y = 0, r = 0; y < H; y += s, r++) for (let x = (r % 2) * s; x < W; x += s * 2) ctx.fillRect(x, y, s, s);
        break;
      case 'waves':
        ctx.lineWidth = s * 0.14;
        for (let y = 0; y < H + s; y += s * 0.6) {
          ctx.beginPath();
          for (let x = 0; x <= W; x += 4) { const yy = y + Math.sin((x / s) * Math.PI) * s * 0.18; x ? ctx.lineTo(x, yy) : ctx.moveTo(x, yy); }
          ctx.stroke();
        }
        break;
      case 'diamonds':
        for (let y = 0, r = 0; y < H + s; y += s / 2, r++) for (let x = r % 2 ? s / 2 : 0; x < W + s; x += s) {
          ctx.beginPath(); ctx.moveTo(x, y - s * 0.22); ctx.lineTo(x + s * 0.22, y); ctx.lineTo(x, y + s * 0.22); ctx.lineTo(x - s * 0.22, y); ctx.closePath(); ctx.fill();
        }
        break;
    }
  }
  ctx.restore();
}

/** the background at the export size as a PNG (base64 without the data: prefix); '' when off */
export function backgroundPng(b: Background | null | undefined, W: number, H: number): string {
  if (!b || !b.on) return '';
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  drawBackground(c.getContext('2d')!, b, W, H);
  return c.toDataURL('image/png').split(',')[1];
}
