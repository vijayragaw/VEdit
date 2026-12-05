import { ASPECTS, Aspect } from '../core/models';
import { AfterViewInit, Component, ElementRef, computed, effect, inject, signal, viewChild } from '@angular/core';
import { Store } from '../core/store';
import { Engine, Hit } from '../core/engine';
import { Transform } from '../core/transform';
import { Icon } from '../ui/icons';

const clock = (t: number) => `${Math.floor(t / 60).toString().padStart(2, '0')}:${(t % 60).toFixed(2).padStart(5, '0')}`;

type Drag =
  | { mode: 'move'; px0: number; py0: number; x0: number; y0: number; pan?: { x0: number; y0: number; id: string } }
  | { mode: 'size'; cx: number; cy: number; d0: number; size0: number }
  | { mode: 'stretch'; axis: 'x' | 'y'; cx: number; cy: number; d0: number; size0: number };

/** The player: shows the frame, lets you pick anything on it, drag it to move and pull a corner to resize. */
@Component({
  selector: 've-preview',
  imports: [Icon],
  host: { '[class.full]': 'store.fullView()', '[class.idle]': 'store.fullView() && idle()', '(pointermove)': 'wake()', '(pointerdown)': 'wake()' },
  template: `
  <div class="head">
    <span class="ttl">Player</span>
    @if (store.activeShort(); as id) {
      <span class="chip act">Short: {{ shortName() }}</span>
      <button class="sm" (click)="store.activeShort.set(null)">Back to full video</button>
    }
    <span class="sp"></span>
    @if (box()) {
      <span class="mute small hint">Drag to move · corner to resize · arrow keys nudge</span>
      <button class="sm" (click)="tf.reset()" title="Put the selected item back in its default place and size">Reset</button>
    } @else {
      <span class="mute small hint">Click text, the logo or a picture to move or resize it</span>
    }
    <button type="button" class="sm fs" (click)="store.fullView.set(true)" title="See the video on the whole screen, exactly as it will export (F). Esc to come back"><ve-icon name="full" [size]="14" /> Full screen</button>
    <div class="seg" role="group" aria-label="Project shape">
      @for (a of aspects; track a.v) {
        <button type="button" [class.on]="store.doc().aspect === a.v" [disabled]="store.activeShort() != null" (click)="setAspect(a.v)" [title]="a.t">{{ a.l }}</button>
      }
    </div>
  </div>
  <div class="stage" #stage>
    <canvas #cv [class.grab]="hover() && !store.fullView()" [class.dragging]="drag() != null" (pointerdown)="down($event)" (pointermove)="mv($event)" (pointerup)="up()" (pointercancel)="up()"></canvas>
    @if (!store.fullView() && box(); as b) {
      <div class="sel" [style.left.px]="b.x" [style.top.px]="b.y" [style.width.px]="b.w" [style.height.px]="b.h">
        @for (c of corners; track c) {
          <i class="hd" [class]="'hd ' + c" (pointerdown)="sizeDown($event)" title="Drag to resize"></i>
        }
        @if (stretchable()) {
          <i class="hs ml" (pointerdown)="stretchDown($event, 'x')" title="Drag to make the text wider or narrower"></i>
          <i class="hs mr" (pointerdown)="stretchDown($event, 'x')" title="Drag to make the text wider or narrower"></i>
          <i class="hs mt" (pointerdown)="stretchDown($event, 'y')" title="Drag to make the text taller or flatter"></i>
          <i class="hs mb" (pointerdown)="stretchDown($event, 'y')" title="Drag to make the text taller or flatter"></i>
        }
        <span class="lbl">{{ label() }}</span>
      </div>
    }
  </div>
  <div class="tp">
    <span class="clock">{{ clock(store.time()) }} <span class="mute">/ {{ clock(range()[1]) }}</span></span>
    <span class="sp"></span>
    <button class="ib" (click)="engine.seek(range()[0])" aria-label="Go to start" title="Go to start (Home)"><ve-icon name="start" /></button>
    <button class="ib" (click)="engine.seek(store.time() - 5)" aria-label="Back 5 seconds" title="Back 5 seconds (Shift+←)"><ve-icon name="back" /></button>
    <button class="play" (click)="engine.toggle()" [attr.aria-label]="store.playing() ? 'Pause' : 'Play'" title="Play or pause (Space)"><ve-icon [name]="store.playing() ? 'pause' : 'play'" [size]="18" [fill]="true" /></button>
    <button class="ib" (click)="engine.seek(store.time() + 5)" aria-label="Forward 5 seconds" title="Forward 5 seconds (Shift+→)"><ve-icon name="fwd" /></button>
    <span class="sp"></span>
    <ve-icon name="volume" [size]="15" />
    <input type="range" class="vol" min="0" max="100" [value]="vol()" (input)="setVol(+$any($event.target).value)" aria-label="Preview volume" title="Player volume (does not change the export)" />
    <button class="ib" (click)="store.fullView.update((v) => !v)" [attr.aria-label]="store.fullView() ? 'Leave full screen' : 'Full screen'"
            [title]="store.fullView() ? 'Leave full screen (Esc or F)' : 'Full-screen preview (F)'"><ve-icon [name]="store.fullView() ? 'unfull' : 'full'" /></button>
  </div>
  <input type="range" class="seek" min="0" [max]="range()[1] - range()[0]" step="0.01" [value]="store.time() - range()[0]" (input)="engine.seek(range()[0] + +$any($event.target).value)" aria-label="Position" title="Position in the video" />`,
  styles: [`
    :host{display:flex;flex-direction:column;min-width:0;min-height:0;height:100%;background:var(--bg0)}
    .head{display:flex;gap:8px;align-items:center;padding:6px 10px;border-bottom:1px solid var(--line);background:var(--bg1);min-height:38px}
    .ttl{font-weight:600}
    .chip.act{background:var(--acbg);color:var(--ac2)}
    .hint{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .seg{display:flex;border:1px solid var(--line);border-radius:7px;overflow:hidden;flex:none}
    .seg button{border:0;border-radius:0;background:var(--bg2);padding:3px 9px;font-size:12px}
    .seg button.on{background:var(--acbg);color:var(--ac2)}
    .stage{position:relative;flex:1;min-height:0;display:flex;align-items:center;justify-content:center;padding:14px;background:var(--stage, #0b0b0d)}
    canvas{max-width:100%;max-height:100%;background:#000;box-shadow:0 8px 40px rgba(0,0,0,.6);touch-action:none}
    canvas.grab{cursor:move}canvas.dragging{cursor:grabbing}
    .sel{position:absolute;border:1.5px solid var(--ac);box-shadow:0 0 0 1px rgba(0,0,0,.5);pointer-events:none}
    .hd{position:absolute;width:12px;height:12px;background:#fff;border:2px solid var(--ac);border-radius:3px;pointer-events:auto;touch-action:none}
    .hd.tl{left:-7px;top:-7px;cursor:nwse-resize}.hd.tr{right:-7px;top:-7px;cursor:nesw-resize}
    .hd.bl{left:-7px;bottom:-7px;cursor:nesw-resize}.hd.br{right:-7px;bottom:-7px;cursor:nwse-resize}
    .hs{position:absolute;width:10px;height:10px;border-radius:3px;background:#fff;border:2px solid var(--ac);pointer-events:auto}
    .hs.ml{left:-6px;top:calc(50% - 5px);cursor:ew-resize}.hs.mr{right:-6px;top:calc(50% - 5px);cursor:ew-resize}
    .hs.mt{top:-6px;left:calc(50% - 5px);cursor:ns-resize}.hs.mb{bottom:-6px;left:calc(50% - 5px);cursor:ns-resize}
    .lbl{position:absolute;left:-1px;top:-22px;font-size:10px;background:var(--ac);color:var(--on-ac,#04282b);padding:1px 6px;border-radius:4px 4px 0 0;white-space:nowrap;font-weight:600}
    .tp{display:flex;align-items:center;gap:6px;padding:6px 12px 2px;background:var(--bg1);border-top:1px solid var(--line)}
    .ib{display:inline-grid;place-items:center;width:30px;height:28px;padding:0;background:transparent;border-color:transparent;color:var(--ink2)}
    .ib:hover{background:var(--bg3);color:var(--ink)}
    .play{display:grid;place-items:center;width:38px;height:38px;border-radius:50%;padding:0;background:var(--ink);color:var(--bg0);border:0}
    .clock{font:600 12px ui-monospace,Consolas,monospace;min-width:150px}
    .seek{display:block;width:auto;margin:0 12px 6px}.vol{width:90px}
    .fs{display:inline-flex;align-items:center;gap:4px;flex:none}
    /* full-screen preview: only the video; controls show on mouse move */
    :host(.full){position:fixed;inset:0;z-index:300;background:#000}
    :host(.full) .head{display:none}
    :host(.full) .stage{padding:0;background:#000}
    :host(.full) canvas{box-shadow:none;width:100%;height:100%;object-fit:contain;cursor:pointer}
    :host(.full) .tp,:host(.full) .seek{position:absolute;left:0;right:0;z-index:2;transition:opacity .3s}
    :host(.full) .tp{bottom:22px;background:transparent;border:0;padding:6px 18px}
    :host(.full) .seek{bottom:0;margin:0;padding:0 18px 8px;background:transparent}
    :host(.full)::after{content:'';position:absolute;left:0;right:0;bottom:0;height:110px;background:linear-gradient(transparent,rgba(0,0,0,.75));pointer-events:none;transition:opacity .3s}
    :host(.full) .tp,:host(.full) .clock{color:#fff}
    :host(.full) .ib{color:#eee}
    :host(.idle) .tp,:host(.idle) .seek,:host(.idle)::after{opacity:0;pointer-events:none}
    :host(.idle) canvas{cursor:none}
  `],
})
export class Preview implements AfterViewInit {
  store = inject(Store);
  engine = inject(Engine);
  tf = inject(Transform);
  cv = viewChild.required<ElementRef<HTMLCanvasElement>>('cv');
  stage = viewChild.required<ElementRef<HTMLDivElement>>('stage');
  vol = signal(100);
  drag = signal<Drag | null>(null);
  /** text can be stretched wider / taller with the side handles */
  stretchable = computed(() => { this.store.doc(); this.store.selection(); return this.tf.movable() && this.tf.get()?.sx != null; });
  stretchDown(e: PointerEvent, axis: 'x' | 'y') {
    e.stopPropagation(); e.preventDefault();
    const h = this.selHit(), pl = this.tf.get();
    if (!h || !pl) return;
    const cx = h.x + h.w / 2, cy = h.y + h.h / 2, p = this.pos(e);
    this.cv().nativeElement.setPointerCapture(e.pointerId);
    this.store.beginGesture();
    const d0 = Math.max(4, Math.abs(axis === 'x' ? p.x - cx : p.y - cy));
    this.drag.set({ mode: 'stretch', axis, cx, cy, d0, size0: axis === 'x' ? pl.sx ?? 100 : pl.sy ?? 100 });
  }
  hover = signal(false);
  /** Bumped after every draw so the selection box follows animations and edits. */
  private tick = signal(0);
  corners = ['tl', 'tr', 'bl', 'br'];
  clock = clock;
  range = computed<[number, number]>(() => {
    const id = this.store.activeShort();
    const s = id ? this.store.doc().shorts.find((x) => x.id === id) : null;
    return s ? [s.start, s.end] : [0, this.store.duration()];
  });
  shortName = computed(() => this.store.doc().shorts.find((s) => s.id === this.store.activeShort())?.name ?? '');

  /** The selected item's box in CSS pixels inside the stage. */
  box = computed(() => {
    this.tick(); this.store.time(); this.store.doc(); this.store.branding();
    const h = this.selHit();
    const c = this.cv()?.nativeElement, st = this.stage()?.nativeElement;
    if (!h || !c || !st || !c.width) return null;
    const r = c.getBoundingClientRect(), sr = st.getBoundingClientRect();
    const k = r.width / c.width;
    return { x: r.left - sr.left + h.x * k, y: r.top - sr.top + h.y * k, w: Math.max(8, h.w * k), h: Math.max(8, h.h * k) };
  });
  label = computed(() => {
    const s = this.store.selection();
    return !s ? '' : s.type === 'title' ? (this.store.selectedTitle()?.kind === 'sticker' ? 'Sticker' : 'Text') : s.type === 'lyric' ? 'Lyric track' : s.type === 'brand' ? 'Logo' : s.type === 'card' ? 'Card text' : s.type === 'clip' ? (this.store.selectedClip()?.pip ? 'Picture in picture' : 'Picture') : '';
  });

  /** Clicking here takes keyboard focus away from text boxes, so shortcuts work again (capture phase: runs before drags stop the event). */
  private focusFix = inject(ElementRef).nativeElement.addEventListener('pointerdown', (e: PointerEvent) => {
    const a = document.activeElement as HTMLElement | null;
    if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && !(e.target as HTMLElement).closest('input,textarea,select')) a.blur();
  }, true);
  ngAfterViewInit() {
    this.engine.attach(this.cv().nativeElement);
    this.engine.onDrawn = () => this.tick.update((v) => v + 1);
    new ResizeObserver(() => this.tick.update((v) => v + 1)).observe(this.stage().nativeElement);
  }
  idle = signal(false);
  private idleTimer = 0;
  /** in full screen the controls hide after 2.5 s without mouse movement */
  wake() {
    this.idle.set(false);
    clearTimeout(this.idleTimer);
    if (this.store.fullView()) this.idleTimer = window.setTimeout(() => this.idle.set(true), 2500);
  }
  private fullFx = effect(() => {
    const on = this.store.fullView();
    this.engine.requestDraw();
    this.wake();
    // also make the window itself full screen where the system allows it
    try {
      if (on && !document.fullscreenElement) void document.documentElement.requestFullscreen?.().catch(() => undefined);
      if (!on && document.fullscreenElement) void document.exitFullscreen?.().catch(() => undefined);
    } catch { /* not allowed here: the player still fills the window */ }
  });
  private fsExit = document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && this.store.fullView()) this.store.fullView.set(false); });
  aspects = ASPECTS;
  setAspect(v: Aspect) { this.store.update((d) => { d.aspect = v; }); }
  setVol(v: number) { this.vol.set(v); this.engine.master = v / 100; }

  private selHit(): Hit | null {
    const s = this.store.selection();
    if (!s) return null;
    const hs = this.engine.hits;
    if (s.type === 'lyric') {
      // the selected line, or the line of its track that is on screen now
      const d = this.store.doc();
      const l = d.lyrics.find((x) => x.id === s.id);
      return hs.find((h) => h.type === 'lyric' && h.id === s.id) ?? hs.find((h) => h.type === 'lyric' && d.lyrics.find((x) => x.id === h.id)?.track === l?.track) ?? null;
    }
    return hs.find((h) => h.type === s.type && h.id === s.id) ?? null;
  }
  /** Pointer position in canvas pixels and in % of the frame. */
  private pos(e: PointerEvent) {
    const c = this.cv().nativeElement, r = c.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * c.width, y = ((e.clientY - r.top) / r.height) * c.height;
    return { x, y, px: (x / c.width) * 100, py: (y / c.height) * 100 };
  }
  private hitAt(x: number, y: number): Hit | null {
    const hs = this.engine.hits;
    for (let i = hs.length - 1; i >= 0; i--) { const h = hs[i]; if (x >= h.x && x <= h.x + h.w && y >= h.y && y <= h.y + h.h) return h; }
    return null;
  }
  down(e: PointerEvent) {
    if (this.store.fullView()) { this.engine.toggle(); return; } // in full screen a click plays or pauses
    const p = this.pos(e);
    const h = this.hitAt(p.x, p.y);
    if (!h) { this.store.selection.set(null); return; }
    if (h.type === 'lyric') {
      const l = this.store.doc().lyrics.find((x) => x.id === h.id);
      if (l?.track) this.store.curTrack.set(l.track);
    }
    this.store.selection.set({ type: h.type, id: h.id });
    this.store.clearMulti();
    const lk = this.store.lockedName(h.type, h.id);
    if (lk) { this.store.notify(`${lk} is locked. Click its 🔒 to unlock it.`); return; }
    this.cv().nativeElement.setPointerCapture(e.pointerId);
    this.store.beginGesture();
    const pl = this.tf.get();
    if (pl) { this.drag.set({ mode: 'move', px0: p.px, py0: p.py, x0: pl.x, y0: pl.y }); return; }
    // a picture that fills the frame: dragging moves it inside the frame when it is zoomed
    const c = h.type === 'clip' ? this.store.clip(h.id) : undefined;
    if (c) this.drag.set({ mode: 'move', px0: p.px, py0: p.py, x0: 0, y0: 0, pan: { x0: c.panX, y0: c.panY, id: c.id } });
  }
  sizeDown(e: PointerEvent) {
    if (!this.tf.movable() && this.store.selection() && this.store.lockedName(this.store.selection()!.type, this.store.selection()!.id)) { e.stopPropagation(); this.store.notify('This is on a locked track.'); return; }
    e.stopPropagation(); e.preventDefault();
    const h = this.selHit();
    if (!h) return;
    const s = this.store.selection();
    // pulling a corner of a full-frame picture turns it into picture-in-picture
    if (s?.type === 'clip') {
      const c = this.store.clip(s.id);
      const [W, H] = this.engine.size();
      if (c && !c.pip) this.store.setPip(c.id, true, { x: (h.x + h.w / 2) / W, y: (h.y + h.h / 2) / H, w: Math.min(1, h.w / W) });
    }
    const pl = this.tf.get();
    if (!pl) return;
    const cx = h.x + h.w / 2, cy = h.y + h.h / 2;
    const p = this.pos(e);
    this.cv().nativeElement.setPointerCapture(e.pointerId);
    this.store.beginGesture();
    this.drag.set({ mode: 'size', cx, cy, d0: Math.max(4, Math.hypot(p.x - cx, p.y - cy)), size0: pl.size });
  }
  mv(e: PointerEvent) {
    if (this.store.fullView()) return;
    const p = this.pos(e);
    const d = this.drag();
    if (!d) { this.hover.set(!!this.hitAt(p.x, p.y)); return; }
    if (d.mode === 'size') {
      const k = Math.hypot(p.x - d.cx, p.y - d.cy) / d.d0;
      this.tf.set({ size: d.size0 * k });
      return;
    }
    if (d.mode === 'stretch') {
      const k = Math.abs(d.axis === 'x' ? p.x - d.cx : p.y - d.cy) / d.d0;
      this.tf.set(d.axis === 'x' ? { sx: d.size0 * k } : { sy: d.size0 * k });
      return;
    }
    if (d.pan) {
      const c = this.store.clip(d.pan.id);
      if (!c || (c.zoom || 1) <= 1.001 && c.fit !== 'cover') return;
      const k = 1 / Math.max(0.2, (c.zoom || 1) - 0.999);
      this.store.setClip(d.pan.id, { panX: Math.min(1, Math.max(0, d.pan.x0 - ((p.px - d.px0) / 100) * k)), panY: Math.min(1, Math.max(0, d.pan.y0 - ((p.py - d.py0) / 100) * k)) }, 'pan');
      return;
    }
    this.tf.set({ x: d.x0 + (p.px - d.px0), y: d.y0 + (p.py - d.py0) });
  }
  up() {
    if (!this.drag()) return;
    this.drag.set(null);
    this.store.endGesture();
  }
}
