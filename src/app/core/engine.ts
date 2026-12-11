import { drawBackground } from './background';
import type { Background } from './models';
/**
 * Live preview: draws the composed frame on a canvas and keeps the audio of every clip in step.
 * Idle = no animation frames are scheduled (keeps the app light).
 */
import { Injectable, effect, inject, untracked } from '@angular/core';
import { Api } from './tauri';
import { Settings } from './settings';
import { drawSpot, isSpot } from './spot';
import { Store } from './store';
import { Clip, MediaItem, lineMotion, lineStyle, defaultEffect, ratioOf } from './models';
import { cardDim, cardItems, clamp, drawBranding, drawLyricAt, ease, ensureStyles, getImage, layoutLyric, Layout, visBox } from './overlay';
import { Lyric, LyricStyle, envelopeAt, projectStyles, trackOf } from './models';
import { contentEnd, effectiveClips, layerOf, prevOf, srcAt, tailExt, transLen } from './timeline-util';
import { transDef } from './transitions';
import { CANVAS_BLEND, prepPicture } from './cutout';
import { applyFx } from './effects';
import { NO_MOTION, applyMotion, motionAt } from './motion';
import { effEnd, timed, titleAsLyric } from './lyrics';

/** Something drawn on the player that can be picked and dragged. Boxes are in canvas pixels. */
export interface Hit { type: 'lyric' | 'title' | 'brand' | 'clip' | 'card'; id: string; x: number; y: number; w: number; h: number; pip?: boolean }

/** A box moved by motion (turning is left out: the box stays upright). */
function moveBox(b: { x: number; y: number; w: number; h: number }, mo: { s: number; x: number; y: number }, W: number, H: number, cx = b.x + b.w / 2, cy = b.y + b.h / 2) {
  if (mo === NO_MOTION) return b;
  const nx = cx + (b.x - cx) * mo.s + mo.x * W, ny = cy + (b.y - cy) * mo.s + mo.y * H;
  return { x: nx, y: ny, w: b.w * mo.s, h: b.h * mo.s };
}

/** How a transition looks when there is no clip before it to mix with (same rule as render.rs). */
export function loneKind(k: string): 'alpha' | 'black' | 'white' | 'left' | 'right' | 'up' | 'down' {
  if (k === 'black' || k === 'fade' || k === 'iris' || k === 'box') return 'black';
  if (k === 'white' || k === 'flash' || k === 'glow' || k.startsWith('leak')) return 'white';
  if (/^(push|slide|whip)-/.test(k)) return k.split('-')[1] as 'left';
  return 'alpha';
}

@Injectable({ providedIn: 'root' })
export class Engine {
  private store = inject(Store);
  private settings = inject(Settings);
  /** smooth preview: small copies of big videos (export always uses the originals) */
  private proxies = new Map<string, string>();
  private proxyBusy = new Set<string>();
  private canvas?: HTMLCanvasElement;
  private ctx?: CanvasRenderingContext2D;
  private els = new Map<string, HTMLMediaElement>();
  private triedProxy = new Set<string>();
  private imgs = new Map<string, HTMLImageElement>();
  private raf = 0;
  private drawQueued = false;
  private t0 = 0;
  private base = 0;
  private layoutCache = new Map<string, Layout>();
  master = 1;
  /** Text boxes drawn in the last frame, in canvas pixels (for dragging text on the preview). */
  hits: Hit[] = [];
  /** Called after each drawn frame (the player uses it to keep the selection box in place). */
  onDrawn?: () => void;

  constructor() {
    effect(() => {
      const d = this.store.doc();
      this.store.peaksVersion();
      this.store.activeShort();
      this.store.fullView();
      const t = this.store.time();
      this.gc();
      if (!untracked(this.store.playing)) untracked(() => this.seekMedia(t));
      this.requestDraw();
      void d;
    });
    effect(() => {
      const styles = projectStyles(this.store.doc());
      const b = this.store.branding();
      void ensureStyles(styles, [b.font]).then(() => { this.layoutCache.clear(); this.requestDraw(); });
    });
    effect(() => {
      for (const f of this.store.doc().customFonts) {
        if (document.fonts && !Array.from(document.fonts).some((x) => x.family.replace(/"/g, '') === f.name)) {
          const ff = new FontFace(f.name, `url(${Api.toUrl(f.path)})`);
          ff.load().then(() => { document.fonts.add(ff); this.layoutCache.clear(); this.requestDraw(); }).catch(() => undefined);
        }
      }
    });
  }

  private titleEffect = effect(() => {
    const id = this.store.showTitle();
    if (!id) return;
    untracked(() => {
      this.store.showTitle.set(null);
      const t = this.store.doc().titles.find((x) => x.id === id);
      if (t && !this.store.playing()) this.seek(Math.min(t.end - 0.05, t.start + (t.style.enter === 'none' ? 0 : t.style.enterDur) + 0.05));
    });
  });

  attach(c: HTMLCanvasElement) {
    this.canvas = c;
    this.ctx = c.getContext('2d')!;
    this.requestDraw();
  }

  /** Preview size depends on the project shape, or tall while previewing a Short. */
  get tall(): boolean {
    return this.ratio < 1;
  }
  /** width / height of the preview */
  get ratio(): number {
    return this.store.activeShort() != null ? 9 / 16 : ratioOf(this.store.doc().aspect);
  }

  private range(): [number, number] {
    const sh = this.activeShort();
    if (sh) return [sh.start, sh.end];
    return [0, Math.max(contentEnd(this.store.doc()), 0.1)];
  }
  private activeShort() {
    const id = this.store.activeShort();
    return id ? this.store.doc().shorts.find((s) => s.id === id) ?? null : null;
  }

  /* ----------------------------- transport ----------------------------- */
  play() {
    if (this.store.playing()) return;
    const [a, b] = this.range();
    let t = this.store.time();
    if (t < a - 0.01 || t >= b - 0.05) t = a;
    this.base = t;
    this.t0 = performance.now();
    this.store.time.set(t);
    this.store.playing.set(true);
    this.raf = requestAnimationFrame(() => this.tick());
  }
  pause() {
    if (!this.store.playing()) return;
    this.store.playing.set(false);
    this.rate = 1;
    cancelAnimationFrame(this.raf);
    this.els.forEach((e) => e.pause());
    this.requestDraw();
  }
  toggle() { this.rate = 1; this.store.playing() ? this.pause() : this.play(); }
  /** J K L: L plays, pressing again goes 2× then 4×; K stops; J steps back. */
  rate = 1;
  jkl(k: 'j' | 'k' | 'l') {
    if (k === 'k') { this.pause(); this.rate = 1; return; }
    if (k === 'j') { if (this.store.playing()) { this.pause(); this.rate = 1; } this.seek(this.store.time() - 1); return; }
    if (!this.store.playing()) { this.rate = 1; this.play(); return; }
    const t = this.store.time();
    this.rate = this.rate >= 4 ? 1 : this.rate * 2;
    this.base = t; this.t0 = performance.now();
    this.store.notify(this.rate === 1 ? 'Normal speed' : `Playing ${this.rate}×`);
  }
  seek(t: number) {
    const [, b] = this.range();
    t = clamp(t, 0, Math.max(b, this.store.duration()));
    this.store.time.set(t);
    if (this.store.playing()) { this.base = t; this.t0 = performance.now(); }
    else this.seekMedia(t);
    this.requestDraw();
  }
  private tick() {
    if (!this.store.playing()) return;
    const [, end] = this.range();
    const t = this.base + ((performance.now() - this.t0) / 1000) * this.rate;
    if (t >= end) { this.pause(); this.store.time.set(end); this.requestDraw(); return; }
    this.store.time.set(t);
    this.syncAV(t);
    this.draw(t);
    this.raf = requestAnimationFrame(() => this.tick());
  }

  /* ----------------------------- media elements ----------------------------- */
  private clipsNow(): Clip[] {
    const d = this.store.doc();
    return effectiveClips(d, this.activeShort());
  }
  private elFor(c: Clip, m: MediaItem): HTMLMediaElement | null {
    if (m.kind === 'image' || m.missing) return null;
    let e = this.els.get(c.id);
    const url = this.srcUrl(m);
    if (!url) return null;
    if (!e) {
      e = document.createElement(m.kind === 'audio' ? 'audio' : 'video') as HTMLMediaElement;
      e.preload = 'auto';
      (e as HTMLVideoElement).playsInline = true;
      e.addEventListener('error', () => this.fallbackProxy(c, m, e!));
      e.addEventListener('seeked', () => this.requestDraw());
      e.addEventListener('loadeddata', () => this.requestDraw());
      e.src = url;
      this.els.set(c.id, e);
    } else if (!e.src.endsWith(url.split('/').pop() || '') && !this.triedProxy.has(m.path + '|set')) {
      /* src unchanged in normal use; relink replaces the element via gc() */
    }
    return e;
  }
  /** a big video (over 1080p) plays from its preview copy when Smooth preview is on */
  private srcUrl(m: MediaItem): string {
    const big = m.kind === 'video' && ((m.width || 0) > 1920 || (m.height || 0) > 1080);
    if (big && this.settings.flag('proxy')) {
      const p = this.proxies.get(m.path);
      if (p) return Api.toUrl(p);
      void this.makeProxy(m);
    }
    return Api.toUrl(m.path);
  }
  private async makeProxy(m: MediaItem) {
    if (this.proxyBusy.has(m.path) || !Api.isTauri()) return;
    this.proxyBusy.add(m.path);
    try {
      this.store.notify('Making a smooth preview copy of ' + m.name + '…');
      const p = await Api.proxy(m.path, 'video');
      this.proxies.set(m.path, p);
      const u = Api.toUrl(p);
      for (const c of this.store.doc().clips) {
        if (c.mediaId !== m.id) continue;
        const e = this.els.get(c.id);
        if (e) { const t = e.currentTime; e.src = u; e.addEventListener('loadedmetadata', () => { e.currentTime = t; }, { once: true }); }
      }
      this.requestDraw();
      this.store.notify('Smooth preview ready for ' + m.name + '. Export still uses the original.');
    } catch (err) {
      this.store.notify('Could not make a preview copy of ' + m.name + ': ' + (err instanceof Error ? err.message : err), 'error');
    } finally { this.proxyBusy.delete(m.path); }
  }
  private async fallbackProxy(c: Clip, m: MediaItem, e: HTMLMediaElement) {
    if (this.triedProxy.has(m.path)) return;
    this.triedProxy.add(m.path);
    try {
      this.store.notify('Making a preview copy of ' + m.name + '...');
      const p = await Api.proxy(m.path, m.kind === 'audio' ? 'audio' : 'video');
      e.src = Api.toUrl(p);
      this.requestDraw();
    } catch (err) {
      this.store.notify('The preview cannot play ' + m.name + '. Export will still use the original file. ' + (err instanceof Error ? err.message : ''), 'error');
    }
  }
  private gc() {
    const ids = new Set(this.store.doc().clips.map((c) => c.id));
    const sh = this.activeShort();
    for (const [id, e] of this.els) {
      const keep = ids.has(id) || (sh != null && id.startsWith('short-bg-'));
      if (!keep || (!this.store.playing() && e.paused && false)) { e.pause(); e.removeAttribute('src'); e.load(); this.els.delete(id); }
    }
    // media whose path changed (relink): drop elements so they reload
    for (const c of this.store.doc().clips) {
      const e = this.els.get(c.id);
      const m = this.store.media(c.mediaId);
      if (e && m && !m.missing) {
        const want = Api.toUrl(m.path);
        if (want && e.dataset['path'] && e.dataset['path'] !== m.path) { e.pause(); this.els.delete(c.id); }
        else if (e) e.dataset['path'] = m.path;
      }
    }
  }
  private srcTime(c: Clip, t: number, all?: Clip[]): { t: number; rate: number } {
    const m = this.store.media(c.mediaId);
    const ext = all ? tailExt(c, all) : 0;
    return srcAt(c, Math.max(0, t - c.start), ext, m?.kind === 'video' ? m.duration : 0);
  }
  private fadeFactor(c: Clip, t: number): number {
    const local = t - c.start, rem = c.start + c.length - t;
    let f = 1;
    if (c.fadeIn > 0.01) f *= clamp(local / c.fadeIn);
    if (c.fadeOut > 0.01) f *= clamp(rem / c.fadeOut);
    return f;
  }

  private syncAV(t: number) {
    const d = this.store.doc();
    const all = this.clipsNow();
    for (const c of all) {
      const m = d.media.find((x) => x.id === c.mediaId);
      if (!m || m.kind === 'image') continue;
      // a clip keeps playing (picture only) under the transition into the next clip
      const ext = m.kind === 'video' ? tailExt(c, all) : 0;
      const active = t >= c.start && t < c.start + c.length + ext;
      const e = this.elFor(c, m);
      if (!e) continue;
      const tr = d.tracks.find((x) => x.id === c.track);
      // reversed, frozen and speed-curve clips play no sound in the player (the export has it for reverse)
      const special = !c.loop && (!!c.freeze || !!c.reverse || !!(c.curve && c.curve.length > 1));
      const wantSound = c.audioOn && t < c.start + c.length && !special;
      e.muted = !wantSound || !!tr?.muted;
      e.volume = clamp(c.volume * envelopeAt(c.volPts, t - c.start) * this.fadeFactor(c, t) * this.master);
      const src = this.srcTime(c, t, all);
      if (src.rate <= 0) {
        // backwards or a still frame: the element stays paused and is moved to the right frame
        if (!e.paused) e.pause();
        if (active && e.readyState >= 1 && Math.abs(e.currentTime - src.t) > 0.04) e.currentTime = src.t;
        continue;
      }
      if (Math.abs(e.playbackRate - src.rate * this.rate) > 1e-3) e.playbackRate = clamp(src.rate * this.rate, 0.0625, 16);
      if (active) {
        const want = src.t;
        if (Math.abs(e.currentTime - want) > 0.3 * Math.max(1, c.speed || 1) && e.readyState >= 1) e.currentTime = want;
        if (e.paused) e.play().catch(() => undefined);
      } else {
        if (!e.paused) e.pause();
        const lead = c.start - t;
        if (lead > 0 && lead < 1.2 && e.readyState >= 1 && Math.abs(e.currentTime - c.inPoint) > 0.2) e.currentTime = c.inPoint + c.lead;
      }
    }
  }
  private seekMedia(t: number) {
    const d = this.store.doc();
    const all = this.clipsNow();
    for (const c of all) {
      const m = d.media.find((x) => x.id === c.mediaId);
      if (!m || m.kind !== 'video') continue;
      const ext = tailExt(c, all);
      if (t >= c.start && t < c.start + c.length + Math.max(ext, 0.5)) {
        const e = this.elFor(c, m);
        const want = this.srcTime(c, Math.min(t, c.start + c.length + ext), all).t;
        if (e && e.readyState >= 1 && Math.abs(e.currentTime - want) > 0.02) e.currentTime = want;
      }
    }
  }

  /* -------------------------------- drawing -------------------------------- */
  requestDraw() {
    if (this.drawQueued || this.store.playing()) return;
    this.drawQueued = true;
    requestAnimationFrame(() => { this.drawQueued = false; this.draw(this.store.time()); });
  }

  private image(m: MediaItem): HTMLImageElement | null {
    let im = this.imgs.get(m.id);
    if (!im || im.dataset['path'] !== m.path) {
      im = new Image();
      im.dataset['path'] = m.path;
      im.onload = () => this.requestDraw();
      im.src = Api.toUrl(m.path);
      this.imgs.set(m.id, im);
    }
    return im.complete && im.naturalWidth ? im : null;
  }

  /** canvas size: sharper in the full-screen preview */
  size(): [number, number] {
    const k = this.store.fullView() ? 2 : 1;
    const r = this.ratio;
    return r >= 1 ? [960 * k, Math.round((960 / r) * k)] : [Math.round(960 * r * k), 960 * k];
  }

  draw(t: number) {
    const cv = this.canvas, ctx = this.ctx;
    if (!cv || !ctx) return;
    const [W, H] = this.size();
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    ctx.globalAlpha = 1; ctx.filter = 'none';
    const d = this.store.doc();
    this.paintBackground(ctx, d.background, W, H);
    this.hits = [];
    const all = this.clipsNow();
    const vis = all
      .filter((c) => d.media.find((m) => m.id === c.mediaId)?.kind !== 'audio' && d.tracks.find((x) => x.id === c.track)?.kind !== 'audio')
      .sort((a, b) => layerOf(d, a.track) - layerOf(d, b.track) || a.start - b.start);
    for (const c of vis) {
      const m = d.media.find((x) => x.id === c.mediaId);
      if (!m) continue;
      const a = prevOf(c, all);
      const def = transDef(c.transitionIn?.kind);
      if (a && def) {
        // transition window: both clips play and are mixed (the earlier clip skips drawing itself here)
        const len = transLen(c, a);
        if (t >= c.start && t < c.start + len) {
          const ma = d.media.find((x) => x.id === a.mediaId);
          const ca = this.layerCanvas(0, W, H), cb = this.layerCanvas(1, W, H);
          if (ma) this.drawClip(ca, a, ma, t, W, H, true); 
          this.drawClip(cb, c, m, t, W, H, true);
          ctx.save();
          const pp = clamp((t - c.start) / len);
          if (isSpot(def.id) && c.transitionIn?.spot) drawSpot(ctx, def.id, c.transitionIn.spot, ca.canvas, cb.canvas, pp, W, H);
          else def.draw(ctx, ca.canvas, cb.canvas, pp, W, H);
          ctx.restore();
          continue;
        }
      }
      if (t < c.start || t >= c.start + c.length) continue;
      this.drawClip(ctx, c, m, t, W, H, !!a && !!def);
    }
    // effects layer: over all the video, under the text
    for (const f of d.fx ?? []) if (f.on !== false && t >= f.start && t < f.end) applyFx(ctx, f, t, W, H, this.store.beatGrid());
    this.drawOverlays(ctx, t, W, H);
    this.onDrawn?.();
  }

  /** colour / gradient / pattern behind the clips, drawn once per change */
  private bgCache: { key: string; c: HTMLCanvasElement } | null = null;
  private paintBackground(ctx: CanvasRenderingContext2D, b: Background | null | undefined, W: number, H: number) {
    if (!b?.on) { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H); return; }
    const key = JSON.stringify(b) + W + 'x' + H;
    if (this.bgCache?.key !== key) {
      const c = document.createElement('canvas'); c.width = W; c.height = H;
      drawBackground(c.getContext('2d')!, b, W, H);
      this.bgCache = { key, c };
    }
    ctx.drawImage(this.bgCache.c, 0, 0);
  }

  private layers: HTMLCanvasElement[] = [];
  /** offscreen canvas for one side of a transition, cleared to black */
  private layerCanvas(i: number, W: number, H: number): CanvasRenderingContext2D {
    let c = this.layers[i];
    if (!c) { c = this.layers[i] = document.createElement('canvas'); }
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
    const x = c.getContext('2d')!;
    x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.filter = 'none'; x.globalCompositeOperation = 'source-over';
    x.fillStyle = '#000'; x.fillRect(0, 0, W, H);
    return x;
  }

  /** `mixed`: the transition into this clip is drawn by the mix, so only the plain picture is drawn here */
  private drawClip(ctx: CanvasRenderingContext2D, c: Clip, m: MediaItem, t: number, W: number, H: number, mixed = false) {
    let src: CanvasImageSource | null = null, sw = 0, sh = 0;
    if (m.kind === 'image') {
      const im = this.image(m);
      if (im) { src = im; sw = im.naturalWidth; sh = im.naturalHeight; }
    } else {
      const e = this.elFor(c, m) as HTMLVideoElement | null;
      if (e && e.readyState >= 2 && e.videoWidth) { src = e; sw = e.videoWidth; sh = e.videoHeight; }
    }
    if (!src) return;
    // crop / turn / flip, green screen and mask
    const pre = prepPicture(c.id, c, src, sw, sh);
    if (pre) { src = pre.src; sw = pre.w; sh = pre.h; }
    const local = t - c.start;
    const ef = c.effect.off || this.store.noGrade() ? defaultEffect() : c.effect; // grade off (or held Before on the Colour page): plain picture
    const f: string[] = [];
    if (ef.brightness) f.push(`brightness(${1 + ef.brightness})`);
    if (ef.contrast !== 1) f.push(`contrast(${ef.contrast})`);
    if (ef.saturation !== 1) f.push(`saturate(${ef.saturation})`);
    if (ef.blur > 0) f.push(`blur(${ef.blur * (W / 1280) * 1.6}px)`);
    if (ef.grayscale) f.push('grayscale(1)');
    if (ef.sepia) f.push('sepia(1)');
    if (ef.hue) f.push(`hue-rotate(${ef.hue}deg)`);
    ctx.save();
    ctx.filter = f.length ? f.join(' ') : 'none';
    if (c.blend && c.blend.on !== false && c.blend.mode !== 'normal') ctx.globalCompositeOperation = CANVAS_BLEND[c.blend.mode];
    let alpha = 1, dx = 0, dy = 0, blackA = 0, flash = false;
    const ti = c.transitionIn;
    if (!mixed && ti && ti.duration > 0.01 && local < ti.duration) {
      // no clip before it: comes in from black, white, the side, or over the layers below
      const p = ease(local / ti.duration), k = loneKind(ti.kind);
      if (k === 'alpha') alpha = p;
      else if (k === 'black') blackA = 1 - local / ti.duration;
      else if (k === 'white') { blackA = 1 - local / ti.duration; flash = true; }
      else if (k === 'left') dx = (1 - p) * W;
      else if (k === 'right') dx = -(1 - p) * W;
      else if (k === 'up') dy = (1 - p) * H;
      else if (k === 'down') dy = -(1 - p) * H;
    }
    const to = c.transitionOut;
    if (to && to.duration > 0.01 && local > c.length - to.duration && local <= c.length) {
      const q = clamp((local - (c.length - to.duration)) / to.duration);
      if (to.kind === 'dissolve') alpha *= 1 - q;
      else { blackA = Math.max(blackA, q); flash = to.kind === 'flash'; }
    }
    ctx.globalAlpha = alpha;
    // keyframes and picture animations (In / Out / Loop) move the picture about its centre
    const mo = motionAt(c, local, c.length);
    const z = c.zoom || 1, px = c.panX ?? 0.5, py = c.panY ?? 0.5;
    const baseFilter = ctx.filter;
    if (c.pip) {
      // picture-in-picture: the whole picture inside its box
      const bw = W * c.boxW, bh = c.boxAr ? bw / c.boxAr : (bw * sh) / sw;
      const bx = W * c.boxX - bw / 2 + dx, by = H * c.boxY - bh / 2 + dy;
      applyMotion(ctx, mo, bx + bw / 2, by + bh / 2, W, H);
      if (c.boxAr) {
        // a box with its own shape: the picture is fitted inside it (Fill, Whole or Blurred sides)
        ctx.save();
        ctx.beginPath(); ctx.rect(bx, by, bw, bh); ctx.clip();
        if (c.fit === 'blur') {
          const bs = Math.max(bw / sw, bh / sh);
          ctx.filter = (baseFilter === 'none' ? '' : baseFilter + ' ') + `blur(${Math.round(bw / 40)}px) brightness(0.8)`;
          ctx.drawImage(src, bx + (bw - sw * bs * 1.1) / 2, by + (bh - sh * bs * 1.1) / 2, sw * bs * 1.1, sh * bs * 1.1);
          ctx.filter = baseFilter;
        }
        const sc = (c.fit === 'cover' ? Math.max(bw / sw, bh / sh) : Math.min(bw / sw, bh / sh)) * z;
        const dw = sw * sc, dh = sh * sc;
        if (c.fit === 'contain') { ctx.fillStyle = '#000'; ctx.fillRect(bx, by, bw, bh); }
        ctx.drawImage(src, bx + (bw - dw) * px, by + (bh - dh) * py, dw, dh);
        ctx.restore();
      } else ctx.drawImage(src, bx, by, bw, bh);
      ctx.filter = 'none';
      if (c.darkness > 0.005) { ctx.fillStyle = `rgba(0,0,0,${c.darkness})`; ctx.fillRect(bx, by, bw, bh); }
      if (blackA > 0.003) { ctx.globalAlpha = 1; ctx.fillStyle = flash ? `rgba(255,255,255,${blackA})` : `rgba(0,0,0,${blackA})`; ctx.fillRect(bx, by, bw, bh); }
      ctx.restore();
      const hb = moveBox({ x: bx, y: by, w: bw, h: bh }, mo, W, H);
      this.hits.push({ type: 'clip', id: c.id, ...hb, pip: true });
      return;
    }
    applyMotion(ctx, mo, W / 2, H / 2, W, H);
    if (c.fit === 'blur') {
      // blurred copy fills the frame, the whole picture sits on top
      const bs = Math.max(W / sw, H / sh);
      ctx.filter = (baseFilter === 'none' ? '' : baseFilter + ' ') + `blur(${Math.round(W / 40)}px) brightness(0.8)`;
      ctx.drawImage(src, (W - sw * bs) / 2 - W * 0.05 + dx, (H - sh * bs) / 2 - H * 0.05 + dy, sw * bs * 1.1, sh * bs * 1.1);
      ctx.filter = baseFilter;
    }
    const sc = (c.fit === 'cover' ? Math.max(W / sw, H / sh) : Math.min(W / sw, H / sh)) * z;
    const dw = sw * sc, dh = sh * sc, x = (W - dw) * px + dx, y = (H - dh) * py + dy;
    ctx.drawImage(src, x, y, dw, dh);
    ctx.filter = 'none';
    if (c.darkness > 0.005) { ctx.fillStyle = `rgba(0,0,0,${c.darkness})`; ctx.fillRect(0, 0, W, H); }
    if (ef.vignette) {
      const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.7);
      g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,.75)');
      ctx.globalAlpha = alpha; ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    }
    if (blackA > 0.003) { ctx.globalAlpha = 1; ctx.fillStyle = flash ? `rgba(255,255,255,${blackA})` : `rgba(0,0,0,${blackA})`; ctx.fillRect(0, 0, W, H); }
    ctx.restore();
    if (local <= c.length) {
      const hb = moveBox({ x: Math.max(0, x), y: Math.max(0, y), w: Math.min(W, dw), h: Math.min(H, dh) }, mo, W, H, W / 2, H / 2);
      this.hits.push({ type: 'clip', id: c.id, ...hb });
    }
  }

  /**
   * Music visualizer in the player, from the song's loudness (the export draws it from the real
   * frequencies of the sound, so it moves a little differently there).
   */
  private drawVisualizer(ctx: CanvasRenderingContext2D, t: number, W: number, H: number) {
    const v = this.store.doc().visualizer!;
    const d = this.store.doc();
    const c = this.clipsNow().find((x) => t >= x.start && t < x.start + x.length && x.audioOn && this.store.peaks.has(x.mediaId) && d.media.find((m) => m.id === x.mediaId)?.kind === 'audio')
      ?? this.clipsNow().find((x) => t >= x.start && t < x.start + x.length && x.audioOn && this.store.peaks.has(x.mediaId));
    const vw = (W * v.w) / 100, vh = (H * v.h) / 100, x0 = (W * v.x) / 100 - vw / 2, y0 = (H * v.y) / 100 - vh / 2;
    const p = c ? this.store.peaks.get(c.mediaId)! : null;
    const s = c ? srcAt(c, t - c.start, 0, 0).t : 0;
    const e = (tt: number) => (p ? (p[Math.max(0, Math.min(p.length - 1, Math.floor(tt * 100)))] ?? 0) / 255 : 0);
    ctx.save();
    ctx.globalAlpha = v.opacity;
    ctx.fillStyle = v.color;
    if (v.style === 'wave') {
      const n = Math.max(2, Math.floor(vw / 2));
      for (let i = 0; i < n; i++) {
        const a = e(s - 0.5 + i / n) * vh * 0.95;
        ctx.fillRect(x0 + (i * vw) / n, y0 + (vh - a) / 2, Math.max(1, vw / n), Math.max(1, a));
      }
    } else {
      const n = Math.max(8, Math.min(128, v.bars)), bw = vw / n, now = e(s);
      for (let i = 0; i < n; i++) {
        const f = i / (n - 1);
        const a = Math.min(1, e(s - 0.03 * i) * (1.2 - 0.55 * f) + 0.08 * now * Math.sin(i * 1.7 + s * 9));
        const bh = Math.max(1, a * vh);
        ctx.fillRect(x0 + i * bw, y0 + vh - bh, bw * 0.75, bh);
      }
    }
    ctx.restore();
  }

  private layout(ctx: CanvasRenderingContext2D, ly: Lyric, st: LyricStyle, W: number, H: number): Layout {
    const key = JSON.stringify([ly.id, ly.text, ly.sub, ly.size, ly.y, ly.segStarts, W, H, st]);
    let L = this.layoutCache.get(key);
    if (!L) { L = layoutLyric(ctx, ly, st, W, H); if (this.layoutCache.size > 400) this.layoutCache.clear(); this.layoutCache.set(key, L); }
    return L;
  }

  private drawOverlays(ctx: CanvasRenderingContext2D, t: number, W: number, H: number) {
    const d = this.store.doc();
    const total = this.store.duration();
    // intro / end cards: dim the picture, then their own title and subtitle
    if (!this.activeShort()) {
      const end = contentEnd(d);
      const { intro, outro } = d.cards;
      const cards: [typeof intro, number, number, string][] = [];
      if (intro.enabled) cards.push([intro, 0, Math.min(intro.duration, Math.max(end, intro.duration)), 'intro']);
      if (outro.enabled) cards.push([outro, Math.max(0, end - outro.duration), end, 'outro']);
      for (const [card, cs, ce, key] of cards) {
        if (t < cs || t >= ce) continue;
        const dim = cardDim(card, t, cs, ce);
        if (dim > 0.003) { ctx.save(); ctx.fillStyle = `rgba(0,0,0,${dim})`; ctx.fillRect(0, 0, W, H); ctx.restore(); }
        for (const it of cardItems(card, cs, ce)) {
          if (t < it.a) continue;
          const L = this.layout(ctx, it.ly, it.st, W, H);
          drawLyricAt(ctx, L, it.ly, it.st, t, it.a, it.b, { W, H });
          this.hits.push({ type: 'card', id: key + (it.ly.id === 'card-t' ? ':t' : ':s'), ...visBox(L) });
        }
      }
    }
    if (d.visualizer) this.drawVisualizer(ctx, t, W, H);
    // lyrics: the line on screen on each lyric track
    const on = timed(d.lyrics).filter((l) => l.text.trim() && l.start! <= t && t < effEnd(d.lyrics, l, total));
    for (const tr of d.lyricTracks) {
      const cur = on.filter((l) => trackOf(d, l).id === tr.id).pop();
      if (!cur) continue;
      const st = lineStyle(d, cur);
      const L = this.layout(ctx, cur, st, W, H);
      const ce = effEnd(d.lyrics, cur, total);
      const mo = motionAt(lineMotion(d, cur), t - cur.start!, ce - cur.start!);
      drawLyricAt(ctx, L, cur, st, t, cur.start!, ce, { mo, W, H });
      this.hits.push({ type: 'lyric', id: cur.id, ...moveBox(visBox(L), mo, W, H, L.xc, L.yc) });
    }
    for (const ti of d.titles) {
      if (t < ti.start || t >= ti.end || !ti.text.trim()) continue;
      const ly = titleAsLyric(ti);
      const L = this.layout(ctx, ly, ti.style, W, H);
      const mo = motionAt(ti, t - ti.start, ti.end - ti.start);
      drawLyricAt(ctx, L, ly, ti.style, t, ti.start, ti.end, { mo, W, H });
      this.hits.push({ type: 'title', id: ti.id, ...moveBox(visBox(L), mo, W, H, L.xc, L.yc) });
    }
    const bb = drawBranding(ctx, this.store.branding(), W, H, () => this.requestDraw());
    if (bb) this.hits.push({ type: 'brand', id: 'brand', ...bb });
    void getImage; void clamp;
  }
}
