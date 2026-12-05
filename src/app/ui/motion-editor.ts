/**
 * Motion tab: ready-made In / Out / Loop animations and keyframes (size, position, turn, opacity) for a
 * picture, video clip or text.
 */
import { Component, computed, inject, input } from '@angular/core';
import { Store } from '../core/store';
import { Engine } from '../core/engine';
import { Dialogs } from './dialog';
import { ANIM_IN, ANIM_LOOP, ANIM_OUT, Key, Movable, PicAnim, keysAt } from '../core/motion';
import { Project, trackOf } from '../core/models';
import { effEnd, timed } from '../core/lyrics';
import { Slider } from './ui';
import { Icon } from './icons';

type Item = { kind: 'clip' | 'title' | 'track' | 'line'; id: string };

@Component({
  selector: 've-motion-editor',
  imports: [Slider, Icon],
  template: `
  <label class="inl" title="Off: keyframes and animations are kept but not used (player and export)"><input type="checkbox" [checked]="!m()?.motionOff" (change)="setOn($any($event.target).checked)" /> Motion on</label>
  @if (inOut()) {
    <div class="sec">Picture animation</div>
    <div class="field"><label>In</label>
      <select (change)="setAnim('animIn', $any($event.target).value)" aria-label="In animation">
        <option value="" [selected]="!m()?.animIn">None</option>
        @for (a of ins; track a.id) { <option [value]="a.id" [selected]="m()?.animIn?.kind === a.id" [title]="a.desc">{{ a.name }}</option> }</select></div>
    @if (m()?.animIn; as a) { <div class="field"><ve-slider label="In length" [value]="a.dur" [min]="0.1" [max]="Math.max(0.2, len() / 2)" [step]="0.1" [decimals]="1" unit=" s" (changed)="setDur('animIn', $event)" /></div> }
    <div class="field"><label>Out</label>
      <select (change)="setAnim('animOut', $any($event.target).value)" aria-label="Out animation">
        <option value="" [selected]="!m()?.animOut">None</option>
        @for (a of outs; track a.id) { <option [value]="a.id" [selected]="m()?.animOut?.kind === a.id" [title]="a.desc">{{ a.name }}</option> }</select></div>
    @if (m()?.animOut; as a) { <div class="field"><ve-slider label="Out length" [value]="a.dur" [min]="0.1" [max]="Math.max(0.2, len() / 2)" [step]="0.1" [decimals]="1" unit=" s" (changed)="setDur('animOut', $event)" /></div> }
  }
  <div class="field"><label>Loop</label>
    <select (change)="setAnim('animLoop', $any($event.target).value)" aria-label="Loop animation">
      <option value="" [selected]="!m()?.animLoop">None</option>
      @for (a of loops; track a.id) { <option [value]="a.id" [selected]="m()?.animLoop?.kind === a.id" [title]="a.desc">{{ a.name }}</option> }</select></div>
  @if (desc(); as d) { <p class="mute small">{{ d }}</p> }

  <div class="sec">Keyframes <span class="mute small">({{ keys().length }})</span></div>
  <p class="mute small" style="margin-top:0">Move the playhead, set the values below: a ◆ keyframe is made there. Do it again at another time and it moves smoothly between them.</p>
  <div class="row">
    <button type="button" class="sm" (click)="go(-1)" [disabled]="!prevKey()" title="Previous keyframe"><ve-icon name="back" [size]="13" /></button>
    <button type="button" class="sm" [class.on]="onKey() >= 0" (click)="addKey()" title="Add a keyframe at the playhead with the values shown (K)">◆ {{ onKey() >= 0 ? 'On keyframe' : 'Add keyframe' }} <kbd>K</kbd></button>
    <button type="button" class="sm" (click)="go(1)" [disabled]="!nextKey()" title="Next keyframe"><ve-icon name="fwd" [size]="13" /></button>
    <span class="sp"></span>
    <button type="button" class="sm" [disabled]="onKey() < 0" (click)="delKey()" title="Remove the keyframe at the playhead">Remove</button>
    <button type="button" class="sm" [disabled]="!keys().length" (click)="clear()" title="Remove all keyframes">Clear</button>
  </div>
  @if (!inside()) { <p class="note small">{{ item().kind === 'track' ? 'Move the playhead onto a line of this track to set keyframes.' : 'Move the playhead inside this item to set keyframes.' }}</p> }
  <div class="field"><ve-slider label="Size" [value]="cur().s * 100" [min]="5" [max]="400" [step]="1" [def]="100" unit="%" (changed)="set({s: $event / 100})" /></div>
  <div class="field"><ve-slider label="Left / right" [value]="cur().x" [min]="-100" [max]="100" [step]="0.5" [def]="0" [decimals]="1" unit="%" (changed)="set({x: $event})" /></div>
  <div class="field"><ve-slider label="Up / down" [value]="cur().y" [min]="-100" [max]="100" [step]="0.5" [def]="0" [decimals]="1" unit="%" (changed)="set({y: $event})" /></div>
  <div class="field"><ve-slider label="Turn" [value]="cur().r" [min]="-360" [max]="360" [step]="1" [def]="0" unit="°" (changed)="set({r: $event})" /></div>
  <div class="field"><ve-slider label="Opacity" [value]="cur().a * 100" [min]="0" [max]="100" [step]="1" [def]="100" unit="%" (changed)="set({a: $event / 100})" /></div>
  `,
  styles: [`
    :host{display:block}
    .sec{font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.06em;color:var(--mute);margin:14px 0 8px}
    .field{display:grid;grid-template-columns:90px 1fr;gap:8px;align-items:center;margin-bottom:8px}
    .field:has(ve-slider){display:block}
    .row{display:flex;gap:4px;align-items:center;flex-wrap:wrap;margin-bottom:8px}
    .sp{flex:1}
    .on{background:var(--acbg);color:var(--ac2);border-color:var(--ac)}
    .note{background:var(--bg2);border:1px dashed var(--line2);border-radius:7px;padding:6px 8px;color:var(--ink2)}
  `],
})
export class MotionEditor {
  store = inject(Store);
  engine = inject(Engine);
  dialogs = inject(Dialogs);
  Math = Math;
  item = input.required<Item>();
  /** In / Out animations (pictures and clips; texts have their own enter and exit) */
  inOut = input(true);
  ins = ANIM_IN; outs = ANIM_OUT; loops = ANIM_LOOP;

  m = computed(() => this.find(this.store.doc(), this.item()));
  /** for a lyric track: the line of that track on screen at the playhead (keyframes count from its start) */
  private line = computed(() => {
    const it = this.item(); if (it.kind !== 'track' && it.kind !== 'line') return null;
    const d = this.store.doc(), t = this.store.time();
    if (it.kind === 'line') return timed(d.lyrics).find((l) => l.id === it.id) ?? null;
    const ls = timed(d.lyrics).filter((l) => trackOf(d, l).id === it.id && l.text.trim());
    const total = this.store.duration();
    return ls.filter((l) => l.start! <= t + 1e-3 && t < effEnd(d.lyrics, l, total)).pop() ?? null;
  });
  start = computed(() => {
    const m = this.m(), l = this.line();
    if (this.item().kind === 'track' || this.item().kind === 'line') return l?.start ?? 0;
    return !m ? 0 : (m as unknown as { start: number }).start;
  });
  len = computed(() => {
    const m = this.m(), l = this.line();
    if (this.item().kind === 'track' || this.item().kind === 'line') return l ? effEnd(this.store.doc().lyrics, l, this.store.duration()) - l.start! : 1;
    return !m ? 1 : 'mediaId' in m ? (m as unknown as { length: number }).length : (m as unknown as { end: number; start: number }).end - (m as unknown as { start: number }).start;
  });
  private find(d: Project, it: Item): Movable | undefined {
    if (it.kind === 'line') return d.lyrics.find((l) => l.id === it.id)?.motion ?? undefined;
    return it.kind === 'clip' ? d.clips.find((c) => c.id === it.id) : it.kind === 'title' ? d.titles.find((t) => t.id === it.id) : d.lyricTracks.find((t) => t.id === it.id);
  }
  keys = computed(() => [...(this.m()?.keys ?? [])].sort((a, b) => a.t - b.t));
  tau = computed(() => this.store.time() - this.start());
  inside = computed(() => (this.item().kind !== 'track' || !!this.line()) && this.tau() >= -1e-3 && this.tau() <= this.len() + 1e-3);
  cur = computed(() => keysAt(this.keys(), this.tau()));
  onKey = computed(() => this.keys().findIndex((k) => Math.abs(k.t - this.tau()) < 0.04));
  prevKey = computed(() => [...this.keys()].reverse().find((k) => k.t < this.tau() - 0.04));
  nextKey = computed(() => this.keys().find((k) => k.t > this.tau() + 0.04));
  desc = computed(() => {
    const m = this.m();
    return [ANIM_IN.find((a) => a.id === m?.animIn?.kind)?.desc, ANIM_LOOP.find((a) => a.id === m?.animLoop?.kind)?.desc, ANIM_OUT.find((a) => a.id === m?.animOut?.kind)?.desc].filter(Boolean).join(' ');
  });

  private edit(fn: (m: Movable) => void, merge?: string) {
    const it = this.item();
    this.store.update((d) => {
      const m = this.find(d, it);
      if (m) fn(m);
    }, merge);
  }
  setAnim(which: 'animIn' | 'animOut' | 'animLoop', kind: string) {
    const dflt = which === 'animLoop' ? 0 : Math.min(0.8, this.len() / 3);
    this.edit((m) => { m[which] = kind ? { kind, dur: m[which]?.dur || dflt } : null; });
  }
  setOn(on: boolean) { this.edit((m) => { m.motionOff = !on; }); }
  setDur(which: 'animIn' | 'animOut', v: number) { this.edit((m) => { const a = m[which]; if (a) a.dur = v; }, 'ad' + which); }

  /** set values at the playhead: updates the keyframe there or makes one */
  set(p: Partial<Omit<Key, 't'>>) {
    if (!this.inside()) { this.store.notify('Move the playhead inside this item first.'); return; }
    const tau = Math.max(0, Math.min(this.len(), this.tau()));
    this.edit((m) => {
      const ks = [...(m.keys ?? [])];
      const i = ks.findIndex((k) => Math.abs(k.t - tau) < 0.04);
      if (i >= 0) ks[i] = { ...ks[i], ...p };
      else ks.push({ t: +tau.toFixed(3), ...keysAt(ks, tau), ...p });
      m.keys = ks.sort((a, b) => a.t - b.t);
    }, 'key' + Math.round(tau * 25));
  }
  addKey() { if (this.onKey() < 0) this.set({}); }
  delKey() { const i = this.onKey(); if (i >= 0) { const t = this.keys()[i].t; this.edit((m) => { m.keys = (m.keys ?? []).filter((k) => Math.abs(k.t - t) > 1e-6); }); } }
  async clear() {
    const n = this.keys().length;
    if (n > 1 && !(await this.dialogs.confirm('Remove all keyframes?', `All ${n} keyframes of this item are removed; it stops moving (its In / Out / Loop animations stay).`, 'Remove all'))) return;
    this.edit((m) => { m.keys = []; });
  }
  go(dir: number) { const k = dir < 0 ? this.prevKey() : this.nextKey(); if (k) this.engine.seek(this.start() + k.t); }
}
