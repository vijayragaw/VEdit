import { Component, Directive, ElementRef, effect, inject, input, output } from '@angular/core';

/** Label + slider + value read-out. Double-click the slider to reset it. */
@Component({
  selector: 've-slider',
  host: { style: 'display:contents' },
  template: `
    <label [title]="'Double-click the slider to reset'">{{ label() }}</label>
    <div class="sl">
      <input type="range" [min]="min()" [max]="max()" [step]="step()" [value]="value()" [attr.aria-label]="label()"
             (input)="changed.emit(+$any($event.target).value)" (dblclick)="def() != null && changed.emit(def()!)" />
      <span class="val">{{ shown() }}</span>
    </div>`,
  styles: [`.sl{display:grid;grid-template-columns:1fr 46px;gap:6px;align-items:center}.val{color:var(--mute);font-size:11px;text-align:right;font-variant-numeric:tabular-nums}`],
})
export class Slider {
  label = input('');
  value = input(0);
  min = input(0);
  max = input(100);
  step = input(1);
  def = input<number | null>(null);
  unit = input('');
  decimals = input(0);
  scale = input(1);
  changed = output<number>();
  shown() { return (this.value() * this.scale()).toFixed(this.decimals()) + this.unit(); }
}

/** Draws an audio waveform (peaks at 100/s) into a clip. */
@Directive({ selector: 'canvas[wave]' })
export class Wave {
  private el = inject<ElementRef<HTMLCanvasElement>>(ElementRef);
  peaks = input<Uint8Array | undefined>(undefined, { alias: 'wave' });
  inPoint = input(0);
  region = input(1);
  lead = input(0);
  length = input(1);
  pps = input(40);
  version = input(0);
  color = input('rgba(255,255,255,.75)');
  constructor() {
    effect(() => {
      const p = this.peaks(), inP = this.inPoint(), reg = Math.max(0.05, this.region()), lead = this.lead(), len = this.length(), pps = this.pps();
      this.version();
      const c = this.el.nativeElement;
      const w = Math.max(1, Math.min(6000, Math.ceil(len * pps)));
      c.width = w;
      const h = c.height = 40;
      const g = c.getContext('2d')!;
      g.clearRect(0, 0, w, h);
      if (!p) return;
      g.fillStyle = this.color();
      const perPx = len / w;
      for (let x = 0; x < w; x++) {
        const t = inP + (((x * perPx) + lead) % reg);
        const v = p[Math.min(p.length - 1, Math.floor(t * 100))] / 255;
        const bh = Math.max(1, v * (h - 2));
        g.fillRect(x, (h - bh) / 2, 1, bh);
      }
    });
  }
}
