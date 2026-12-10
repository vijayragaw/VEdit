import { Component, computed, inject } from '@angular/core';
import { Store } from '../core/store';
import { Exporter } from '../core/exporter';
import { Engine } from '../core/engine';
import { Settings } from '../core/settings';
import { Slider } from '../ui/ui';

/** Audio page: every sound in the project with its volume, fades and mute, plus the loudness switch. */
@Component({
  selector: 've-mixer',
  imports: [Slider],
  template: `
  <div class="scroll">
    <label class="chk" title="Makes the exported video as loud as YouTube plays it (−14 LUFS)"><input type="checkbox" [checked]="ex.settings().loudness" (change)="ex.set({ loudness: $any($event.target).checked })" /> YouTube loudness (−14 LUFS) on export</label>
    <label class="chk"><input type="checkbox" [checked]="settings.voiceShow()" (change)="settings.setVoiceShow($any($event.target).checked)" /> Show where the singing is</label>
    <label class="chk"><input type="checkbox" [checked]="settings.beatShow()" (change)="settings.setBeatShow($any($event.target).checked)" /> Show beat marks</label>
    @for (g of groups(); track g.track.id) {
      <div class="trk">
        <div class="th"><b>{{ g.track.name }}</b><span class="sp"></span>
          <button type="button" class="sm" [class.on]="g.track.muted" (click)="store.setTrack(g.track.id, { muted: !g.track.muted })" [title]="g.track.muted ? 'Sound on' : 'Mute this track'">{{ g.track.muted ? '🔇 Muted' : '🔊' }}</button></div>
        @for (c of g.clips; track c.id) {
          <div class="clip" [class.sel]="store.selection()?.id === c.id" (click)="pick(c.id, c.start)">
            <div class="cn"><span class="nm">{{ name(c.mediaId) }}</span><span class="mute small">{{ clock(c.start) }}–{{ clock(c.start + c.length) }}</span>
              @if (c.audioOn === false) { <span class="off small">sound off</span> }</div>
            <div class="grid">
              <ve-slider label="Volume" [value]="Math.round(c.volume * 100)" [min]="0" [max]="200" [def]="100" unit="%" (changed)="store.setClip(c.id, { volume: $event / 100 }, 'mv' + c.id)" />
              <ve-slider label="Fade in" [value]="c.fadeIn" [min]="0" [max]="10" [step]="0.1" [def]="0" [decimals]="1" unit=" s" (changed)="store.setClip(c.id, { fadeIn: $event }, 'mfi' + c.id)" />
              <ve-slider label="Fade out" [value]="c.fadeOut" [min]="0" [max]="10" [step]="0.1" [def]="0" [decimals]="1" unit=" s" (changed)="store.setClip(c.id, { fadeOut: $event }, 'mfo' + c.id)" />
            </div>
            <button type="button" class="sm ghost" (click)="$event.stopPropagation(); store.normalize(c.id)" title="Volume so the loudest moment is just below full">Make loud enough</button>
          </div>
        } @empty { <p class="mute small">No sound on this track.</p> }
      </div>
    }
    @if (videoSound().length) {
      <div class="trk"><div class="th"><b>Sound of video clips</b></div>
        @for (c of videoSound(); track c.id) {
          <div class="clip" (click)="pick(c.id, c.start)">
            <div class="cn"><span class="nm">{{ name(c.mediaId) }}</span><span class="sp"></span>
              <label class="chk sm"><input type="checkbox" [checked]="c.audioOn" (click)="$event.stopPropagation()" (change)="store.setClip(c.id, { audioOn: $any($event.target).checked })" /> on</label></div>
            @if (c.audioOn) { <div class="grid"><ve-slider label="Volume" [value]="Math.round(c.volume * 100)" [min]="0" [max]="200" [def]="100" unit="%" (changed)="store.setClip(c.id, { volume: $event / 100 }, 'mv' + c.id)" /></div> }
          </div>
        }
      </div>
    }
  </div>`,
  styles: [`
    :host{display:block;height:100%}.scroll{height:100%;overflow:auto;padding:12px}
    .chk{display:flex;gap:6px;align-items:center;font-size:12px;margin-bottom:6px}
    .trk{border:1px solid var(--line);border-radius:9px;padding:8px;margin:10px 0;background:var(--bg2)}
    .th{display:flex;align-items:center;gap:6px;margin-bottom:6px}.sp{flex:1}
    .clip{border-top:1px solid var(--line);padding:8px 2px;cursor:pointer}
    .clip.sel{background:var(--acbg);border-radius:6px}
    .cn{display:flex;gap:8px;align-items:center;margin-bottom:6px}.nm{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:60%}
    .off{color:var(--err)}
    .grid{display:grid;grid-template-columns:70px 1fr 58px;gap:6px 8px;align-items:center;margin-bottom:4px}
    .on{background:var(--acbg);color:var(--ac2)}
  `],
})
export class Mixer {
  store = inject(Store);
  ex = inject(Exporter);
  settings = inject(Settings);
  private engine = inject(Engine);
  Math = Math;
  groups = computed(() => {
    const d = this.store.doc();
    return d.tracks.filter((t) => t.kind === 'audio').map((track) => ({ track, clips: d.clips.filter((c) => c.track === track.id).sort((a, b) => a.start - b.start) }));
  });
  videoSound = computed(() => {
    const d = this.store.doc();
    return d.clips.filter((c) => this.store.media(c.mediaId)?.kind === 'video' && this.store.media(c.mediaId)?.hasAudio && d.tracks.find((t) => t.id === c.track)?.kind === 'video').sort((a, b) => a.start - b.start);
  });
  name(id: string) { return this.store.media(id)?.name ?? '?'; }
  clock(t: number) { const m = Math.floor(t / 60), s = Math.floor(t % 60); return m + ':' + String(s).padStart(2, '0'); }
  pick(id: string, t: number) { this.store.clearMulti(); this.store.selection.set({ type: 'clip', id }); this.engine.seek(t); }
}
