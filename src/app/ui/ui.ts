import { Component, Directive, ElementRef, effect, inject, input, output } from '@angular/core';

/** Short explanations shown on hover, by slider label. */
const HELP: Record<string, string> = {
  'Size': 'How big the text (or logo) is',
  'Line spacing': 'Space between lines of the same row',
  'Word spacing': 'Space between words',
  'Letter spacing': 'Space between letters',
  'Up / down': 'Height on the screen: small = near the top, large = near the bottom',
  'Left / right': 'Position across the screen: 50% is the centre',
  'English size': 'Size of the English line compared with the Tamil line',
  'Outline': 'Thickness of the line drawn around each letter',
  'Shadow': 'Soft shadow behind the text so it reads on bright pictures',
  'Enter time': 'How long the enter animation takes',
  'Exit time': 'How long the exit animation takes',
  'Glow': 'Glow around the word that is being sung',
  'Zoom': 'Enlarges the picture inside the frame',
  'Darkness': 'Darkens the picture so white lyrics stand out',
  'Speed': 'Playback speed. Sound keeps its pitch.',
  'Brightness': 'Lighter or darker picture',
  'Contrast': 'Difference between light and dark parts',
  'Saturation': 'Strength of the colours. 0 = black and white',
  'Hue': 'Shifts all colours around the colour wheel',
  'Blur': 'Softens the picture',
  'Volume': 'Loudness of this clip. 100% = as recorded',
  'Fade in': 'Sound rises from silence at the start of the clip',
  'Fade out': 'Sound goes down to silence at the end of the clip',
  'Length': 'How long it stays on screen',
  'Opacity': 'How see-through it is. 100% = solid',
  'Box size': 'Width of the picture-in-picture box',
  'Fade in/out': 'Whole video fades in from black at the start and out at the end, picture and sound',
  'Appears after': 'Seconds after the text starts that this line appears',
  'Subtitle after': 'Seconds after the title that the subtitle appears',
  'Darken picture': 'Darkens the video behind the card so its text stands out',
};

/** Label + slider + typed value. Double-click the slider to reset it. */
@Component({
  selector: 've-slider',
  host: { style: 'display:contents' },
  template: `
    <label [title]="tip()">{{ label() }}</label>
    <div class="sl">
      <input type="range" [min]="min()" [max]="max()" [step]="step()" [value]="value()" [attr.aria-label]="label()" [title]="tip()"
             (input)="changed.emit(+$any($event.target).value)" (dblclick)="def() != null && changed.emit(def()!)" />
      <span class="vb"><input class="val" type="text" inputmode="decimal" [value]="num()" (change)="typed($any($event.target).value)" (keydown.enter)="$any($event.target).blur()" [attr.aria-label]="label() + ' value'" title="Type a value" /><span class="u">{{ unit().trim() }}</span></span>
    </div>`,
  styles: [`.sl{display:grid;grid-template-columns:1fr 62px;gap:6px;align-items:center}
    .vb{display:flex;align-items:center;gap:2px;background:var(--bg0);border:1px solid var(--line);border-radius:6px;padding:0 4px}
    .vb:focus-within{border-color:var(--ac)}
    .val{width:100%;min-width:0;border:0;background:transparent;padding:2px 0;font-size:11px;text-align:right;font-variant-numeric:tabular-nums;color:var(--ink2)}
    .val:focus{outline:none}
    .u{font-size:10px;color:var(--mute)}`],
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
  help = input('');
  shown() { return (this.value() * this.scale()).toFixed(this.decimals()) + this.unit(); }
  num() { return (this.value() * this.scale()).toFixed(this.decimals()); }
  tip() { return (this.help() || HELP[this.label()] || this.label()) + (this.def() != null ? '. Double-click the slider to reset.' : ''); }
  typed(v: string) {
    const n = parseFloat(v.replace(',', '.'));
    if (!isFinite(n)) return;
    const raw = n / this.scale();
    this.changed.emit(Math.min(this.max(), Math.max(this.min(), raw)));
  }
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
  speed = input(1);
  pps = input(40);
  version = input(0);
  color = input('rgba(255,255,255,.75)');
  constructor() {
    effect(() => {
      const p = this.peaks(), inP = this.inPoint(), reg = Math.max(0.05, this.region()), lead = this.lead(), len = this.length(), pps = this.pps(), sp = this.speed() || 1;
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
        const t = inP + (((x * perPx * sp) + lead) % reg);
        const v = p[Math.min(p.length - 1, Math.floor(t * 100))] / 255;
        const bh = Math.max(1, v * (h - 2));
        g.fillRect(x, (h - bh) / 2, 1, bh);
      }
    });
  }
}
