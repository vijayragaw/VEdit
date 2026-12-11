import { AfterViewInit, Component, ElementRef, HostListener, OnDestroy, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { Store } from '../core/store';
import { Api, isTauri } from '../core/tauri';
import { Dialogs } from '../ui/dialog';
import { Menus, MenuItem } from '../ui/menu';
import { Slider } from '../ui/ui';
import { FontPicker } from '../ui/font-picker';
import { Templates } from '../core/templates';
import { defaultEffect, uid } from '../core/models';
import {
  BLENDS, EMOJI, ICONS, Layer, TEXTURES, THUMB_SIZES, THUMB_TEMPLATES, Thumb, ThumbStart, lastBoxes, newIcon, newImage, newShape, newStroke, newText,
  newTexture, newThumb, renderThumb, setThumbRedraw, thumbFile,
  STILL_FX, StillFx, adaptThumb, colourBehind, colourSet, contrast, frameScore, pictureColours, rgbOf, thumbAdvice, thumbReady,
} from '../core/thumb';

type Mode = 'move' | 'brush' | 'lasso' | 'cutpaint' | 'cuterase' | 'blurpaint' | 'blurerase' | 'pick';
type LeftTab = 'layers' | 'add' | 'templates';

/** The Thumbnail page: layers on the left, the picture in the middle, the selected layer's settings on the right. */
@Component({
  selector: 've-thumb-editor',
  imports: [Slider, FontPicker],
  templateUrl: './thumb-editor.html',
  styleUrl: './thumb-editor.css',
})
export class ThumbEditor implements AfterViewInit, OnDestroy {
  store = inject(Store);
  private dialogs = inject(Dialogs);
  private menus = inject(Menus);
  tp = inject(Templates);
  sizes = THUMB_SIZES;
  blends = BLENDS;
  emoji = EMOJI;
  icons = Object.entries(ICONS).map(([k, v]) => ({ k, l: v.l, d: v.d }));
  textures = TEXTURES;
  templates = THUMB_TEMPLATES;
  Math = Math;

  tab = signal<LeftTab>('layers');
  mode = signal<Mode>('move');
  cur = signal(0); // which version
  selId = signal<string | null>(null);
  zoom = signal(1);
  brush = signal({ w: 0.03, color: '#ffeb3b', alpha: 60, glow: 0, neon: false, rough: true, r: 0.03 });
  guides = signal<{ a: 'x' | 'y'; v: number }[]>([]);
  private tick = signal(0);

  thumbs = computed(() => this.store.doc().thumbs ?? []);
  thumb = computed<Thumb | null>(() => this.thumbs()[Math.min(this.cur(), this.thumbs().length - 1)] ?? null);
  sel = computed<Layer | null>(() => this.thumb()?.layers.find((l) => l.id === this.selId()) ?? null);
  /** layers top first, as in the list */
  rows = computed(() => [...(this.thumb()?.layers ?? [])].reverse());
  sizeId = computed(() => { const t = this.thumb(); return THUMB_SIZES.find((s) => s.w === t?.w && s.h === t?.h)?.id ?? 'yt'; });
  media = computed(() => this.store.doc().media.filter((m) => !m.missing && (m.kind === 'image' || m.kind === 'video')));

  private cv = viewChild<ElementRef<HTMLCanvasElement>>('cv');
  private stage = viewChild<ElementRef<HTMLDivElement>>('stage');
  private raf = 0;
  private ro: ResizeObserver | null = null;
  view = signal({ x: 0, y: 0, w: 640, h: 360 }); // canvas place inside the stage (css px)
  private draw = effect(() => { this.thumb(); this.tick(); this.view(); untracked(() => this.queue()); });

  ngAfterViewInit() {
    setThumbRedraw(() => this.tick.update((v) => v + 1));
    this.ro = new ResizeObserver(() => this.fit());
    this.ro.observe(this.stage()!.nativeElement);
    this.fit();
  }
  ngOnDestroy() { setThumbRedraw(null); this.ro?.disconnect(); cancelAnimationFrame(this.raf); }

  /* ------------------------------ versions ------------------------------ */
  private edit(fn: (t: Thumb) => void, key = '') {
    const i = Math.min(this.cur(), this.thumbs().length - 1);
    this.store.update((d) => { const t = d.thumbs?.[i]; if (t) fn(t); }, key);
  }
  editLayer(id: string, fn: (l: Layer) => void, key = '') { this.edit((t) => { const l = t.layers.find((x) => x.id === id); if (l) fn(l); }, key); }
  patch(p: Partial<Layer>, key = '') { const s = this.sel(); if (s) this.editLayer(s.id, (l) => Object.assign(l, p), key ? key + s.id : ''); }
  sub<K extends 'text' | 'image' | 'shape' | 'icon' | 'stroke' | 'texture'>(k: K, p: Partial<NonNullable<Layer[K]>>, key = '') {
    const s = this.sel(); if (!s) return;
    this.editLayer(s.id, (l) => { (l as unknown as Record<string, object>)[k] = { ...(l[k] as object), ...p }; }, key ? key + s.id : '');
  }
  fx(p: Partial<NonNullable<Layer['fx']>>, key = '') { const s = this.sel(); if (s) this.editLayer(s.id, (l) => { l.fx = { ...(l.fx ?? {}), ...p }; }, key ? key + s.id : ''); }

  start(): ThumbStart {
    const d = this.store.doc();
    const pic = d.media.find((m) => m.kind === 'image' && !m.missing)?.path ?? null;
    const f = this.fromProject();
    return { bg: this.lastFrame ?? pic, title: f.title || 'பாடல் தலைப்பு', title2: 'Lyric Video', credits: f.credits, photo: pic };
  }
  lastFrame: string | null = null;
  async newVersion(fromTpl?: string) {
    if (this.thumbs().length >= 3 && !fromTpl) { this.store.notify('Up to 3 versions (YouTube tests 3 at most). Delete one first.'); return; }
    const base = this.thumb();
    const w = base?.w ?? 1280, h = base?.h ?? 720;
    const t = fromTpl ? THUMB_TEMPLATES.find((x) => x.id === fromTpl)!.make(this.start(), w, h) : base ? { ...structuredClone(base), id: uid() } : newThumb('Thumbnail', w, h);
    t.name = 'Version ' + (this.thumbs().length + 1);
    this.store.update((d) => { d.thumbs = [...(d.thumbs ?? []), t]; });
    this.cur.set(this.thumbs().length - 1);
    this.selId.set(null);
    if (fromTpl) this.tab.set('layers');
  }
  async removeVersion(i: number) {
    if (!(await this.dialogs.confirm('Delete ' + this.thumbs()[i].name + '?', 'This thumbnail version is removed from the project.', 'Delete'))) return;
    this.store.update((d) => { d.thumbs = (d.thumbs ?? []).filter((_, k) => k !== i); });
    this.cur.set(Math.max(0, Math.min(this.cur(), this.thumbs().length - 1)));
  }
  setSize(id: string) {
    const s = THUMB_SIZES.find((x) => x.id === id); if (!s) return;
    const t0 = this.thumb(); if (!t0 || (t0.w === s.w && t0.h === s.h)) return;
    const a = adaptThumb(t0, s.w, s.h);
    this.edit((t) => { t.w = a.w; t.h = a.h; t.layers = a.layers; });
    this.fit();
  }
  async useTemplate(id: string) {
    if (!this.thumb()) { await this.newVersion(id); return; }
    if (this.thumb()!.layers.length && !(await this.dialogs.confirm('Use this design?', 'The layers of ' + this.thumb()!.name + ' are replaced. (Undo brings them back.)', 'Use it', false))) return;
    const t = this.thumb()!, made = THUMB_TEMPLATES.find((x) => x.id === id)!.make(this.start(), t.w, t.h);
    this.edit((x) => { x.layers = made.layers; x.bg = made.bg; });
    this.selId.set(null);
    this.tab.set('layers');
  }
  async saveMine() {
    const t = this.thumb(); if (!t) return;
    await this.tp.load();
    const name = await this.dialogs.prompt('Save this design', 'Kept as a template for every project (Templates and here).', t.name, 'Save');
    if (!name) return;
    await this.tp.add('thumb', name, { thumb: structuredClone(t) });
  }
  async useMine(id: string) {
    const tt = this.tp.list().find((x) => x.id === id)?.data.thumb; if (!tt) return;
    if (!this.thumb()) await this.newVersion();
    if (this.thumb()!.layers.length && !(await this.dialogs.confirm('Use this design?', 'The layers of ' + this.thumb()!.name + ' are replaced. (Undo brings them back.)', 'Use it', false))) return;
    const c = structuredClone(tt);
    this.edit((x) => { x.layers = c.layers.map((l) => ({ ...l, id: uid() })); x.bg = c.bg; x.w = c.w; x.h = c.h; });
  }

  /* ------------------------------ layers ------------------------------ */
  add(l: Layer) {
    if (!this.thumb()) {
      this.store.update((d) => { d.thumbs = [...(d.thumbs ?? []), newThumb('Version 1')]; });
      this.cur.set(0);
    }
    this.edit((t) => { t.layers.push(l); });
    this.selId.set(l.id);
    this.mode.set('move');
    this.tab.set('layers');
  }
  addText() { this.add(newText(this.start().title)); }
  addEnglish() { this.add(newText('LYRIC VIDEO', { y: 0.75, w: 0.5 }, { font: 'Poppins', size: 0.06, spacing: 0.12 })); }
  async addPicture() {
    const p = await Api.pickImage(); if (!p) return;
    this.add(newImage(p, p.split(/[\\/]/).pop() ?? 'Picture', { w: 0.5, h: 0.7 }));
  }
  addMedia(path: string, name: string) {
    // the first picture becomes the background; later ones go on top, smaller
    const hasPic = this.thumb()?.layers.some((l) => l.kind === 'image');
    if (hasPic) { this.add(newImage(path, name, { w: 0.45, h: 0.75, x: 0.7 })); return; }
    const l = newImage(path, name, { w: 1, h: 1 });
    if (!this.thumb()) { this.store.update((d) => { d.thumbs = [...(d.thumbs ?? []), newThumb('Version 1')]; }); this.cur.set(0); }
    this.edit((t) => { t.layers.unshift(l); });
    this.selId.set(l.id); this.tab.set('layers');
  }
  addEmoji(e: string) { this.add(newText(e, { w: 0.15, h: 0.2, fx: {} }, { font: 'Segoe UI Emoji', size: 0.2, bold: false })); }
  addIcon(k: string) { this.add(newIcon(k, '#ffffff', { fx: { shadow: { blur: 0.02, x: 0, y: 0.005, color: 'rgba(0,0,0,.6)' } } })); }
  addTexture(n: string) {
    this.add(newTexture(n as never, n === 'fade-black' ? '#000000' : n === 'splash' ? '#ffb300' : n === 'lines' ? '#9b30ff' : n === 'leak' ? '#ff9a3c' : '#ffffff'));
  }
  addBadge(k: string) {
    const b: Record<string, () => Layer> = {
      pill: () => newShape({ shape: 'pill', fill: '#ffeb3b', text: 'NEW SONG', textColor: '#1a1a1a' }, { x: 0.18, y: 0.12, w: 0.22, h: 0.075 }, 'Pill label'),
      number: () => newShape({ shape: 'rect', fill: '#ff2d87', text: '100', text2: 'MILLION+ VIEWS', textColor: '#ffffff', radius: 0.06 }, { x: 0.78, y: 0.5, w: 0.3, h: 0.28 }, 'Number box'),
      date: () => newShape({ shape: 'rect', fill: 'rgba(0,0,0,.55)', stroke: '#ffffff', strokeW: 0.004, text: '22 SUN', text2: 'RELEASING 7 PM', textColor: '#ffffff', radius: 0.08 }, { x: 0.5, y: 0.84, w: 0.28, h: 0.17 }, 'Date badge'),
      corner: () => newShape({ shape: 'rect', fill: '#000000', stroke: '#ffd54a', strokeW: 0.005, text: '4K HDR', textColor: '#ffd54a', radius: 0.05 }, { x: 0.12, y: 0.9, w: 0.18, h: 0.08 }, 'Corner label'),
      sub: () => newShape({ shape: 'rect', fill: '#e53935', text: 'SUBSCRIBE', textColor: '#ffffff', radius: 0.18, icon: 'play' }, { x: 0.2, y: 0.72, w: 0.26, h: 0.08 }, 'Subscribe button'),
      lyric: () => newShape({ shape: 'rect', fill: null, stroke: '#ffffff', strokeW: 0.004, text: 'LYRIC VIDEO', textColor: '#ffffff', radius: 0 }, { x: 0.5, y: 0.62, w: 0.26, h: 0.07 }, 'Label box'),
      banner: () => newShape({ shape: 'banner', fill: '#e53935', text: 'TAMIL', textColor: '#ffffff' }, { x: 0.2, y: 0.2, w: 0.22, h: 0.08 }, 'Banner'),
      burst: () => newShape({ shape: 'burst', fill: '#ffeb3b', text: 'NEW', textColor: '#d50000' }, { x: 0.85, y: 0.18, w: 0.13, h: 0.23 }, 'Burst'),
    };
    this.add(b[k]());
  }
  addShape(s: string) { this.add(newShape({ shape: s as never, fill: s === 'line' ? '#ffffff' : '#ffd54a', stroke: null }, { w: s === 'line' ? 0.4 : 0.2, h: s === 'line' ? 0.03 : 0.2 })); }
  readyStroke(k: string) {
    const pts: Record<string, [number, number][]> = {
      underline: Array.from({ length: 20 }, (_, i) => [0.3 + i * 0.02, 0.7 + Math.sin(i * 0.9) * 0.008] as [number, number]),
      circle: Array.from({ length: 40 }, (_, i) => { const a = (i / 36) * Math.PI * 2; return [0.5 + Math.cos(a) * 0.18 * (1 + i * 0.003), 0.5 + Math.sin(a) * 0.2] as [number, number]; }),
      arrow: [[0.25, 0.75], [0.35, 0.62], [0.45, 0.6], [0.52, 0.5], [0.6, 0.42], [0.56, 0.41], [0.6, 0.42], [0.6, 0.47]],
      banner: [[0.15, 0.5], [0.85, 0.49]],
    };
    const b = this.brush();
    this.add(newStroke(pts[k], { color: b.color, alpha: k === 'banner' ? 95 : 90, w: k === 'banner' ? 0.14 : 0.012, rough: true, neon: b.neon, glow: b.glow }, k === 'banner' ? 'Brush banner' : 'Brush ' + k));
  }
  async remove(id: string) {
    const l = this.thumb()?.layers.find((x) => x.id === id);
    if (l && !(await this.store.warn.confirm('warnLayer', `Delete the layer "${l.name}"?`, 'Ctrl+Z brings it back.', 'Delete layer'))) return;
    this.edit((t) => { t.layers = t.layers.filter((l) => l.id !== id); }); if (this.selId() === id) this.selId.set(null); }
  duplicate(id: string) {
    const l = this.thumb()?.layers.find((x) => x.id === id); if (!l) return;
    const c = { ...structuredClone(l), id: uid(), name: l.name + ' copy', x: Math.min(0.95, l.x + 0.02), y: Math.min(0.95, l.y + 0.02) };
    this.edit((t) => { const i = t.layers.findIndex((x) => x.id === id); t.layers.splice(i + 1, 0, c); });
    this.selId.set(c.id);
  }
  move(id: string, dir: 1 | -1) {
    this.edit((t) => { const i = t.layers.findIndex((x) => x.id === id), j = i + dir; if (i < 0 || j < 0 || j >= t.layers.length) return; [t.layers[i], t.layers[j]] = [t.layers[j], t.layers[i]]; });
  }
  async rename(l: Layer) { const n = await this.dialogs.prompt('Rename layer', '', l.name, 'Rename'); if (n) this.editLayer(l.id, (x) => { x.name = n; }); }
  layerMenu(e: MouseEvent, l: Layer) {
    this.selId.set(l.id);
    const items: MenuItem[] = l.locked ? [{ label: 'Unlock', act: () => this.editLayer(l.id, (x) => { x.locked = false; }) }] : [
      { label: 'Duplicate', key: 'duplicate', act: () => this.duplicate(l.id) },
      { label: 'Rename…', act: () => this.rename(l) },
      { label: 'Bring forward', act: () => this.move(l.id, 1) }, { label: 'Send backward', act: () => this.move(l.id, -1) },
      { label: l.clip ? 'Stop clipping' : 'Clip to layer below (show only inside it)', act: () => this.editLayer(l.id, (x) => { x.clip = !x.clip; }) },
      { label: 'Group with layer below', act: () => this.groupBelow(l) },
      ...this.others().map((o) => ({ label: 'Copy to ' + o.t.name, act: () => this.copyTo(l.id, o.i) })),
      ...(this.others().length > 1 ? [{ label: 'Copy to all other versions', act: () => this.copyTo(l.id, 'all' as const) }] : []),
      ...(l.group ? [{ label: 'Ungroup', act: () => this.editLayer(l.id, (x) => { x.group = null; }) }] : []),
      { sep: true },
      { label: l.hidden ? 'Show' : 'Hide', act: () => this.editLayer(l.id, (x) => { x.hidden = !x.hidden; }) },
      { label: 'Lock', act: () => this.editLayer(l.id, (x) => { x.locked = true; }) },
      { sep: true },
      { label: 'Delete', key: 'delete', danger: true, act: () => this.remove(l.id) },
    ];
    this.menus.show(e, items, l.name);
  }
  groupBelow(l: Layer) {
    const ls = this.thumb()!.layers, i = ls.findIndex((x) => x.id === l.id); if (i <= 0) return;
    const g = ls[i - 1].group || uid();
    this.edit((t) => { t.layers[i].group = g; t.layers[i - 1].group = g; });
  }
  // drag a layer row up or down
  private rowDrag: { id: string; y0: number } | null = null;
  rowDown(e: PointerEvent, l: Layer) {
    if ((e.target as HTMLElement).closest('button,input')) return;
    this.selId.set(l.id);
    this.rowDrag = { id: l.id, y0: e.clientY };
    const up = (ev: PointerEvent) => {
      document.removeEventListener('pointerup', up);
      const d = this.rowDrag; this.rowDrag = null;
      if (!d || Math.abs(ev.clientY - d.y0) < 6) return;
      const el = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('[data-layer]') as HTMLElement | null;
      const target = el?.dataset['layer']; if (!target || target === d.id) return;
      this.edit((t) => { const a = t.layers.findIndex((x) => x.id === d.id), b = t.layers.findIndex((x) => x.id === target); const [x] = t.layers.splice(a, 1); t.layers.splice(b, 0, x); });
    };
    document.addEventListener('pointerup', up);
  }

  /* ------------------------------ frame from the video ------------------------------ */
  frameMedia = signal<string | null>(null);
  frameT = signal(0);
  strip = signal<{ t: number; url: string }[]>([]);
  private vid: HTMLVideoElement | null = null;
  private async seekVid(path: string, t: number): Promise<HTMLVideoElement> {
    if (!this.vid || this.vid.dataset['p'] !== path) {
      this.vid = document.createElement('video'); this.vid.muted = true; this.vid.crossOrigin = 'anonymous'; this.vid.preload = 'auto';
      this.vid.dataset['p'] = path; this.vid.src = Api.toUrl(path);
      await new Promise((r) => { this.vid!.onloadeddata = r; this.vid!.onerror = r; setTimeout(r, 6000); });
    }
    const v = this.vid;
    await new Promise<void>((r) => { const done = () => r(); v.addEventListener('seeked', done, { once: true }); v.currentTime = Math.max(0, Math.min((v.duration || 1) - 0.05, t)); setTimeout(done, 3000); });
    return v;
  }
  async openFrames(id: string) {
    const m = this.store.media(id); if (!m) return;
    this.frameMedia.set(id);
    if (m.kind === 'image') { this.addMedia(m.path, m.name); this.frameMedia.set(null); return; }
    this.strip.set([]);
    const n = 12, out: { t: number; url: string }[] = [];
    for (let i = 0; i < n; i++) {
      const t = ((i + 0.5) / n) * m.duration;
      const v = await this.seekVid(m.path, t);
      const c = document.createElement('canvas'); c.width = 160; c.height = 90;
      try { c.getContext('2d')!.drawImage(v, 0, 0, 160, 90); out.push({ t, url: c.toDataURL('image/jpeg', 0.7) }); } catch { /* not readable */ }
      this.strip.set([...out]);
    }
    this.frameT.set(out[0]?.t ?? 0);
  }
  async useFrame(t = this.frameT()) {
    const m = this.store.media(this.frameMedia() ?? ''); if (!m) return;
    const v = await this.seekVid(m.path, t);
    const c = document.createElement('canvas'); c.width = v.videoWidth || 1280; c.height = v.videoHeight || 720;
    c.getContext('2d')!.drawImage(v, 0, 0, c.width, c.height);
    const path = await Api.writeAsset(c.toDataURL('image/jpeg', 0.95), 'jpg');
    this.lastFrame = path;
    const l = newImage(path, 'Frame ' + this.clock(t), { w: 1, h: 1 });
    // a frame becomes the background: put it at the bottom
    if (!this.thumb()) { this.store.update((d) => { d.thumbs = [...(d.thumbs ?? []), newThumb('Version 1')]; }); this.cur.set(0); }
    this.edit((x) => { x.layers.unshift(l); });
    this.selId.set(l.id); this.tab.set('layers');
  }
  clock(t: number) { const m = Math.floor(t / 60), s = (t % 60).toFixed(1); return m + ':' + s.padStart(4, '0'); }
  frameStep(d: number) { const m = this.store.media(this.frameMedia() ?? ''); this.frameT.set(Math.max(0, Math.min(m?.duration ?? 0, this.frameT() + d))); void this.previewFrame(); }
  framePreview = signal('');
  async previewFrame() {
    const m = this.store.media(this.frameMedia() ?? ''); if (!m) return;
    const v = await this.seekVid(m.path, this.frameT());
    const c = document.createElement('canvas'); c.width = 320; c.height = 180;
    try { c.getContext('2d')!.drawImage(v, 0, 0, 320, 180); this.framePreview.set(c.toDataURL('image/jpeg', 0.8)); } catch { /* fine */ }
  }

  /* ------------------------------ canvas ------------------------------ */
  fit() {
    const st = this.stage()?.nativeElement, t = this.thumb();
    if (!st) return;
    const W = st.clientWidth - 40, H = st.clientHeight - 40, tw = t?.w ?? 1280, th = t?.h ?? 720;
    const k = Math.min(W / tw, H / th) * this.zoom();
    const w = Math.round(tw * k), h = Math.round(th * k);
    this.view.set({ x: Math.round((st.clientWidth - w) / 2), y: Math.round((st.clientHeight - h) / 2), w, h });
  }
  private queue() {
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(() => this.paint());
  }
  private RW = 1280; private RH = 720;
  private paint() {
    const c = this.cv()?.nativeElement, t = this.thumb(), v = this.view();
    if (!c) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = Math.round(v.w * dpr), H = Math.round(v.h * dpr);
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
    this.RW = W; this.RH = H;
    const g = c.getContext('2d')!;
    if (!t) { g.fillStyle = '#1a1826'; g.fillRect(0, 0, W, H); return; }
    renderThumb(g, t, W, H);
    this.boxTick.update((x) => x + 1);
  }
  boxTick = signal(0);
  /** the selected layer's box on screen (css px inside the stage) */
  selBox = computed(() => {
    this.boxTick(); const s = this.sel(), v = this.view();
    if (!s) return null;
    const b = lastBoxes.get(s.id); if (!b) return null;
    const k = v.w / this.RW;
    return { x: v.x + b.x * k, y: v.y + b.y * k, w: b.w * k, h: b.h * k, rot: b.rot };
  });
  /** the yellow ring of the keep-sharp area */
  sharpBox = computed(() => {
    const s = this.sel(), b = this.selBox();
    const sh = s?.image?.sharp; if (!s || !b || !sh?.on) return null;
    return { x: b.x + (sh.x - sh.w / 2) * b.w, y: b.y + (sh.y - sh.h / 2) * b.h, w: sh.w * b.w, h: sh.h * b.h, round: sh.shape !== 'rect' };
  });

  /** thumbnail fraction (0..1) under the pointer */
  private at(e: PointerEvent | MouseEvent) {
    const c = this.cv()!.nativeElement.getBoundingClientRect();
    return { fx: (e.clientX - c.left) / c.width, fy: (e.clientY - c.top) / c.height };
  }
  /** the layer under a point (topmost, turned boxes too) */
  private hit(fx: number, fy: number): Layer | null {
    const t = this.thumb(); if (!t) return null;
    const px = fx * this.RW, py = fy * this.RH;
    for (let i = t.layers.length - 1; i >= 0; i--) {
      const l = t.layers[i], b = lastBoxes.get(l.id);
      if (!b || l.hidden || l.kind === 'texture') continue;
      const cx = b.x + b.w / 2, cy = b.y + b.h / 2, a = (-b.rot * Math.PI) / 180;
      const dx = (px - cx) * Math.cos(a) - (py - cy) * Math.sin(a), dy = (px - cx) * Math.sin(a) + (py - cy) * Math.cos(a);
      if (Math.abs(dx) <= b.w / 2 && Math.abs(dy) <= b.h / 2) {
        // full-size pictures behind everything are picked only when nothing else is there
        if (l.kind === 'stroke') continue;
        return l;
      }
    }
    return null;
  }
  private drag: { kind: 'move' | 'size' | 'rot'; id: string; fx0: number; fy0: number; base: Layer; others: Layer[] } | null = null;
  private strokePts: [number, number][] = [];
  down(e: PointerEvent, handle: '' | 'size' | 'rot' = '') {
    if (e.button !== 0) return;
    e.preventDefault();
    const p = this.at(e), m = this.mode();
    if (m === 'pick') { this.pickAt(p.fx, p.fy); return; }
    if (m === 'brush' || m.endsWith('paint') || m.endsWith('erase') || m === 'lasso') { this.paintDown(e, p); return; }
    let l = handle ? this.sel() : this.hit(p.fx, p.fy);
    if (!handle) this.selId.set(l?.id ?? null);
    if (!l || l.locked) return;
    const grp = l.group ? this.thumb()!.layers.filter((x) => x.group === l!.group && x.id !== l!.id) : [];
    this.drag = { kind: handle || 'move', id: l.id, fx0: p.fx, fy0: p.fy, base: structuredClone(l), others: structuredClone(grp) };
    this.store.beginGesture();
    const mv = (ev: PointerEvent) => this.dragMove(ev);
    const up = () => { document.removeEventListener('pointermove', mv); document.removeEventListener('pointerup', up); this.drag = null; this.guides.set([]); this.store.endGesture(); };
    document.addEventListener('pointermove', mv); document.addEventListener('pointerup', up);
    l = null;
  }
  private dragMove(e: PointerEvent) {
    const d = this.drag; if (!d) return;
    const p = this.at(e), b = d.base;
    if (d.kind === 'move') {
      let x = b.x + (p.fx - d.fx0), y = b.y + (p.fy - d.fy0);
      const gs: { a: 'x' | 'y'; v: number }[] = [];
      if (!e.altKey) {
        // snap the centre and edges to the middle, the thirds and other layers
        const box = lastBoxes.get(b.id), hw = box ? box.w / this.RW / 2 : b.w / 2, hh = box ? box.h / this.RH / 2 : b.h / 2;
        const tx = [0.5, 1 / 3, 2 / 3, 0.04, 0.96], ty = [0.5, 1 / 3, 2 / 3, 0.05, 0.95];
        for (const o of this.thumb()!.layers) { if (o.id === b.id || o.kind === 'texture') continue; const ob = lastBoxes.get(o.id); if (!ob) continue; tx.push((ob.x + ob.w / 2) / this.RW, ob.x / this.RW, (ob.x + ob.w) / this.RW); ty.push((ob.y + ob.h / 2) / this.RH, ob.y / this.RH, (ob.y + ob.h) / this.RH); }
        const th = 6 / this.view().w;
        const snap = (v: number, offs: number[], ts: number[], a: 'x' | 'y') => { let best = v, bd = th; for (const o of offs) for (const t of ts) { const dd = Math.abs(v + o - t); if (dd < bd) { bd = dd; best = t - o; } } if (best !== v) gs.push({ a, v: best + offs.find((o) => ts.some((t) => Math.abs(best + o - t) < 1e-6))! }); return best; };
        x = snap(x, [0, -hw, hw], tx, 'x'); y = snap(y, [0, -hh, hh], ty, 'y');
      }
      this.guides.set(gs);
      const dx = x - b.x, dy = y - b.y;
      this.edit((t) => {
        const l = t.layers.find((q) => q.id === b.id); if (l) { l.x = x; l.y = y; }
        for (const o of d.others) { const q = t.layers.find((z) => z.id === o.id); if (q) { q.x = o.x + dx; q.y = o.y + dy; } }
      });
    } else if (d.kind === 'size') {
      const box = lastBoxes.get(b.id); if (!box) return;
      const cx = (box.x + box.w / 2) / this.RW, cy = (box.y + box.h / 2) / this.RH;
      const r0 = Math.hypot(d.fx0 - cx, (d.fy0 - cy) * (this.RH / this.RW)), r1 = Math.hypot(p.fx - cx, (p.fy - cy) * (this.RH / this.RW));
      const k = Math.max(0.05, r1 / Math.max(1e-4, r0));
      this.edit((t) => {
        const l = t.layers.find((q) => q.id === b.id); if (!l) return;
        if (l.kind === 'text') l.text!.size = Math.max(0.01, b.text!.size * k);
        else if (e.shiftKey && l.kind !== 'icon') { l.w = Math.max(0.01, b.w * Math.abs(p.fx - cx) / Math.max(1e-4, Math.abs(d.fx0 - cx))); l.h = Math.max(0.01, b.h * Math.abs(p.fy - cy) / Math.max(1e-4, Math.abs(d.fy0 - cy))); }
        else { l.w = Math.max(0.01, b.w * k); l.h = Math.max(0.01, b.h * k); }
      });
    } else {
      const box = lastBoxes.get(b.id); if (!box) return;
      const cx = (box.x + box.w / 2) / this.RW, cy = (box.y + box.h / 2) / this.RH;
      let a = (Math.atan2((p.fy - cy) * this.RH, (p.fx - cx) * this.RW) * 180) / Math.PI + 90;
      if (!e.altKey) for (const s of [-180, -90, 0, 90, 180]) if (Math.abs(a - s) < 4) a = s;
      this.edit((t) => { const l = t.layers.find((q) => q.id === b.id); if (l) l.rot = Math.round(a * 10) / 10; });
    }
  }
  /* brush, lasso, cut / blur painting */
  private paintDown(e: PointerEvent, p: { fx: number; fy: number }) {
    const m = this.mode(), s = this.sel();
    const local = (q: { fx: number; fy: number }): [number, number] => {
      const b = s ? lastBoxes.get(s.id) : null;
      if (!b) return [q.fx, q.fy];
      const px = q.fx * this.RW, py = q.fy * this.RH, cx = b.x + b.w / 2, cy = b.y + b.h / 2, a = (-b.rot * Math.PI) / 180;
      let dx = (px - cx) * Math.cos(a) - (py - cy) * Math.sin(a), dy = (px - cx) * Math.sin(a) + (py - cy) * Math.cos(a);
      if (s?.flipH) dx = -dx; if (s?.flipV) dy = -dy;
      return [+(0.5 + dx / b.w).toFixed(4), +(0.5 + dy / b.h).toFixed(4)];
    };
    if (m === 'lasso') {
      if (!s || s.kind !== 'image') { this.store.notify('Select a picture first.'); return; }
      const cut = s.image!.cut ?? { on: true, pts: [], strokes: [], feather: 10 };
      this.sub('image', { cut: { ...cut, on: true, pts: [...cut.pts, local(p)] } });
      // drag to draw freely
      const mv = (ev: PointerEvent) => { const c = this.sel()?.image?.cut; if (c) this.sub('image', { cut: { ...c, pts: [...c.pts, local(this.at(ev))] } }, 'lasso'); };
      const up = () => { document.removeEventListener('pointermove', mv); document.removeEventListener('pointerup', up); };
      document.addEventListener('pointermove', mv); document.addEventListener('pointerup', up);
      return;
    }
    const br = this.brush();
    if (m === 'brush') {
      this.strokePts = [[+p.fx.toFixed(4), +p.fy.toFixed(4)]];
      const l = newStroke(this.strokePts, { w: br.w, color: br.color, alpha: br.alpha, glow: br.glow, neon: br.neon, rough: br.rough }, 'Brush');
      this.edit((t) => { t.layers.push(l); });
      this.selId.set(l.id);
      const mv = (ev: PointerEvent) => { const q = this.at(ev); this.strokePts.push([+q.fx.toFixed(4), +q.fy.toFixed(4)]); this.editLayer(l.id, (x) => { x.stroke!.pts = [...this.strokePts]; }, 'brush' + l.id); };
      const up = () => { document.removeEventListener('pointermove', mv); document.removeEventListener('pointerup', up); this.selId.set(l.id); };
      document.addEventListener('pointermove', mv); document.addEventListener('pointerup', up);
      return;
    }
    // cut / blur painting on the selected picture
    if (!s || s.kind !== 'image') { this.store.notify('Select a picture first.'); return; }
    const erase = m.endsWith('erase'), forCut = m.startsWith('cut');
    const stroke = { pts: [local(p)], r: br.r, erase };
    const put = () => {
      if (forCut) { const c = this.sel()!.image!.cut ?? { on: true, pts: [], strokes: [], feather: 10 }; const ss = [...c.strokes]; ss[ss.length - 1] = { ...stroke, pts: [...stroke.pts] }; this.sub('image', { cut: { ...c, on: true, strokes: ss } }, 'paint'); }
      else { const c = this.sel()!.image!.blurPaint ?? { strokes: [], blur: 50 }; const ss = [...c.strokes]; ss[ss.length - 1] = { ...stroke, pts: [...stroke.pts] }; this.sub('image', { blurPaint: { ...c, strokes: ss } }, 'paint'); }
    };
    if (forCut) { const c = s.image!.cut ?? { on: true, pts: [], strokes: [], feather: 10 }; this.sub('image', { cut: { ...c, on: true, strokes: [...c.strokes, stroke] } }); }
    else { const c = s.image!.blurPaint ?? { strokes: [], blur: 50 }; this.sub('image', { blurPaint: { ...c, strokes: [...c.strokes, stroke] } }); }
    const mv = (ev: PointerEvent) => { stroke.pts.push(local(this.at(ev))); put(); };
    const up = () => { document.removeEventListener('pointermove', mv); document.removeEventListener('pointerup', up); };
    document.addEventListener('pointermove', mv); document.addEventListener('pointerup', up);
  }
  canvasMenu(e: MouseEvent) {
    e.preventDefault();
    const p = this.at(e), l = this.hit(p.fx, p.fy);
    if (l) { this.layerMenu(e, l); return; }
    this.menus.show(e, [
      { label: 'Add text', act: () => this.addText() }, { label: 'Add picture…', act: () => this.addPicture() },
      { label: 'Background colour…', act: () => this.tab.set('layers') },
    ], 'Thumbnail');
  }
  @HostListener('document:keydown', ['$event']) key(e: KeyboardEvent) {
    const s = this.sel();
    if (!s || (e.target as HTMLElement).closest('input,textarea,select')) return;
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); e.stopImmediatePropagation(); this.remove(s.id); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') { e.preventDefault(); e.stopImmediatePropagation(); this.duplicate(s.id); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') { e.stopImmediatePropagation(); this.clip = structuredClone(s); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v' && this.clip) { e.stopImmediatePropagation(); this.add({ ...structuredClone(this.clip), id: uid() }); return; }
    const st = e.shiftKey ? 0.02 : 0.002;
    const mv: Record<string, [number, number]> = { ArrowLeft: [-st, 0], ArrowRight: [st, 0], ArrowUp: [0, -st], ArrowDown: [0, st] };
    if (mv[e.key] && !s.locked) { e.preventDefault(); e.stopImmediatePropagation(); this.patch({ x: s.x + mv[e.key][0], y: s.y + mv[e.key][1] }, 'nudge'); }
  }
  /** copied layer (works between versions and projects while V Edit is open) */
  private clip: Layer | null = null;
  align(where: 'l' | 'c' | 'r' | 't' | 'm' | 'b') {
    const s = this.sel(); if (!s) return;
    const b = lastBoxes.get(s.id); const hw = b ? b.w / this.RW / 2 : s.w / 2, hh = b ? b.h / this.RH / 2 : s.h / 2;
    const p: Partial<Layer> = where === 'l' ? { x: hw + 0.03 } : where === 'c' ? { x: 0.5 } : where === 'r' ? { x: 0.97 - hw } : where === 't' ? { y: hh + 0.04 } : where === 'm' ? { y: 0.5 } : { y: 0.96 - hh };
    this.patch(p);
  }

  /* ------------------------------ saving the picture ------------------------------ */
  saving = signal(false);
  async exportFile(type: 'jpg' | 'png', all = false) {
    const list = all ? this.thumbs() : this.thumb() ? [this.thumb()!] : [];
    if (!list.length) return;
    this.saving.set(true);
    try {
      for (const t of list) {
        const f = await thumbFile(t, type);
        const name = (this.store.doc().name || 'thumbnail') + (list.length > 1 || all ? ' ' + t.name : '') + ' thumbnail';
        const path = await Api.pickTextSave(name, type);
        if (!path) break;
        await Api.writeImage(path, f.url);
        this.store.notify(`Saved ${t.w}×${t.h} ${type.toUpperCase()}, ${(f.bytes / 1024 / 1024).toFixed(2)} MB` + (type === 'jpg' && f.quality < 0.9 ? ` (quality ${Math.round(f.quality * 100)}% to stay under 2 MB)` : ''));
      }
    } catch (e) { this.store.notify('Could not save: ' + (e instanceof Error ? e.message : e), 'error'); }
    this.saving.set(false);
  }

  /* ------------------------------ helpers for the template ------------------------------ */
  edit2bg(c: string) { this.edit((t) => { t.bg = c; }); }
  setHidden(v: boolean) { return (l: Layer) => { l.hidden = v; }; }
  setLocked(v: boolean) { return (l: Layer) => { l.locked = v; }; }
  kindIcon(k: string) { return ({ image: '▣', text: 'T', shape: '◆', icon: '★', stroke: '🖌', texture: '▒' } as Record<string, string>)[k] ?? '•'; }
  kindName(k: string) { return ({ image: 'Picture', text: 'Text', shape: 'Badge / shape', icon: 'Icon', stroke: 'Brush', texture: 'Texture' } as Record<string, string>)[k] ?? k; }
  toUrl(p: string) { return Api.toUrl(p); }
  cropSide(side: string, v: number) {
    const s = this.sel(); if (!s?.image) return;
    this.sub('image', { crop: { ...(s.image.crop ?? { l: 0, t: 0, r: 0, b: 0 }), [side]: v / 100 } }, 'cr' + side);
  }
  colorsText(l: Layer) { return (l.text?.colors ?? []).join(' '); }
  setColors(v: string) { const c = v.split(/[\s,]+/).filter((x) => /^#?[0-9a-f]{3,8}$/i.test(x)).map((x) => (x.startsWith('#') ? x : '#' + x)); this.sub('text', { colors: c.length ? c : null }); }
  grade<K extends keyof ReturnType<typeof defaultEffect>>(k: K, v: ReturnType<typeof defaultEffect>[K]) {
    const s = this.sel(); if (!s?.image) return;
    this.sub('image', { grade: { ...(s.image.grade ?? defaultEffect()), [k]: v } }, 'g' + k);
  }
  sharpOn(on: boolean) { const sh = this.sel()?.image?.sharp ?? { on, shape: 'ellipse' as const, x: 0.5, y: 0.45, w: 0.45, h: 0.6, feather: 40, blur: 50 }; this.sub('image', { sharp: { ...sh, on } }); }
  sharp(p: object, key = 'sh') { const sh = this.sel()?.image?.sharp; if (sh) this.sub('image', { sharp: { ...sh, ...p } }, key); }
  cutClear() { this.sub('image', { cut: { on: false, pts: [], strokes: [], feather: 10 } }); }
  modeTip = computed(() => ({
    move: '', brush: 'Drag on the picture to paint. Each stroke is its own layer.', lasso: 'Click around the person (or drag). The outline closes by itself.',
    cutpaint: 'Paint to add to the cut-out.', cuterase: 'Paint to take away from the cut-out.', blurpaint: 'Paint where it should be blurred.', blurerase: 'Paint to make it sharp again.', pick: 'Click the picture to take that colour.',
  } as Record<Mode, string>)[this.mode()]);
  myThumbs = computed(() => this.tp.of(['thumb']));
  tplPreview(id: string) {
    const t = THUMB_TEMPLATES.find((x) => x.id === id)!.make({ ...this.start(), bg: null, photo: null }, 320, 180);
    const c = document.createElement('canvas'); c.width = 320; c.height = 180;
    renderThumb(c.getContext('2d')!, t, 320, 180);
    return c.toDataURL('image/jpeg', 0.7);
  }
  tplPreviews = computed(() => { this.store.doc().name; return Object.fromEntries(THUMB_TEMPLATES.map((t) => [t.id, this.tplPreview(t.id)])); });

  /* ============================== 2.3.2: part 2 ============================== */

  /* ---- song details from the project (intro card, then the project name and titles) */
  fromProject(): { title: string; credits: string } {
    const d = this.store.doc();
    const intro = d.cards?.intro;
    const title = (intro?.title || '').trim() || (d.name && d.name !== 'Untitled' ? d.name : '');
    let credits = (intro?.subtitle || '').trim();
    if (!credits) {
      const t = d.titles.find((x) => /singer|music|lyrics|பாடல்|இசை|குரல்/i.test(x.text));
      if (t) credits = t.text.replace(/\|/g, ' · ');
    }
    return { title, credits };
  }
  fillFromProject() {
    const t = this.thumb(); if (!t) return;
    const f = this.fromProject();
    if (!f.title && !f.credits) { this.store.notify('The project has no song name yet. Type it in the intro card (Edit page › Cards) or name the project.'); return; }
    const texts = t.layers.filter((l) => l.kind === 'text' && l.text).sort((a, b) => b.text!.size - a.text!.size);
    if (!texts.length) { if (f.title) this.addText(); return; }
    const credit = texts.find((l) => /singer|music|lyrics|credit|பாடல்|இசை/i.test(l.text!.text + ' ' + l.name)) ?? (texts.length > 2 ? texts[texts.length - 1] : null);
    this.edit((x) => {
      const big = x.layers.find((l) => l.id === texts[0].id);
      if (big && f.title) { big.text!.text = big.text!.text === big.text!.text.toUpperCase() && /[a-z]/i.test(big.text!.text) ? f.title.toUpperCase() : f.title; big.name = f.title.slice(0, 24); }
      const cr = credit && credit.id !== texts[0].id ? x.layers.find((l) => l.id === credit.id) : null;
      if (cr && f.credits) { cr.text!.text = f.credits; cr.name = 'Credits'; }
    });
    this.store.notify('Filled in: ' + [f.title && 'song name', f.credits && 'credits'].filter(Boolean).join(' and ') + '.');
  }

  /* ---- Shorts version of the same design */
  makeShorts() {
    const t = this.thumb(); if (!t) return;
    const a = adaptThumb(t, 1080, 1920);
    a.id = uid(); a.name = t.name + ' Shorts';
    this.store.update((d) => { d.thumbs = [...(d.thumbs ?? []), a]; });
    this.cur.set(this.thumbs().length - 1); this.selId.set(null); this.fit();
    this.store.notify('Shorts version made. Move things into the middle if they look small.');
  }

  /* ---- copy layers to other versions */
  others = computed(() => this.thumbs().map((t, i) => ({ t, i })).filter((x) => x.i !== this.cur()));
  copyTo(layerId: string, to: number | 'all') {
    const src = this.thumb(); const l = src?.layers.find((x) => x.id === layerId); if (!src || !l) return;
    this.store.update((d) => {
      (d.thumbs ?? []).forEach((t, i) => {
        if (i === this.cur() || (to !== 'all' && i !== to)) return;
        const c = t.w === src.w && t.h === src.h ? structuredClone(l) : adaptThumb({ ...src, layers: [l] }, t.w, t.h).layers[0];
        t.layers.push({ ...c, id: uid() });
      });
    });
    this.store.notify(to === 'all' ? 'Copied to every other version.' : 'Copied to ' + this.thumbs()[to].name + '.');
  }

  /* ---- colours: from the picture, matching sets, contrast, colour picker */
  colours = signal<string[]>([]);
  readColours() { const t = this.thumb(); if (t) this.colours.set(pictureColours(t)); }
  behind = computed(() => { this.boxTick(); const t = this.thumb(), l = this.sel(); if (!t || !l || l.kind !== 'text') return null; try { return colourBehind(t, l.id); } catch { return null; } });
  suggest = computed(() => { const b = this.behind(); return b ? colourSet(b) : []; });
  contrastNow = computed(() => { const b = this.behind(), l = this.sel(); if (!b || !l?.text) return 0; return contrast(rgbOf(l.text.color), rgbOf(b)); });
  pickAt(fx: number, fy: number) {
    const c = this.cv()?.nativeElement; if (!c) return;
    const d = c.getContext('2d')!.getImageData(Math.floor(fx * c.width), Math.floor(fy * c.height), 1, 1).data;
    const col = '#' + [d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, '0')).join('');
    this.useColour(col);
    this.mode.set('move');
  }
  useColour(col: string) {
    const l = this.sel(); if (!l) { this.store.notify('Picked ' + col + '. Select a text or badge to use it.'); return; }
    if (l.kind === 'text') this.sub('text', { color: col, colors: null, gradient: null });
    else if (l.kind === 'shape') this.sub('shape', { fill: col });
    else if (l.kind === 'icon') this.sub('icon', { color: col });
    else if (l.kind === 'stroke') this.sub('stroke', { color: col });
    else if (l.kind === 'texture') this.sub('texture', { color: col });
  }

  /* ---- advice */
  adviceOn = signal(Api.getLS('vedit.thumbAdvice') !== '0');
  setAdvice(on: boolean) { this.adviceOn.set(on); Api.setLS('vedit.thumbAdvice', on ? '1' : '0'); }
  advice = computed(() => { this.boxTick(); const t = this.thumb(); if (!t || !this.adviceOn()) return []; try { return thumbAdvice(t); } catch { return []; } });
  warnCount = computed(() => this.advice().filter((a) => a.level === 'warn').length);
  showAdvice = signal(false);

  /* ---- preview: how it looks on YouTube and on a phone */
  previewOpen = signal<'' | 'yt' | 'phone'>('');
  previewDark = signal(true);
  previewUrl = signal('');
  async openPreview(kind: 'yt' | 'phone') {
    const t = this.thumb(); if (!t) return;
    await thumbReady(t);
    const W = 640, H = Math.round((W * t.h) / t.w), c = document.createElement('canvas'); c.width = W; c.height = H;
    renderThumb(c.getContext('2d')!, t, W, H);
    this.previewUrl.set(c.toDataURL('image/jpeg', 0.9));
    this.previewOpen.set(kind);
    this.queue(); // the editor's boxes were drawn at another size
  }
  channel = computed(() => this.store.branding().channelName || this.brand().channel || 'Your channel');
  songTitle = computed(() => this.fromProject().title || this.store.doc().name || 'Song title');
  previewLength = computed(() => { const d = this.store.duration(); return d > 0 ? Math.floor(d / 60) + ':' + String(Math.floor(d % 60)).padStart(2, '0') : '4:05'; });

  /* ---- brand kit (kept on this computer, used in every project) */
  brand = signal<{ font1: string; font2: string; colors: string[]; logo: string; channel: string }>(this.loadBrand());
  private loadBrand() {
    const def = { font1: 'Baloo Thambi 2', font2: 'Poppins', colors: ['#ffeb3b', '#e53935', '#ffffff'], logo: '', channel: '' };
    try { return { ...def, ...JSON.parse(Api.getLS('vedit.thumbBrand') || '{}') }; } catch { return def; }
  }
  setBrand(p: Partial<ReturnType<ThumbEditor['loadBrand']>>) { const b = { ...this.brand(), ...p }; this.brand.set(b); Api.setLS('vedit.thumbBrand', JSON.stringify(b)); }
  setBrandColour(i: number, c: string) { const cs = [...this.brand().colors]; cs[i] = c; this.setBrand({ colors: cs }); }
  async pickLogo() { const p = await Api.pickImage(); if (p) this.setBrand({ logo: p }); }
  addLogo() {
    const b = this.brand(); if (!b.logo) { void this.pickLogo(); return; }
    const t = this.thumb(), k = t ? t.w / t.h : 16 / 9;
    this.add(newImage(b.logo, 'Logo', { x: 0.08, y: 0.08 * k, w: 0.1, h: 0.1 * k }));
  }
  applyBrand() {
    const t = this.thumb(); if (!t) return;
    const b = this.brand();
    const texts = t.layers.filter((l) => l.kind === 'text').sort((a, c) => (c.text?.size ?? 0) - (a.text?.size ?? 0));
    this.edit((x) => {
      x.layers.forEach((l) => {
        if (l.kind === 'text' && l.text && !/\p{Extended_Pictographic}/u.test(l.text.text)) {
          const main = l.id === texts[0]?.id;
          l.text.font = main ? b.font1 : b.font2;
          if (main) { l.text.color = b.colors[0]; l.text.colors = null; l.text.gradient = null; }
        }
        if (l.kind === 'shape' && l.shape?.fill) l.shape.fill = b.colors[1];
        if (l.kind === 'stroke' && l.stroke) l.stroke.color = b.colors[0];
      });
    });
    this.store.notify('Your fonts and colours are on this design (Ctrl+Z to undo).');
  }

  /* ---- one design for many songs */
  batchOpen = signal(false);
  async closeBatch() {
    if (this.batchBusy()) return;
    if (this.batchNames().trim() && !(await this.store.warn.confirm('warnDiscard', 'Close without saving the thumbnails?', 'The song names you typed are thrown away.', 'Close', false))) return;
    this.batchOpen.set(false);
  }
  batchNames = signal('');
  batchPics = signal<string[]>([]);
  batchBusy = signal('');
  async batchPickPics() { const p = (await Api.pickMedia()).filter((x) => /\.(jpe?g|png|webp|bmp)$/i.test(x) || x.startsWith('browser:')); this.batchPics.set(p); }
  async runBatch() {
    const t = this.thumb(); if (!t) return;
    const names = this.batchNames().split('\n').map((x) => x.trim()).filter(Boolean);
    if (!names.length) { this.store.notify('Type one song name on each line.'); return; }
    const folder = isTauri() ? await Api.pickFolder() : 'browser:';
    if (!folder) return;
    const title = t.layers.filter((l) => l.kind === 'text').sort((a, b) => (b.text?.size ?? 0) - (a.text?.size ?? 0))[0];
    const bg = t.layers.find((l) => l.kind === 'image');
    let done = 0;
    try {
      for (let i = 0; i < names.length; i++) {
        this.batchBusy.set(`${i + 1} of ${names.length}`);
        const c: Thumb = structuredClone(t);
        const L = title ? c.layers.find((l) => l.id === title.id) : null;
        if (L?.text) L.text.text = L.text.text === L.text.text.toUpperCase() && /[a-z]/i.test(L.text.text) ? names[i].toUpperCase() : names[i];
        const pic = this.batchPics()[i];
        const B = bg && pic ? c.layers.find((l) => l.id === bg.id) : null;
        if (B?.image) B.image.src = pic;
        const f = await thumbFile(c, 'jpg');
        const safe = names[i].replace(/[\\/:*?"<>|]/g, '').slice(0, 80) || 'song ' + (i + 1);
        await Api.writeImage(folder === 'browser:' ? safe + '.jpg' : folder + (folder.includes('\\') ? '\\' : '/') + safe + ' thumbnail.jpg', f.url);
        done++;
      }
      this.store.notify(`Saved ${done} thumbnail${done === 1 ? '' : 's'}.`);
      this.batchOpen.set(false);
    } catch (e) { this.store.notify(`Saved ${done}. Then: ` + (e instanceof Error ? e.message : e), 'error'); }
    this.batchBusy.set('');
    this.queue();
  }

  /* ---- the thumbnail as a still at the start of the video (switch) */
  intro = computed(() => this.store.doc().thumbIntro ?? null);
  introBusy = signal(false);
  async setIntro(on: boolean, sec = this.intro()?.sec ?? 1.5) {
    const t = this.thumb();
    const old = this.intro();
    // take away the old still (its clip and its own track when empty)
    if (old?.clipId) {
      this.store.update((d) => {
        d.clips = d.clips.filter((c) => c.id !== old.clipId);
        if (old.trackId && !d.clips.some((c) => c.track === old.trackId) && d.tracks.filter((x) => x.kind === 'video').length > 1) d.tracks = d.tracks.filter((x) => x.id !== old.trackId);
      });
    }
    if (!on || !t) { this.store.update((d) => { d.thumbIntro = { on: false, sec, clipId: null, trackId: null }; }); return; }
    if (!isTauri()) { this.store.notify('The thumbnail at the start works in the V Edit app.'); return; }
    this.introBusy.set(true);
    try {
      const tall = this.store.doc().aspect === '9:16';
      const use = this.thumbs().find((x) => (x.h > x.w) === tall && x.w !== x.h) ?? t;
      const f = await thumbFile(use, 'jpg');
      const path = await Api.writeAsset(f.url, 'jpg');
      const [m] = await this.store.importPaths([path]);
      if (!m) throw new Error('the picture could not be added');
      const tid = 'THUMB';
      this.store.update((d) => {
        if (!d.tracks.some((x) => x.id === tid)) d.tracks.unshift({ id: tid, kind: 'video', name: 'Thumbnail', muted: false });
      });
      const id = this.store.addToTimeline(m.id, { track: tid, start: 0 });
      if (id) this.store.setClip(id, { length: sec, region: sec, fadeOut: Math.min(0.4, sec / 3), fit: 'cover' });
      this.store.update((d) => { d.thumbIntro = { on: true, sec, clipId: id, trackId: tid }; });
      this.store.notify(`The thumbnail shows for the first ${sec} s (top track "Thumbnail"). Change the design? Switch it off and on to update it.`);
    } catch (e) { this.store.notify('Could not add the thumbnail: ' + (e instanceof Error ? e.message : e), 'error'); }
    this.introBusy.set(false);
  }

  /* ---- best frames of a video */
  finding = signal('');
  async findBest() {
    const m = this.store.media(this.frameMedia() ?? ''); if (!m || m.kind !== 'video') return;
    const N = Math.min(80, Math.max(24, Math.round(m.duration / 3)));
    const scored: { t: number; s: number; url: string }[] = [];
    const c = document.createElement('canvas'); c.width = 160; c.height = 90;
    const g = c.getContext('2d', { willReadFrequently: true })!;
    for (let i = 0; i < N; i++) {
      this.finding.set(`Looking at frames… ${Math.round((i / N) * 100)}%`);
      const t = ((i + 0.5) / N) * m.duration;
      const v = await this.seekVid(m.path, t);
      try { g.drawImage(v, 0, 0, 160, 90); scored.push({ t, s: frameScore(g.getImageData(0, 0, 160, 90)), url: c.toDataURL('image/jpeg', 0.7) }); } catch { /* not readable */ }
    }
    // the 12 best, not too close to each other
    const gap = m.duration / 30, out: typeof scored = [];
    for (const f of [...scored].sort((a, b) => b.s - a.s)) { if (f.s <= 0) break; if (out.every((o) => Math.abs(o.t - f.t) > gap)) out.push(f); if (out.length >= 12) break; }
    out.sort((a, b) => a.t - b.t);
    this.finding.set('');
    if (!out.length) { this.store.notify('No sharp, well-lit frames found. Pick one by hand.'); return; }
    this.strip.set(out.map((f) => ({ t: f.t, url: f.url })));
    this.frameT.set(out[0].t); void this.previewFrame();
    this.store.notify(`The ${out.length} sharpest, best-lit frames (no AI). Click one.`);
  }

  /* ---- a cut-out PNG (made in another app or a website) */
  async addCutout() {
    const p = await Api.pickImage(); if (!p) return;
    this.add(newImage(p, 'Cut-out', { x: 0.72, y: 0.55, w: 0.42, h: 0.9, fx: { shadow: { blur: 0.03, x: 0, y: 0.01, color: 'rgba(0,0,0,.6)' } } }));
  }

  /* ---- frozen text effect */
  stillFx = STILL_FX;
  still(p: Partial<StillFx>, key = '') {
    const l = this.sel(); if (!l?.text) return;
    const cur: StillFx = l.text.still ?? { on: true, kind: 'dust', amount: 35, strength: 60, dir: 0 };
    this.sub('text', { still: { ...cur, ...p } }, key);
  }
}
