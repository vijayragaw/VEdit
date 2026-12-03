import { AfterViewInit, Component, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { Store } from '../core/store';
import { Engine } from '../core/engine';
import { Icon } from '../ui/icons';

const clock = (t: number) => `${Math.floor(t / 60).toString().padStart(2, '0')}:${(t % 60).toFixed(2).padStart(5, '0')}`;

type Drag = { type: 'lyric' } | { type: 'title'; id: string; dx: number; dy: number };

@Component({
  selector: 've-preview',
  imports: [Icon],
  template: `
  <div class="head">
    <span class="ttl">Player</span>
    @if (store.activeShort(); as id) {
      <span class="chip act">Short: {{ shortName() }}</span>
      <button class="sm" (click)="store.activeShort.set(null)">Back to full video</button>
    }
    <span class="sp"></span>
    <span class="mute small hint">Drag text on the picture to move it</span>
    <div class="seg" role="group" aria-label="Project shape">
      <button type="button" [class.on]="store.doc().aspect === '16:9'" [disabled]="store.activeShort() != null" (click)="setAspect('16:9')" title="Wide 16:9">16:9</button>
      <button type="button" [class.on]="store.doc().aspect === '9:16'" [disabled]="store.activeShort() != null" (click)="setAspect('9:16')" title="Tall 9:16">9:16</button>
    </div>
  </div>
  <div class="stage"><canvas #cv [class.grab]="hover()" [class.dragging]="drag() != null" (pointerdown)="down($event)" (pointermove)="mv($event)" (pointerup)="up()" (pointercancel)="up()"></canvas></div>
  <div class="tp">
    <span class="clock">{{ clock(store.time()) }} <span class="mute">/ {{ clock(range()[1]) }}</span></span>
    <span class="sp"></span>
    <button class="ib" (click)="engine.seek(range()[0])" aria-label="Go to start" title="Go to start (Home)"><ve-icon name="start" /></button>
    <button class="ib" (click)="engine.seek(store.time() - 5)" aria-label="Back 5 seconds" title="Back 5 s (Shift+←)"><ve-icon name="back" /></button>
    <button class="play" (click)="engine.toggle()" [attr.aria-label]="store.playing() ? 'Pause' : 'Play'" title="Play / Pause (Space)"><ve-icon [name]="store.playing() ? 'pause' : 'play'" [size]="18" [fill]="true" /></button>
    <button class="ib" (click)="engine.seek(store.time() + 5)" aria-label="Forward 5 seconds" title="Forward 5 s (Shift+→)"><ve-icon name="fwd" /></button>
    <span class="sp"></span>
    <ve-icon name="volume" [size]="15" />
    <input type="range" class="vol" min="0" max="100" [value]="vol()" (input)="setVol(+$any($event.target).value)" aria-label="Preview volume" />
  </div>
  <input type="range" class="seek" min="0" [max]="range()[1] - range()[0]" step="0.01" [value]="store.time() - range()[0]" (input)="engine.seek(range()[0] + +$any($event.target).value)" aria-label="Position" />`,
  styles: [`
    :host{display:flex;flex-direction:column;min-width:0;min-height:0;height:100%;background:var(--bg0)}
    .head{display:flex;gap:8px;align-items:center;padding:6px 10px;border-bottom:1px solid var(--line);background:var(--bg1);min-height:38px}
    .ttl{font-weight:600}
    .chip.act{background:var(--acbg);color:var(--ac2)}
    .hint{white-space:nowrap}
    .seg{display:flex;border:1px solid var(--line);border-radius:7px;overflow:hidden}
    .seg button{border:0;border-radius:0;background:var(--bg2);padding:3px 9px;font-size:12px}
    .seg button.on{background:var(--acbg);color:var(--ac2)}
    .stage{flex:1;min-height:0;display:flex;align-items:center;justify-content:center;padding:14px;background:#0b0b0d}
    canvas{max-width:100%;max-height:100%;background:#000;box-shadow:0 8px 40px rgba(0,0,0,.6);touch-action:none}
    canvas.grab{cursor:grab}canvas.dragging{cursor:grabbing}
    .tp{display:flex;align-items:center;gap:6px;padding:6px 12px 2px;background:var(--bg1);border-top:1px solid var(--line)}
    .ib{display:inline-grid;place-items:center;width:30px;height:28px;padding:0;background:transparent;border-color:transparent;color:var(--ink2)}
    .ib:hover{background:var(--bg3);color:var(--ink)}
    .play{display:grid;place-items:center;width:38px;height:38px;border-radius:50%;padding:0;background:var(--ink);color:#000;border:0}
    .play:hover{background:#fff}
    .clock{font:600 12px ui-monospace,Consolas,monospace;min-width:150px}
    .seek{display:block;width:auto;margin:0 12px 6px}.vol{width:90px}
    .tp + .seek{background:var(--bg1)}
  `],
})
export class Preview implements AfterViewInit {
  store = inject(Store);
  engine = inject(Engine);
  cv = viewChild.required<ElementRef<HTMLCanvasElement>>('cv');
  vol = signal(100);
  drag = signal<Drag | null>(null);
  hover = signal(false);
  clock = clock;
  range = computed<[number, number]>(() => {
    const id = this.store.activeShort();
    const s = id ? this.store.doc().shorts.find((x) => x.id === id) : null;
    return s ? [s.start, s.end] : [0, this.store.duration()];
  });
  shortName = computed(() => this.store.doc().shorts.find((s) => s.id === this.store.activeShort())?.name ?? '');
  ngAfterViewInit() { this.engine.attach(this.cv().nativeElement); }
  setAspect(v: '16:9' | '9:16') { this.store.update((d) => { d.aspect = v; }); }
  setVol(v: number) { this.vol.set(v); this.engine.master = v / 100; }

  /** Pointer position in canvas pixels and in % of the frame. */
  private pos(e: PointerEvent) {
    const c = this.cv().nativeElement, r = c.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * c.width, y = ((e.clientY - r.top) / r.height) * c.height;
    return { x, y, px: (x / c.width) * 100, py: (y / c.height) * 100 };
  }
  private hitAt(x: number, y: number) {
    const hs = this.engine.hits;
    for (let i = hs.length - 1; i >= 0; i--) { const h = hs[i]; if (x >= h.x && x <= h.x + h.w && y >= h.y && y <= h.y + h.h) return h; }
    return null;
  }
  down(e: PointerEvent) {
    const p = this.pos(e);
    const h = this.hitAt(p.x, p.y);
    if (!h) return;
    this.cv().nativeElement.setPointerCapture(e.pointerId);
    this.store.beginGesture();
    if (h.type === 'title') {
      const t = this.store.doc().titles.find((x) => x.id === h.id)!;
      this.store.selection.set({ type: 'title', id: h.id });
      this.drag.set({ type: 'title', id: h.id, dx: p.px - t.style.x, dy: p.py - t.style.y });
    } else {
      this.drag.set({ type: 'lyric' });
    }
  }
  mv(e: PointerEvent) {
    const p = this.pos(e);
    const d = this.drag();
    if (!d) { this.hover.set(!!this.hitAt(p.x, p.y)); return; }
    const cl = (v: number) => Math.round(Math.min(95, Math.max(5, v)));
    if (d.type === 'title') this.store.setTitleStyle(d.id, { x: cl(p.px - d.dx), y: cl(p.py - d.dy) });
    else this.store.update((doc) => { doc.lyricStyle.y = cl(p.py); }, 'texty');
  }
  up() { if (this.drag()) { this.drag.set(null); this.store.endGesture(); } }
}
