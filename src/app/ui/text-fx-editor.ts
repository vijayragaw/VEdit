import { Component, input, output } from '@angular/core';
import { LyricStyle } from '../core/models';
import { TEXT_FX, TEXT_FX_PRESETS, TEXT_HOLDS, TextFx, TextFxKind, TextHold, defaultTextFx } from '../core/textfx';
import { Slider } from './ui';

/** Text effects for a lyric track, line, title or title card: way in, way out, and a look while on screen. */
@Component({
  selector: 've-text-fx',
  imports: [Slider],
  template: `
  <div class="sec">Text effects</div>
  <div class="presets">
    @for (p of presets; track p.name) { <button type="button" class="sm chipb" (click)="usePreset(p)" [title]="'Use ' + p.name">{{ p.name }}</button> }
    @if (s().fxIn || s().fxOut || s().hold) { <button type="button" class="sm ghost" (click)="patch.emit({ fxIn: null, fxOut: null, hold: null })">None</button> }
  </div>
  @for (w of ['in', 'out']; track w) {
    @let f = w === 'in' ? s().fxIn : s().fxOut;
    <div class="field"><label>{{ w === 'in' ? 'Effect in' : 'Effect out' }}</label>
      <div class="row">
        <select (change)="pick(w, $any($event.target).value)" [attr.aria-label]="w === 'in' ? 'Effect in' : 'Effect out'">
          <option value="" [selected]="!f">None (use {{ w === 'in' ? 'Enter' : 'Exit' }} above)</option>
          @for (g of groups; track g) { <optgroup [label]="g">@for (k of kindsOf(g); track k.v) { <option [value]="k.v" [selected]="f?.kind === k.v" [title]="k.d">{{ k.l }}</option> }</optgroup> }
        </select>
        @if (f) { <label class="chk"><input type="checkbox" [checked]="f.on !== false" (change)="up(w, { on: $any($event.target).checked })" /> on</label> }
      </div></div>
    @if (f) {
      <p class="desc">{{ desc(f.kind) }}</p>
      <div class="field"><ve-slider label="Time" [value]="f.dur" [min]="0.3" [max]="4" [step]="0.1" [def]="1.2" [decimals]="1" unit=" s" (changed)="up(w, { dur: $event })" /></div>
      <div class="field"><ve-slider label="Strength" [value]="f.strength" [min]="5" [max]="100" [def]="60" (changed)="up(w, { strength: $event })" /></div>
      @if (usesDir(f.kind)) { <div class="field"><ve-slider label="Direction" [value]="f.dir ?? 0" [min]="-180" [max]="180" [def]="0" unit="°" (changed)="up(w, { dir: $event })" tip="Where the wind blows: 0 right, 90 down, -90 up, 180 left" /></div> }
      @if (f.kind === 'petals') {
        <div class="field"><label>Flower</label><div class="seg">@for (fl of flowers; track fl.v) { <button type="button" [class.on]="(f.flower ?? 'rose') === fl.v" (click)="up(w, { flower: fl.v })">{{ fl.l }}</button> }</div></div>
      }
      @if (usesColor(f.kind)) {
        <div class="field"><label>Colour</label><div class="row">
          <input type="checkbox" [checked]="!!f.color" (change)="up(w, { color: $any($event.target).checked ? '#ffd54a' : null })" aria-label="Own colour" />
          @if (f.color) { <input type="color" [value]="f.color" (input)="up(w, { color: $any($event.target).value })" aria-label="Effect colour" /> } @else { <span class="mute small">the text's own colours</span> }</div></div>
      }
      @if (f.kind === 'behind') {
        <div class="field"><ve-slider label="Object edge" [value]="f.edge ?? 50" [min]="0" [max]="100" [def]="50" unit="%" (changed)="up(w, { edge: $event })" tip="Left to right: where the person, tree or wall ends" /></div>
        <div class="field"><label>Comes out</label><div class="seg"><button type="button" [class.on]="(f.side ?? 'right') === 'right'" (click)="up(w, { side: 'right' })">to the right</button><button type="button" [class.on]="f.side === 'left'" (click)="up(w, { side: 'left' })">to the left</button></div></div>
      }
      @if (f.kind === 'rise') {
        <div class="field"><label>Floor line</label><div class="row">
          <input type="checkbox" [checked]="f.floor != null" (change)="up(w, { floor: $any($event.target).checked ? 80 : null })" aria-label="Own floor line" />
          @if (f.floor != null) { <ve-slider label="" [value]="f.floor" [min]="0" [max]="100" [def]="80" unit="%" (changed)="up(w, { floor: $event })" /> } @else { <span class="mute small">just under the text</span> }</div></div>
      }
    }
  }
  <div class="field"><label>While on screen</label>
    <div class="row">
      <select (change)="hold($any($event.target).value)" aria-label="Look while on screen">
        <option value="" [selected]="!s().hold">Nothing</option>
        @for (h of holds; track h.v) { <option [value]="h.v" [selected]="s().hold?.kind === h.v" [title]="h.d">{{ h.l }}</option> }
      </select>
      @if (s().hold; as h) { <label class="chk"><input type="checkbox" [checked]="h.on !== false" (change)="upHold({ on: $any($event.target).checked })" /> on</label> }
    </div></div>
  @if (s().hold; as h) {
    <div class="field"><ve-slider label="Strength" [value]="h.strength" [min]="5" [max]="100" [def]="50" (changed)="upHold({ strength: $event })" /></div>
    @if (h.kind === 'floor') {
      <div class="field"><ve-slider label="Lean back" [value]="h.tilt ?? 40" [min]="0" [max]="100" [def]="40" (changed)="upHold({ tilt: $event })" /></div>
      <div class="field"><ve-slider label="Reflection" [value]="h.reflect ?? 35" [min]="0" [max]="100" [def]="35" (changed)="upHold({ reflect: $event })" /></div>
    }
  }
  <p class="mute small">Effects replace the Enter / Exit above while they play, and look the same in the exported video.</p>`,
  styles: [`
    :host{display:contents}
    .presets{display:flex;flex-wrap:wrap;gap:4px;margin:0 0 8px}
    .chipb{border-radius:12px;font-size:11px;padding:2px 8px}
    .row{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
    .chk{display:flex;gap:4px;align-items:center;font-size:12px}
  `],
})
export class TextFxEditor {
  s = input.required<LyricStyle>();
  patch = output<Partial<LyricStyle>>();
  groups = [...new Set(TEXT_FX.map((k) => k.group))];
  kindsOf(g: string) { return TEXT_FX.filter((k) => k.group === g); }
  holds = TEXT_HOLDS;
  presets = TEXT_FX_PRESETS;
  flowers = [{ v: 'rose' as const, l: 'Rose' }, { v: 'jasmine' as const, l: 'Jasmine' }, { v: 'sakura' as const, l: 'Cherry' }, { v: 'lotus' as const, l: 'Lotus' }];
  desc(k: TextFxKind) { return TEXT_FX.find((x) => x.v === k)?.d ?? ''; }
  usesDir(k: TextFxKind) { return ['dust', 'sand', 'ash', 'petals', 'leaves', 'sparkles', 'smoke', 'shatter'].includes(k); }
  usesColor(k: TextFxKind) { return ['dust', 'ash', 'sparkles', 'smoke', 'fire', 'drop', 'typewriter', 'sweep'].includes(k); }
  pick(w: string, v: string) {
    const key = w === 'in' ? 'fxIn' : 'fxOut';
    const cur = (w === 'in' ? this.s().fxIn : this.s().fxOut) ?? null;
    this.patch.emit({ [key]: v ? { ...defaultTextFx(v as TextFxKind), ...(cur ? { dur: cur.dur, strength: cur.strength } : {}), kind: v as TextFxKind } : null });
  }
  up(w: string, p: Partial<TextFx>) {
    const key = w === 'in' ? 'fxIn' : 'fxOut';
    const cur = w === 'in' ? this.s().fxIn : this.s().fxOut;
    if (cur) this.patch.emit({ [key]: { ...cur, ...p } });
  }
  hold(v: string) { this.patch.emit({ hold: v ? { kind: v as TextHold['kind'], strength: 50, on: true, tilt: 40, reflect: 35 } : null }); }
  upHold(p: Partial<TextHold>) { const h = this.s().hold; if (h) this.patch.emit({ hold: { ...h, ...p } }); }
  usePreset(p: (typeof TEXT_FX_PRESETS)[number]) {
    this.patch.emit({
      fxIn: p.inFx ? { ...defaultTextFx(p.inFx.kind!), ...p.inFx } : this.s().fxIn ?? null,
      fxOut: p.outFx ? { ...defaultTextFx(p.outFx.kind!), ...p.outFx } : this.s().fxOut ?? null,
    });
  }
}
