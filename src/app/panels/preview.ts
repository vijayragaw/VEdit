import { ASPECTS, Aspect } from '../core/models';
import { AfterViewInit, Component, ElementRef, computed, effect, inject, signal, viewChild } from '@angular/core';
import { Store } from '../core/store';
import { Engine, Hit } from '../core/engine';
import { Transform } from '../core/transform';
import { Icon } from '../ui/icons';
import { Settings } from '../core/settings';
import { MenuItem, Menus } from '../ui/menu';
import { Templates, kindName } from '../core/templates';
import { defaultSpot } from '../core/spot';

const clock = (t: number) => `${Math.floor(t / 60).toString().padStart(2, '0')}:${(t % 60).toFixed(2).padStart(5, '0')}`;

type Drag =
  | { mode: 'move'; px0: number; py0: number; x0: number; y0: number; pan?: { x0: number; y0: number; id: string }; off?: { x: [number, number, number]; y: [number, number, number] }; others?: { x: number[]; y: number[] } }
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
      <span class="mute small hint">Drag to move · corner to resize · arrow keys nudge · Alt: no snap</span>
      @if (tf.movable()) {
        <div class="seg al" role="group" aria-label="Align">
          <button type="button" (click)="align('x', 0)" title="Align to the left edge">⇤</button>
          <button type="button" (click)="align('x', 1)" title="Centre left to right">↔</button>
          <button type="button" (click)="align('x', 2)" title="Align to the right edge">⇥</button>
          <button type="button" (click)="align('y', 0)" title="Align to the top">⤒</button>
          <button type="button" (click)="align('y', 1)" title="Centre top to bottom">↕</button>
          <button type="button" (click)="align('y', 2)" title="Align to the bottom">⤓</button>
        </div>
      }
      <button class="sm" (click)="tf.reset()" title="Put the selected item back in its default place and size">Reset</button>
    } @else {
      <span class="mute small hint">Click text, the logo or a picture to move or resize it</span>
    }
    <button type="button" class="sm" (click)="guideMenu($event)" title="Centre lines, smart guides, X / Y readout, thirds grid and Shorts safe area">⌗ Guides</button>
    <button type="button" class="sm fs" (click)="store.fullView.set(true)" title="See the video on the whole screen, exactly as it will export (F). Esc to come back"><ve-icon name="full" [size]="14" /> Full screen</button>
    <div class="seg" role="group" aria-label="Project shape">
      @for (a of aspects; track a.v) {
        <button type="button" [class.on]="store.doc().aspect === a.v" [disabled]="store.activeShort() != null" (click)="setAspect(a.v)" [title]="a.t">{{ a.l }}</button>
      }
    </div>
  </div>
  <div class="stage" #stage>
    <canvas #cv [class.grab]="hover() && !store.fullView()" [class.dragging]="drag() != null" (pointerdown)="down($event)" (pointermove)="mv($event)" (pointerup)="up()" (pointercancel)="up()" (contextmenu)="ctx($event)"></canvas>
    @if (store.spotPick() && frame(); as f) {
      <div class="gd pickmode" [style.left.px]="f.x" [style.top.px]="f.y" [style.width.px]="f.w" [style.height.px]="f.h">
        @if (spotMark(); as m) { <i class="spm" [style.left.%]="m.x" [style.top.%]="m.y" [style.width.px]="m.r * f.w * 2" [style.height.px]="m.r * f.w * 2"></i> }
        <span class="pickhint">Click the spot</span>
      </div>
    }
    @if (!store.fullView() && frame(); as f) {
      <div class="gd" [style.left.px]="f.x" [style.top.px]="f.y" [style.width.px]="f.w" [style.height.px]="f.h">
        @if (settings.flag('guideGrid')) { <i class="gl v th" style="left:33.333%"></i><i class="gl v th" style="left:66.667%"></i><i class="gl h th" style="top:33.333%"></i><i class="gl h th" style="top:66.667%"></i> }
        @if (settings.flag('guideSafe')) { <div class="safe" [style.left.%]="safe().l" [style.top.%]="safe().t" [style.right.%]="safe().r" [style.bottom.%]="safe().b"><span>{{ safe().name }}</span></div> }
        @if (drag()?.mode === 'move' && settings.flag('guideCenter')) { <i class="gl v ctr" style="left:50%"></i><i class="gl h ctr" style="top:50%"></i> }
        @for (g of guides(); track $index) { <i class="gl on" [class.v]="g.a === 'x'" [class.h]="g.a === 'y'" [style.left.%]="g.a === 'x' ? g.v : null" [style.top.%]="g.a === 'y' ? g.v : null"></i> }
      </div>
    }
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
        @if (readout(); as r) { <span class="xy">X {{ r.x }}% · Y {{ r.y }}%</span> }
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
    .xy{position:absolute;left:50%;bottom:-24px;transform:translateX(-50%);font:600 10.5px ui-monospace,Consolas,monospace;background:rgba(0,0,0,.75);color:#fff;padding:2px 6px;border-radius:4px;white-space:nowrap}
    .gd{position:absolute;pointer-events:none;overflow:hidden}
    .pickmode{outline:2px dashed #ffd54a;outline-offset:-2px;cursor:crosshair}
    .spm{position:absolute;border:2px solid #ffd54a;border-radius:50%;transform:translate(-50%,-50%);box-shadow:0 0 0 2000px rgba(0,0,0,.25)}
    .pickhint{position:absolute;left:8px;top:6px;background:#ffd54a;color:#1a1b26;font-size:11px;font-weight:700;padding:2px 8px;border-radius:10px}
    .gl{position:absolute;display:block}
    .gl.v{top:0;bottom:0;width:0;border-left:1px dashed rgba(255,255,255,.35)}
    .gl.h{left:0;right:0;height:0;border-top:1px dashed rgba(255,255,255,.35)}
    .gl.th{border-color:rgba(255,255,255,.22)}
    .gl.ctr{border-color:rgba(32,197,208,.45)}
    .gl.on{border-color:#ff3ea5;border-style:solid}
    .safe{position:absolute;border:1px dashed rgba(255,213,74,.8);box-shadow:0 0 0 2000px rgba(0,0,0,.18)}
    .safe span{position:absolute;left:4px;top:2px;font-size:10px;color:#ffd54a;text-shadow:0 1px 2px #000}
    .al button{padding:3px 7px}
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
  settings = inject(Settings);
  private menus = inject(Menus);
  private tp = inject(Templates);
  /** snap lines shown while dragging (in % of the frame) */
  guides = signal<{ a: 'x' | 'y'; v: number }[]>([]);
  /** the canvas area inside the stage, in CSS pixels */
  frame = computed(() => {
    this.tick();
    const c = this.cv()?.nativeElement, st = this.stage()?.nativeElement;
    if (!c || !st || !c.width) return null;
    const r = c.getBoundingClientRect(), sr = st.getBoundingClientRect();
    return { x: r.left - sr.left, y: r.top - sr.top, w: r.width, h: r.height };
  });
  /** Shorts / Reels keep the top, bottom and right free for the app's buttons; wide videos get a 5% edge */
  safe = computed(() => {
    const [W, H] = this.engine.size(); this.tick();
    return H > W ? { l: 6, t: 13, r: 14, b: 22, name: 'Shorts / Reels safe area' } : { l: 5, t: 5, r: 5, b: 5, name: 'Safe area' };
  });
  /** the current spot while picking (yellow ring) */
  spotMark = computed(() => {
    const sp = this.store.spotPick(); if (!sp) return null;
    const c = this.store.clip(sp.clipId), s = { ...defaultSpot(), ...(c?.transitionIn?.spot ?? {}) };
    if (sp.field === 'b') return { x: (s.bx ?? 0.5) * 100, y: (s.by ?? 0.5) * 100, r: s.r };
    if (sp.field === 'a2') return { x: (s.x2 ?? s.x) * 100, y: (s.y2 ?? s.y) * 100, r: s.r };
    return { x: s.x * 100, y: s.y * 100, r: s.r };
  });
  readout = computed(() => {
    const d = this.drag(); this.tick();
    if (!d || !this.settings.flag('guideReadout')) return null;
    const h = this.selHit(); if (!h) return null;
    const [W, H] = this.engine.size();
    return { x: (((h.x + h.w / 2) / W) * 100).toFixed(1), y: (((h.y + h.h / 2) / H) * 100).toFixed(1) };
  });
  guideMenu(e: MouseEvent) {
    const st = this.settings;
    const sw = (k: 'guideCenter' | 'guideSmart' | 'guideReadout' | 'guideGrid' | 'guideSafe', label: string): MenuItem => ({ label, on: st.flag(k), act: () => st.setFlag(k, !st.flag(k)) });
    this.menus.show(e, [
      sw('guideCenter', 'Centre lines and snap'), sw('guideSmart', 'Smart guides (other items)'), sw('guideReadout', 'X / Y readout while dragging'),
      { sep: true }, sw('guideGrid', 'Thirds grid'), sw('guideSafe', 'Safe area (Shorts / Reels)'),
    ], 'Player guides');
  }
  /** The selected item's box edges in % of the frame: [left, centre, right] and [top, middle, bottom]. */
  private edges(): { x: [number, number, number]; y: [number, number, number] } | null {
    const h = this.selHit(); if (!h) return null;
    const [W, H] = this.engine.size();
    const x = [h.x / W, (h.x + h.w / 2) / W, (h.x + h.w) / W].map((v) => v * 100) as [number, number, number];
    const y = [h.y / H, (h.y + h.h / 2) / H, (h.y + h.h) / H].map((v) => v * 100) as [number, number, number];
    return { x, y };
  }
  /** Align buttons: edge, centre or other edge of the frame (with the safe margin when that is on). */
  align(axis: 'x' | 'y', where: 0 | 1 | 2) {
    const e = this.edges(), pl = this.tf.get();
    if (!e || !pl) return;
    const sf = this.settings.flag('guideSafe') ? this.safe() : null;
    const lo = sf ? (axis === 'x' ? sf.l : sf.t) : 0, hi = 100 - (sf ? (axis === 'x' ? sf.r : sf.b) : 0);
    const target = where === 0 ? lo : where === 1 ? 50 : hi;
    const delta = target - e[axis][where];
    this.tf.set(axis === 'x' ? { x: pl.x + delta } : { y: pl.y + delta });
  }
  private snapAxis(raw: number, off: [number, number, number], targets: number[], th: number): { v: number; at: number | null } {
    let best = raw, bd = th, at: number | null = null;
    for (const o of off) for (const t of targets) { const dd = Math.abs(raw + o - t); if (dd < bd) { bd = dd; best = t - o; at = t; } }
    return { v: best, at };
  }
  /** right-click on the player */
  ctx(e: MouseEvent) {
    if (this.store.fullView()) return;
    const p = this.pos(e as PointerEvent), h = this.hitAt(p.x, p.y);
    const st = this.store, tf = this.tf;
    if (h) { st.selection.set({ type: h.type, id: h.id }); st.clearMulti(); }
    const g: MenuItem[] = [{ sep: true }, { label: 'Guides…', act: () => this.guideMenu(e) }, { label: 'Full screen', key: 'full', act: () => st.fullView.set(true) }];
    if (!h) {
      this.menus.show(e, [
        { label: 'Add text here', key: 'addText', act: () => { const id = st.addTitle('text', 'Title'); st.setTitleStyle(id, { x: +p.px.toFixed(1), y: +p.py.toFixed(1) }); } },
        { label: 'Paste at playhead', key: 'paste', act: () => { if (!st.paste(st.time())) st.notify('Nothing copied yet.'); } },
        { label: 'Play / pause', key: 'play', act: () => this.engine.toggle() }, ...g], 'Player');
      return;
    }
    const lk = st.lockedName(h.type, h.id);
    if (lk) {
      this.menus.show(e, [{ label: 'Show its settings', act: () => undefined }, { label: 'Unlock ' + lk, act: () => {
        const d = st.doc(); const id = h.type === 'clip' ? st.clip(h.id)!.track : h.type === 'title' ? 'text' : d.lyrics.find((l) => l.id === h.id)?.track ?? d.lyricTracks[0].id; st.toggleLock(id);
      } }], lk + ' is locked');
      return;
    }
    const mv = tf.movable() ? [
      { label: 'Centre on screen', act: () => { this.align('x', 1); this.align('y', 1); } },
      { label: 'Centre left to right', act: () => this.align('x', 1) }, { label: 'Centre top to bottom', act: () => this.align('y', 1) },
      { label: 'Align to left', act: () => this.align('x', 0) }, { label: 'Align to right', act: () => this.align('x', 2) },
      { label: 'Align to top', act: () => this.align('y', 0) }, { label: 'Align to bottom', act: () => this.align('y', 2) },
      { label: 'Reset place and size', act: () => tf.reset() }, { sep: true }] as MenuItem[] : [];
    const own: MenuItem[] = [];
    if (h.type === 'clip') {
      const c = st.clip(h.id)!;
      own.push(c.pip ? { label: 'Back to full screen', act: () => st.setPip(c.id, false) } : { label: 'Make it picture in picture', act: () => st.setPip(c.id, true, { x: 0.7, y: 0.3, w: 0.4 }) },
        { label: 'Add keyframe at playhead', key: 'key', act: () => st.addKeyHere() }, { label: 'Duplicate', key: 'duplicate', act: () => st.duplicateClip(c.id) },
        { label: 'Delete', key: 'delete', danger: true, act: () => st.removeClip(c.id) });
    } else if (h.type === 'title') {
      own.push({ label: 'Add keyframe at playhead', key: 'key', act: () => st.addKeyHere() }, { label: 'Duplicate', key: 'duplicate', act: () => st.duplicateTitle(h.id) },
        { label: 'Copy', key: 'copy', act: () => st.copyPicked() }, { label: 'Delete', key: 'delete', danger: true, act: () => st.removeTitle(h.id) });
    } else if (h.type === 'lyric') {
      own.push({ label: 'Edit this line\'s own look', act: () => st.selection.set({ type: 'lyric', id: h.id }) }, { label: 'Copy', key: 'copy', act: () => st.copyPicked() });
    }
    const save: MenuItem[] = this.tp.canSave().map((k) => ({ label: 'Save ' + kindName(k).toLowerCase() + ' as template…', act: () => this.tp.saveFrom(k) }));
    this.menus.show(e, [...mv, ...own, ...(save.length ? [{ sep: true }, ...save] : []), ...g], this.label() || 'Item');
  }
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
    // templates dropped on the player go onto what is under the pointer
    this.tp.pickAt = (x, y) => { const c = this.cv().nativeElement, r = c.getBoundingClientRect(); const h = this.hitAt(((x - r.left) / r.width) * c.width, ((y - r.top) / r.height) * c.height); return h ? { type: h.type, id: h.id } : null; };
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
  async setAspect(v: Aspect) {
    const d0 = this.store.doc();
    if (d0.aspect === v) return;
    const busy = d0.clips.length + d0.titles.length + d0.lyrics.length > 0;
    if (busy && !(await this.store.warn.confirm('warnAspect', `Change the shape to ${v}?`, 'Pictures are cropped or fitted again, and text and stickers move to fit the new shape. Ctrl+Z goes back.', 'Change shape', false))) return;
    this.store.update((d) => { d.aspect = v; });
  }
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
    this.store.focusArea.set('player');
    if (e.button === 2) return;
    const sp = this.store.spotPick();
    if (sp) {
      // picking the spot of a zoom-through / match cut
      const p = this.pos(e), c = this.store.clip(sp.clipId), t = c?.transitionIn;
      if (c && t) {
        const x = +(p.px / 100).toFixed(3), y = +(p.py / 100).toFixed(3);
        const cur = { ...defaultSpot(), ...(t.spot ?? {}) };
        const patch = sp.field === 'a' ? { x, y } : sp.field === 'a2' ? { x2: x, y2: y } : { bx: x, by: y };
        this.store.setClip(c.id, { transitionIn: { ...t, spot: { ...cur, ...patch } } });
        this.store.notify('Spot set. Press ▶ Play the transition to see it.');
      }
      this.store.spotPick.set(null);
      return;
    }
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
    if (pl) {
      // where the box edges sit compared with the item's place, and the other items' edges (smart guides)
      const ed = this.edges(), [W, H] = this.engine.size();
      const off = ed ? { x: ed.x.map((v) => v - pl.x) as [number, number, number], y: ed.y.map((v) => v - pl.y) as [number, number, number] } : undefined;
      const others = { x: [] as number[], y: [] as number[] };
      for (const o of this.engine.hits) {
        if (o.id === h.id) continue;
        if (o.type === 'clip' && !o.pip) continue;
        others.x.push((o.x / W) * 100, ((o.x + o.w / 2) / W) * 100, ((o.x + o.w) / W) * 100);
        others.y.push((o.y / H) * 100, ((o.y + o.h / 2) / H) * 100, ((o.y + o.h) / H) * 100);
      }
      this.drag.set({ mode: 'move', px0: p.px, py0: p.py, x0: pl.x, y0: pl.y, off, others });
      return;
    }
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
    let x = d.x0 + (p.px - d.px0), y = d.y0 + (p.py - d.py0);
    const gs: { a: 'x' | 'y'; v: number }[] = [];
    if (d.off && !e.altKey) {
      const st = this.settings, tx: number[] = [], ty: number[] = [];
      if (st.flag('guideCenter')) { tx.push(50); ty.push(50); }
      if (st.flag('guideSmart') && d.others) { tx.push(...d.others.x); ty.push(...d.others.y); }
      if (st.flag('guideGrid')) { tx.push(100 / 3, 200 / 3); ty.push(100 / 3, 200 / 3); }
      if (st.flag('guideSafe')) { const sf = this.safe(); tx.push(sf.l, 100 - sf.r); ty.push(sf.t, 100 - sf.b); }
      const c = this.cv().nativeElement, k = 7 / Math.max(1, c.getBoundingClientRect().width) * 100; // 7 screen pixels
      const sx = this.snapAxis(x, d.off.x, tx, k), sy = this.snapAxis(y, d.off.y, ty, k * (c.width / c.height));
      x = sx.v; y = sy.v;
      if (sx.at != null) gs.push({ a: 'x', v: sx.at });
      if (sy.at != null) gs.push({ a: 'y', v: sy.at });
    }
    this.guides.set(gs);
    this.tf.set({ x, y });
  }
  up() {
    if (!this.drag()) return;
    this.drag.set(null);
    this.guides.set([]);
    this.store.endGesture();
  }
}
