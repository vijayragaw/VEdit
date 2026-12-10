import { Component, computed, inject, input } from '@angular/core';
import { Store } from '../core/store';
import { Engine } from '../core/engine';
import { Clip } from '../core/models';
import { SPOT_SHAPES, Spot, defaultSpot } from '../core/spot';
import { transLen, prevOf } from '../core/timeline-util';
import { Slider } from './ui';

/** Settings of a zoom-through / shape reveal / match cut: pick the spot on the player, its shape and the move. */
@Component({
  selector: 've-spot-editor',
  imports: [Slider],
  template: `
  @let sp = spot();
  <div class="box">
    <div class="row">
      <button type="button" class="sm" [class.on]="picking() === 'a'" (click)="pick('a')" title="Shows the last frame before the cut: click the spot (an eye, a window…) on the player">🎯 Pick the spot</button>
      @if (kind() !== 'match-cut') { <button type="button" class="sm" [class.on]="picking() === 'a2'" (click)="pick('a2')" title="If the spot moves during the transition, click where it is at the end">Where it moves to</button> }
      @if (kind() === 'match-cut') { <button type="button" class="sm" [class.on]="picking() === 'b'" (click)="pick('b')" title="Shows the next clip: click the matching spot (the moon for an eye…)">🎯 Spot on next clip</button> }
    </div>
    <p class="mute small">Spot at {{ pct(sp.x) }}, {{ pct(sp.y) }}@if (sp.x2 != null) { → {{ pct(sp.x2) }}, {{ pct(sp.y2 ?? sp.y) }} <button type="button" class="link" (click)="set({ x2: null, y2: null })">stay still</button> }@if (kind() === 'match-cut') { · next clip {{ pct(sp.bx ?? 0.5) }}, {{ pct(sp.by ?? 0.5) }} }</p>
    @if (kind() !== 'match-cut') {
      <div class="field"><label>Shape</label>
        <select (change)="set({ shape: $any($event.target).value })" aria-label="Shape">@for (s of shapes; track s.v) { <option [value]="s.v" [selected]="sp.shape === s.v">{{ s.l }}</option> }</select></div>
      <div class="field"><ve-slider label="Size" [value]="Math.round(sp.r * 100)" [min]="1" [max]="40" [def]="6" unit="%" (changed)="set({ r: $event / 100 })" /></div>
      <div class="field"><ve-slider label="Soft edge" [value]="sp.feather" [min]="0" [max]="100" [def]="30" (changed)="set({ feather: $event })" /></div>
    }
    @if (kind() !== 'spot-reveal') { <div class="field"><ve-slider label="Zoom" [value]="sp.zoom" [min]="2" [max]="20" [step]="0.5" [def]="8" [decimals]="1" unit="×" (changed)="set({ zoom: $event })" /></div> }
    <div class="field"><label>Speed</label><div class="seg">
      <button type="button" [class.on]="sp.speed === 'smooth'" (click)="set({ speed: 'smooth' })">Smooth</button>
      <button type="button" [class.on]="sp.speed === 'end'" (click)="set({ speed: 'end' })">Fast at the end</button>
      <button type="button" [class.on]="sp.speed === 'spin'" (click)="set({ speed: 'spin' })">Spin</button></div></div>
    <label class="chk"><input type="checkbox" [checked]="sp.blur" (change)="set({ blur: $any($event.target).checked })" /> Blur while zooming</label>
    <label class="chk"><input type="checkbox" [checked]="sp.flash" (change)="set({ flash: $any($event.target).checked })" /> Flash at the change</label>
    <button type="button" class="sm ghost" (click)="preview()">▶ Play the transition</button>
  </div>`,
  styles: [`
    .box{border:1px solid var(--line);border-radius:8px;padding:8px;margin:6px 0 10px;background:var(--bg2)}
    .row{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px}
    .on{background:var(--acbg);color:var(--ac2);border-color:var(--ac)}
    .chk{display:flex;gap:6px;align-items:center;font-size:12px;margin:4px 0}
    .link{background:none;border:0;color:var(--ac2);padding:0;font-size:11px;text-decoration:underline}
  `],
})
export class SpotEditor {
  clip = input.required<Clip>();
  store = inject(Store);
  private engine = inject(Engine);
  shapes = SPOT_SHAPES;
  Math = Math;
  kind = computed(() => this.clip().transitionIn?.kind ?? '');
  spot = computed<Spot>(() => ({ ...defaultSpot(), ...(this.clip().transitionIn?.spot ?? {}) }));
  picking = computed(() => { const p = this.store.spotPick(); return p && p.clipId === this.clip().id ? p.field : null; });
  pct(v: number) { return Math.round(v * 100) + '%'; }
  set(p: Partial<Spot>) {
    const c = this.clip(), t = c.transitionIn; if (!t) return;
    this.store.setClip(c.id, { transitionIn: { ...t, spot: { ...this.spot(), ...p } } }, 'spot' + c.id);
  }
  pick(field: 'a' | 'a2' | 'b') {
    const c = this.clip();
    if (this.picking() === field) { this.store.spotPick.set(null); return; }
    const d = this.store.doc(), a = prevOf(c, d.clips);
    const len = a ? transLen(c, a) : c.transitionIn?.duration ?? 1;
    this.engine.pause();
    // the outgoing clip just before the cut, or the next clip just after the transition
    this.engine.seek(field === 'b' ? c.start + len + 0.04 : Math.max(0, c.start - 0.04));
    this.store.spotPick.set({ clipId: c.id, field });
    this.store.notify(field === 'b' ? 'Click the matching spot on the next clip.' : field === 'a2' ? 'Click where the spot is at the end of the transition.' : 'Click the spot on the player (an eye, a window, a flower…).');
  }
  preview() {
    const c = this.clip(), a = prevOf(c, this.store.doc().clips);
    this.store.spotPick.set(null);
    this.engine.seek(Math.max(0, c.start - 0.6)); this.engine.play();
    void a;
  }
}
