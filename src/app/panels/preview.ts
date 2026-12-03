import { AfterViewInit, Component, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { Store } from '../core/store';
import { Engine } from '../core/engine';

const clock = (t: number) => `${Math.floor(t / 60).toString().padStart(2, '0')}:${(t % 60).toFixed(2).padStart(5, '0')}`;

@Component({
  selector: 've-preview',
  template: `
  <div class="head">
    <span class="ttl">Preview</span>
    @if (store.activeShort(); as id) {
      <span class="chip act">Short: {{ shortName() }}</span>
      <button class="sm" (click)="store.activeShort.set(null)">Back to full video</button>
    } @else {
      <span class="chip">{{ store.doc().aspect === '16:9' ? 'Wide 16:9' : 'Tall 9:16' }}</span>
    }
    <span class="sp"></span>
    <button class="sm" [class.on]="move()" (click)="move.set(!move())" title="Drag the lyric text up or down on the picture">Move text</button>
    <select class="sm" [value]="store.doc().aspect" (change)="setAspect($any($event.target).value)" aria-label="Project shape" [disabled]="store.activeShort() != null">
      <option value="16:9">Wide 16:9</option><option value="9:16">Tall 9:16</option>
    </select>
  </div>
  <div class="stage"><canvas #cv [class.mv]="move()" (pointerdown)="down($event)" (pointermove)="mv($event)" (pointerup)="up()" (pointercancel)="up()"></canvas></div>
  <div class="tp">
    <button class="ghost" (click)="engine.seek(range()[0])" aria-label="Go to start" title="Go to start (Home)">⏮</button>
    <button class="ghost" (click)="engine.seek(store.time() - 5)" aria-label="Back 5 seconds" title="Back 5 s">⏪</button>
    <button class="pri play" (click)="engine.toggle()" [attr.aria-label]="store.playing() ? 'Pause' : 'Play'" title="Play / Pause (Space)">{{ store.playing() ? '⏸' : '▶' }}</button>
    <button class="ghost" (click)="engine.seek(store.time() + 5)" aria-label="Forward 5 seconds" title="Forward 5 s">⏩</button>
    <span class="clock">{{ clock(store.time()) }} <span class="mute">/ {{ clock(range()[1]) }}</span></span>
    <input type="range" class="seek" min="0" [max]="range()[1] - range()[0]" step="0.01" [value]="store.time() - range()[0]" (input)="engine.seek(range()[0] + +$any($event.target).value)" aria-label="Position" />
    <span class="mute small">🔊</span>
    <input type="range" class="vol" min="0" max="100" [value]="vol()" (input)="setVol(+$any($event.target).value)" aria-label="Preview volume" />
  </div>`,
  styles: [`
    :host{display:flex;flex-direction:column;min-width:0;min-height:0;height:100%;background:var(--bg0)}
    .head{display:flex;gap:8px;align-items:center;padding:6px 10px;border-bottom:1px solid var(--line);background:var(--bg1)}
    .ttl{font-weight:600}
    .chip.act{background:var(--acbg);color:var(--ac2)}
    .stage{flex:1;min-height:0;display:flex;align-items:center;justify-content:center;padding:12px;background:radial-gradient(circle at 50% 40%,#17132a,#0a0813)}
    canvas{max-width:100%;max-height:100%;background:#000;box-shadow:0 8px 40px rgba(0,0,0,.6);border-radius:3px;touch-action:none}
    canvas.mv{cursor:ns-resize;outline:2px dashed var(--ac)}
    .tp{display:flex;align-items:center;gap:6px;padding:8px 12px;border-top:1px solid var(--line);background:var(--bg1)}
    .play{width:44px;height:34px;font-size:16px;padding:0}
    .clock{font:600 13px ui-monospace,Consolas,monospace;min-width:150px;text-align:center}
    .seek{flex:1}.vol{width:90px}
  `],
})
export class Preview implements AfterViewInit {
  store = inject(Store);
  engine = inject(Engine);
  cv = viewChild.required<ElementRef<HTMLCanvasElement>>('cv');
  move = signal(false);
  vol = signal(100);
  clock = clock;
  private dragging = false;
  range = computed<[number, number]>(() => {
    const id = this.store.activeShort();
    const s = id ? this.store.doc().shorts.find((x) => x.id === id) : null;
    return s ? [s.start, s.end] : [0, this.store.duration()];
  });
  shortName = computed(() => this.store.doc().shorts.find((s) => s.id === this.store.activeShort())?.name ?? '');
  ngAfterViewInit() { this.engine.attach(this.cv().nativeElement); }
  setAspect(v: string) { this.store.update((d) => { d.aspect = v as '16:9' | '9:16'; }); }
  setVol(v: number) { this.vol.set(v); this.engine.master = v / 100; }
  private y(e: PointerEvent) { const r = this.cv().nativeElement.getBoundingClientRect(); return Math.round(Math.min(95, Math.max(5, ((e.clientY - r.top) / r.height) * 100))); }
  down(e: PointerEvent) { if (!this.move()) return; this.dragging = true; this.cv().nativeElement.setPointerCapture(e.pointerId); this.setY(e); }
  mv(e: PointerEvent) { if (this.dragging) this.setY(e); }
  up() { this.dragging = false; }
  private setY(e: PointerEvent) { const y = this.y(e); this.store.update((d) => { d.lyricStyle.y = y; }, 'texty'); }
}
