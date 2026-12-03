import { Component, inject } from '@angular/core';
import { Store } from '../core/store';
import { Engine } from '../core/engine';
import { Short } from '../core/models';

const fmt = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`;
const parseT = (v: string): number | null => {
  const p = v.trim().split(':').map(Number);
  if (!v.trim() || p.some(isNaN)) return null;
  return p.length === 2 ? p[0] * 60 + p[1] : p[0];
};

@Component({
  selector: 've-shorts',
  template: `
  <div class="scroll">
    <p class="mute small" style="margin-top:0">Cut vertical (9:16) Shorts from different parts of the same song. Each Short can have its own background picture or video. Lyrics and timing are shared.</p>
    <div class="row">
      <button class="pri" (click)="store.addShort()">+ Short at playhead</button>
      @if (store.activeShort()) { <button (click)="store.activeShort.set(null)">Back to full video</button> }
    </div>
    @for (s of store.doc().shorts; track s.id) {
      <div class="sh" [class.sel]="sel() === s.id" [class.act]="store.activeShort() === s.id" (pointerdown)="store.selection.set({type:'short', id: s.id})">
        <div class="row">
          <input class="nm" [value]="s.name" (input)="store.updateShort(s.id, {name: $any($event.target).value}, 'nm')" aria-label="Short name" />
          <span class="chip">{{ len(s) }} s</span>
          <button class="sm ghost danger" (click)="store.removeShort(s.id)" aria-label="Delete Short">×</button>
        </div>
        <div class="grid">
          <label>Start</label>
          <div class="row"><input class="t" [value]="f(s.start)" (change)="setT(s, 'start', $any($event.target).value)" aria-label="Start" /><button class="sm" (click)="store.updateShort(s.id, {start: now()})" title="Use playhead">Playhead</button></div>
          <label>End</label>
          <div class="row"><input class="t" [value]="f(s.end)" (change)="setT(s, 'end', $any($event.target).value)" aria-label="End" /><button class="sm" (click)="store.updateShort(s.id, {end: now()})" title="Use playhead">Playhead</button></div>
          <label>Background</label>
          <select [value]="s.bgMediaId ?? ''" (change)="store.updateShort(s.id, {bgMediaId: $any($event.target).value || null})" aria-label="Short background">
            <option value="">Same as the timeline</option>
            @for (m of bgOptions(); track m.id) { <option [value]="m.id" [selected]="s.bgMediaId === m.id">{{ m.name }}</option> }
          </select>
        </div>
        <div class="row">
          <button class="sm" (click)="store.snapShortToLines(s.id)" title="Move start and end to the nearest lyric lines">Snap to lyric lines</button>
          <button class="sm" [class.on]="store.activeShort() === s.id" (click)="preview(s)">{{ store.activeShort() === s.id ? 'Previewing' : 'Preview' }}</button>
        </div>
        @if (len(s) > 60) { <div class="warn small">Longer than 60 s. Check the current YouTube Shorts length limit before uploading.</div> }
        @if (s.bgMediaId) { <div class="mute small">The first video track is replaced by this background, repeating for the whole Short.</div> }
      </div>
    } @empty {
      <p class="mute">No Shorts yet. Move the playhead to where a Short should begin and press <b>+ Short at playhead</b>.</p>
    }
  </div>`,
  styles: [`
    :host{display:block;height:100%;min-height:0}
    .scroll{height:100%;overflow:auto;padding:12px}
    .row{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
    .sh{border:1px solid var(--line);background:var(--bg2);border-radius:9px;padding:8px;margin-top:10px;display:grid;gap:8px}
    .sh.sel{border-color:var(--ac)}.sh.act{background:var(--acbg)}
    .nm{flex:1;min-width:0;font-weight:600}
    .grid{display:grid;grid-template-columns:70px 1fr;gap:6px 8px;align-items:center}
    .grid label{color:var(--ink2);font-size:12px}
    .t{width:80px;font-variant-numeric:tabular-nums}
    .warn{color:var(--warn)}
  `],
})
export class ShortsPanel {
  store = inject(Store);
  engine = inject(Engine);
  f = fmt;
  now = () => +this.store.time().toFixed(2);
  sel = () => { const s = this.store.selection(); return s?.type === 'short' ? s.id : ''; };
  len = (s: Short) => Math.round((s.end - s.start) * 10) / 10;
  bgOptions = () => this.store.doc().media.filter((m) => m.kind !== 'audio' && !m.missing);
  setT(s: Short, k: 'start' | 'end', v: string) {
    const t = parseT(v);
    if (t == null) return;
    const patch = k === 'start' ? { start: Math.min(t, s.end - 0.5) } : { end: Math.max(t, s.start + 0.5) };
    this.store.updateShort(s.id, patch);
  }
  preview(s: Short) {
    if (this.store.activeShort() === s.id) { this.store.activeShort.set(null); return; }
    this.engine.pause();
    this.store.activeShort.set(s.id);
    this.engine.seek(s.start);
  }
}
