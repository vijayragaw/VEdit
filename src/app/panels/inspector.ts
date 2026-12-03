import { Component, computed, inject } from '@angular/core';
import { Store } from '../core/store';
import { Engine } from '../core/engine';
import { Api } from '../core/tauri';
import { Slider } from '../ui/ui';
import { Effect, TransKind, Transition, defaultEffect } from '../core/models';

const TRANS: { v: TransKind | ''; l: string }[] = [
  { v: '', l: 'None' }, { v: 'fade', l: 'Fade from black' }, { v: 'dissolve', l: 'Dissolve (cross-fade)' },
  { v: 'slide-left', l: 'Slide left' }, { v: 'slide-right', l: 'Slide right' }, { v: 'slide-up', l: 'Slide up' }, { v: 'slide-down', l: 'Slide down' },
];

/* ------------------------------------------------------------------ Clip */
@Component({
  selector: 've-clip-inspector',
  imports: [Slider],
  template: `
  @if (c(); as c) {
    <div class="sec">{{ media()?.name }}</div>
    <div class="field"><label>Start (s)</label><input type="number" step="0.1" min="0" [value]="r(c.start)" (change)="store.moveClip(c.id, +$any($event.target).value)" /></div>
    <div class="field"><label>Length (s)</label>
      <input type="number" step="0.1" min="0.1" [value]="r(c.length)" (change)="setLen(+$any($event.target).value)" /></div>
    @if (media()?.kind !== 'image') {
      <div class="field"><label>Source in (s)</label><span class="mute">{{ r(c.inPoint) }} → {{ r(c.inPoint + c.region) }} of {{ r(media()?.duration ?? 0) }}</span></div>
      <div class="row">
        <button [class.on]="c.loop" (click)="store.setLoop(c.id, !c.loop)">⟳ Loop clip</button>
        @if (c.loop) { <button (click)="loopToEnd()" title="Repeat until the end of the song (or the project)">Loop to end</button> }
      </div>
      <p class="mute small">{{ c.loop ? 'Drag the right edge of the clip to repeat it for longer.' : 'Turn on Loop to make a short clip repeat.' }}</p>
    }
    <div class="field"><label>Fit</label>
      <select [value]="c.fit" (change)="store.setClip(c.id, {fit: $any($event.target).value})">
        <option value="cover">Fill the frame</option><option value="contain">Fit inside (bars)</option></select></div>

    <div class="sec">Transitions</div>
    <div class="field"><label>In</label>
      <select [value]="c.transitionIn?.kind ?? ''" (change)="setTrans('transitionIn', $any($event.target).value)" aria-label="Transition in">
        @for (t of trans; track t.v) { <option [value]="t.v" [selected]="(c.transitionIn?.kind ?? '') === t.v">{{ t.l }}</option> }</select></div>
    @if (c.transitionIn) { <div class="field"><ve-slider label="In length" [value]="c.transitionIn.duration" [min]="0.1" [max]="3" [step]="0.1" [decimals]="1" unit=" s" (changed)="setTransLen('transitionIn', $event)" /></div> }
    <div class="field"><label>Out</label>
      <select [value]="c.transitionOut?.kind ?? ''" (change)="setTrans('transitionOut', $any($event.target).value)" aria-label="Transition out">
        <option value="" [selected]="!c.transitionOut">None</option>
        <option value="fade" [selected]="c.transitionOut?.kind === 'fade'">Fade to black</option>
        <option value="dissolve" [selected]="c.transitionOut?.kind === 'dissolve'">Dissolve out</option></select></div>
    @if (c.transitionOut) { <div class="field"><ve-slider label="Out length" [value]="c.transitionOut.duration" [min]="0.1" [max]="3" [step]="0.1" [decimals]="1" unit=" s" (changed)="setTransLen('transitionOut', $event)" /></div> }
    <p class="mute small">Dissolve and slide work best when this clip starts exactly where the previous clip on the same track ends.</p>

    @if (media()?.kind !== 'audio') {
      <div class="sec">Effects</div>
      <div class="field">
        <ve-slider label="Brightness" [value]="c.effect.brightness" [min]="-0.6" [max]="0.6" [step]="0.01" [def]="0" [decimals]="2" (changed)="fx('brightness', $event)" />
        <ve-slider label="Contrast" [value]="c.effect.contrast" [min]="0.4" [max]="2" [step]="0.01" [def]="1" [decimals]="2" (changed)="fx('contrast', $event)" />
        <ve-slider label="Saturation" [value]="c.effect.saturation" [min]="0" [max]="2.5" [step]="0.01" [def]="1" [decimals]="2" (changed)="fx('saturation', $event)" />
        <ve-slider label="Blur" [value]="c.effect.blur" [min]="0" [max]="20" [step]="0.5" [def]="0" [decimals]="1" (changed)="fx('blur', $event)" />
      </div>
      <div class="row">
        <button [class.on]="c.effect.grayscale" (click)="fx('grayscale', !c.effect.grayscale)">Black &amp; white</button>
        <button [class.on]="c.effect.sepia" (click)="fx('sepia', !c.effect.sepia)">Sepia</button>
        <button [class.on]="c.effect.vignette" (click)="fx('vignette', !c.effect.vignette)">Vignette</button>
      </div>
      <div class="row" style="margin-top:8px"><button class="sm" (click)="resetFx()">Reset effects</button></div>
    }
    <div class="sec">Actions</div>
    <div class="row">
      <button (click)="store.splitAtPlayhead()">✂ Split at playhead</button>
      <button (click)="store.duplicateClip(c.id)">Duplicate</button>
      <button class="danger" (click)="store.removeClip(c.id)">Delete</button>
    </div>
  } @else {
    <div class="empty"><p><b>No clip selected</b></p><p class="mute">Click a clip on the timeline to trim it, loop it, add transitions and effects.</p></div>
  }`,
  styles: [`.row{display:flex;gap:6px;flex-wrap:wrap}.empty{padding:24px 6px;text-align:center}`],
})
export class ClipInspector {
  store = inject(Store);
  trans = TRANS;
  c = computed(() => this.store.selectedClip());
  media = computed(() => { const c = this.c(); return c ? this.store.media(c.mediaId) : undefined; });
  r = (n: number) => Math.round(n * 100) / 100;
  setLen(v: number) { const c = this.c(); if (c) this.store.trimRight(c.id, c.start + v); }
  fx<K extends keyof Effect>(k: K, v: Effect[K]) { const c = this.c(); if (c) this.store.update((d) => { const x = d.clips.find((y) => y.id === c.id); if (x) x.effect[k] = v; }, 'fx' + k + c.id); }
  resetFx() { const c = this.c(); if (c) this.store.setClip(c.id, { effect: defaultEffect() }); }
  setTrans(which: 'transitionIn' | 'transitionOut', kind: string) {
    const c = this.c(); if (!c) return;
    const t: Transition | null = kind ? { kind: kind as TransKind, duration: c[which]?.duration ?? 1 } : null;
    this.store.setClip(c.id, { [which]: t });
  }
  setTransLen(which: 'transitionIn' | 'transitionOut', v: number) {
    const c = this.c(); const t = c?.[which]; if (!c || !t) return;
    this.store.setClip(c.id, { [which]: { ...t, duration: v } }, 'tl' + which);
  }
  loopToEnd() {
    const c = this.c(); if (!c) return;
    const d = this.store.doc();
    const audioEnd = d.clips.filter((x) => this.store.media(x.mediaId)?.kind === 'audio').reduce((m, x) => Math.max(m, x.start + x.length), 0);
    this.store.fillLoopTo(c.id, audioEnd > c.start ? audioEnd : this.store.duration());
  }
}

/* ----------------------------------------------------------------- Audio */
@Component({
  selector: 've-audio-inspector',
  imports: [Slider],
  template: `
  <div class="sec">Selected clip</div>
  @if (c(); as c) {
    @if (canSound()) {
      <div class="field"><label>Name</label><span class="nm">{{ media()?.name }}</span></div>
      <div class="field"><label>Sound</label>
        <label class="inl"><input type="checkbox" [checked]="c.audioOn" (change)="store.setClip(c.id, {audioOn: $any($event.target).checked})" /> {{ c.audioOn ? 'On' : 'Muted' }}</label></div>
      <div class="field">
        <ve-slider label="Volume" [value]="c.volume" [min]="0" [max]="2" [step]="0.01" [def]="1" [scale]="100" unit="%" (changed)="store.setClip(c.id, {volume: $event}, 'vol')" />
        <ve-slider label="Fade in" [value]="c.fadeIn" [min]="0" [max]="10" [step]="0.1" [def]="0" [decimals]="1" unit=" s" (changed)="store.setClip(c.id, {fadeIn: $event}, 'fi')" />
        <ve-slider label="Fade out" [value]="c.fadeOut" [min]="0" [max]="10" [step]="0.1" [def]="0" [decimals]="1" unit=" s" (changed)="store.setClip(c.id, {fadeOut: $event}, 'fo')" />
      </div>
      <p class="mute small">The preview plays volume up to 100%. Export applies the full value (up to 200%).</p>
    } @else {
      <p class="mute">{{ media()?.kind === 'image' ? 'Images have no sound.' : 'This video has no audio track.' }}</p>
    }
  } @else { <p class="mute">Select an audio clip or a video clip on the timeline.</p> }

  <div class="sec">Original video sound</div>
  <p class="mute small" style="margin-top:0">Imported videos start muted so your song is the only sound. Turn a video's sound on above, or use these shortcuts.</p>
  <div class="row"><button (click)="store.setMuteAllVideoAudio(true)">Mute all video sound</button></div>

  <div class="sec">Tracks</div>
  @for (t of store.doc().tracks; track t.id) {
    <div class="trk">
      <span class="nm">{{ t.name }}</span><span class="chip">{{ t.kind }}</span>
      <button class="sm" [class.on]="t.muted" (click)="store.setTrack(t.id, {muted: !t.muted})">{{ t.muted ? 'Muted' : 'Sound on' }}</button>
    </div>
  }
  <div class="row" style="margin-top:8px"><button (click)="store.addTrack('audio')">+ Audio track</button></div>
  <p class="mute small">Use several audio tracks for a song, voice-over and effects. The waveform shows on each audio clip in the timeline.</p>`,
  styles: [`.row{display:flex;gap:6px;flex-wrap:wrap}.trk{display:flex;gap:8px;align-items:center;padding:4px 0}.nm{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.inl{display:flex;gap:6px;align-items:center}`],
})
export class AudioInspector {
  store = inject(Store);
  c = computed(() => this.store.selectedClip());
  media = computed(() => { const c = this.c(); return c ? this.store.media(c.mediaId) : undefined; });
  canSound = computed(() => { const m = this.media(); return !!m && m.hasAudio && m.kind !== 'image'; });
}
void Engine; void Api;
