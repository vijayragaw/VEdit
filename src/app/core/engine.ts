/**
 * Live preview: draws the composed frame on a canvas and keeps the audio of every clip in step.
 * Idle = no animation frames are scheduled (keeps the app light).
 */
import { Injectable, effect, inject, untracked } from '@angular/core';
import { Api } from './tauri';
import { Store } from './store';
import { Clip, MediaItem } from './models';
import { cardDim, cardItems, clamp, drawBranding, drawLyricAt, ease, ensureStyles, getImage, layoutLyric, Layout } from './overlay';
import { Lyric, LyricStyle, envelopeAt, projectStyles, trackOf } from './models';
import { contentEnd, effectiveClips, holdAfter, layerOf } from './timeline-util';
import { effEnd, timed, titleAsLyric } from './lyrics';

/** Something drawn on the player that can be picked and dragged. Boxes are in canvas pixels. */
export interface Hit { type: 'lyric' | 'title' | 'brand' | 'clip' | 'card'; id: string; x: number; y: number; w: number; h: number; pip?: boolean }

@Injectable({ providedIn: 'root' })
export class Engine {
  private store = inject(Store);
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
    return this.store.activeShort() != null || this.store.doc().aspect === '9:16';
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
    cancelAnimationFrame(this.raf);
    this.els.forEach((e) => e.pause());
    this.requestDraw();
  }
  toggle() { this.store.playing() ? this.pause() : this.play(); }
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
    const t = this.base + (performance.now() - this.t0) / 1000;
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
    const url = Api.toUrl(m.path);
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
  private srcTime(c: Clip, t: number): number {
    const local = Math.max(0, t - c.start) * (c.speed || 1);
    if (c.loop && c.region > 0) return c.inPoint + ((local + c.lead) % c.region);
    return c.inPoint + local;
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
      const active = t >= c.start && t < c.start + c.length;
      const e = this.elFor(c, m);
      if (!e) continue;
      const tr = d.tracks.find((x) => x.id === c.track);
      const wantSound = c.audioOn;
      e.muted = !wantSound || !!tr?.muted;
      e.volume = clamp(c.volume * envelopeAt(c.volPts, t - c.start) * this.fadeFactor(c, t) * this.master);
      const rate = c.speed || 1;
      if (Math.abs(e.playbackRate - rate) > 1e-3) e.playbackRate = rate;
      if (active) {
        const want = this.srcTime(c, t);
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
    for (const c of this.clipsNow()) {
      const m = d.media.find((x) => x.id === c.mediaId);
      if (!m || m.kind !== 'video') continue;
      if (t >= c.start && t < c.start + c.length + 0.5) {
        const e = this.elFor(c, m);
        const want = this.srcTime(c, Math.min(t, c.start + c.length));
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

  size(): [number, number] { return this.tall ? [540, 960] : [960, 540]; }

  draw(t: number) {
    const cv = this.canvas, ctx = this.ctx;
    if (!cv || !ctx) return;
    const [W, H] = this.size();
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    ctx.globalAlpha = 1; ctx.filter = 'none';
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);
    const d = this.store.doc();
    this.hits = [];
    const all = this.clipsNow();
    const vis = all
      .filter((c) => d.media.find((m) => m.id === c.mediaId)?.kind !== 'audio')
      .sort((a, b) => layerOf(d, a.track) - layerOf(d, b.track) || a.start - b.start);
    for (const c of vis) {
      const hold = holdAfter(c, all);
      if (t < c.start || t >= c.start + c.length + hold) continue;
      const m = d.media.find((x) => x.id === c.mediaId);
      if (!m) continue;
      this.drawClip(ctx, c, m, t, W, H, hold);
    }
    this.drawOverlays(ctx, t, W, H);
    this.onDrawn?.();
  }

  private drawClip(ctx: CanvasRenderingContext2D, c: Clip, m: MediaItem, t: number, W: number, H: number, hold: number) {
    let src: CanvasImageSource | null = null, sw = 0, sh = 0;
    if (m.kind === 'image') {
      const im = this.image(m);
      if (im) { src = im; sw = im.naturalWidth; sh = im.naturalHeight; }
    } else {
      const e = this.elFor(c, m) as HTMLVideoElement | null;
      if (e && e.readyState >= 2 && e.videoWidth) { src = e; sw = e.videoWidth; sh = e.videoHeight; }
    }
    if (!src) return;
    const local = t - c.start;
    const ef = c.effect;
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
    let alpha = 1, dx = 0, dy = 0, blackA = 0, flash = false;
    const ti = c.transitionIn;
    if (ti && ti.duration > 0.01 && local < ti.duration) {
      const p = ease(local / ti.duration);
      if (ti.kind === 'dissolve') alpha = p;
      else if (ti.kind === 'fade') blackA = 1 - local / ti.duration;
      else if (ti.kind === 'flash') { blackA = 1 - local / ti.duration; flash = true; }
      else if (ti.kind === 'slide-left') dx = (1 - p) * W;
      else if (ti.kind === 'slide-right') dx = -(1 - p) * W;
      else if (ti.kind === 'slide-up') dy = (1 - p) * H;
      else if (ti.kind === 'slide-down') dy = -(1 - p) * H;
    }
    const to = c.transitionOut;
    if (to && to.duration > 0.01 && local > c.length - to.duration) {
      const q = clamp((local - (c.length - to.duration)) / to.duration);
      if (to.kind === 'dissolve') alpha *= 1 - q;
      else { blackA = Math.max(blackA, q); flash = to.kind === 'flash'; }
    }
    ctx.globalAlpha = alpha;
    const z = c.zoom || 1, px = c.panX ?? 0.5, py = c.panY ?? 0.5;
    const baseFilter = ctx.filter;
    if (c.pip) {
      // picture-in-picture: the whole picture inside its box
      const bw = W * c.boxW, bh = (bw * sh) / sw;
      const bx = W * c.boxX - bw / 2 + dx, by = H * c.boxY - bh / 2 + dy;
      ctx.drawImage(src, bx, by, bw, bh);
      ctx.filter = 'none';
      if (c.darkness > 0.005) { ctx.fillStyle = `rgba(0,0,0,${c.darkness})`; ctx.fillRect(bx, by, bw, bh); }
      if (blackA > 0.003) { ctx.globalAlpha = 1; ctx.fillStyle = flash ? `rgba(255,255,255,${blackA})` : `rgba(0,0,0,${blackA})`; ctx.fillRect(bx, by, bw, bh); }
      ctx.restore();
      this.hits.push({ type: 'clip', id: c.id, x: bx, y: by, w: bw, h: bh, pip: true });
      return;
    }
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
    this.hits.push({ type: 'clip', id: c.id, x: Math.max(0, x), y: Math.max(0, y), w: Math.min(W, dw), h: Math.min(H, dh) });
    void hold;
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
          drawLyricAt(ctx, L, it.ly, it.st, t, it.a, it.b);
          this.hits.push({ type: 'card', id: key + (it.ly.id === 'card-t' ? ':t' : ':s'), ...L.bbox });
        }
      }
    }
    // lyrics: the line on screen on each lyric track
    const on = timed(d.lyrics).filter((l) => l.text.trim() && l.start! <= t && t < effEnd(d.lyrics, l, total));
    for (const tr of d.lyricTracks) {
      const cur = on.filter((l) => trackOf(d, l).id === tr.id).pop();
      if (!cur) continue;
      const L = this.layout(ctx, cur, tr.style, W, H);
      drawLyricAt(ctx, L, cur, tr.style, t, cur.start!, effEnd(d.lyrics, cur, total));
      this.hits.push({ type: 'lyric', id: cur.id, ...L.bbox });
    }
    for (const ti of d.titles) {
      if (t < ti.start || t >= ti.end || !ti.text.trim()) continue;
      const ly = titleAsLyric(ti);
      const L = this.layout(ctx, ly, ti.style, W, H);
      drawLyricAt(ctx, L, ly, ti.style, t, ti.start, ti.end);
      this.hits.push({ type: 'title', id: ti.id, ...L.bbox });
    }
    const bb = drawBranding(ctx, this.store.branding(), W, H, () => this.requestDraw());
    if (bb) this.hits.push({ type: 'brand', id: 'brand', ...bb });
    void getImage; void clamp;
  }
}
