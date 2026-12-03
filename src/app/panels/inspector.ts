import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { Store } from '../core/store';
import { Api } from '../core/tauri';
import { Slider } from '../ui/ui';
import { Icon } from '../ui/icons';
import { StyleEditor } from '../ui/style-editor';
import { Corner, Effect, Fit, LyricStyle, TransKind, Transition, defaultEffect } from '../core/models';

export const TRANSITIONS: { v: TransKind; l: string }[] = [
  { v: 'fade', l: 'Fade from black' }, { v: 'flash', l: 'Flash (white)' }, { v: 'dissolve', l: 'Dissolve' },
  { v: 'slide-left', l: 'Slide left' }, { v: 'slide-right', l: 'Slide right' }, { v: 'slide-up', l: 'Slide up' }, { v: 'slide-down', l: 'Slide down' },
];
const fmt = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`;
const parseT = (v: string): number | null => {
  const p = v.trim().split(':').map(Number);
  if (!v.trim() || p.some(isNaN)) return null;
  return p.length === 2 ? p[0] * 60 + p[1] : p[0];
};

type Tab = 'video' | 'speed' | 'adjust' | 'anim' | 'audio' | 'text' | 'project';

/** Right-hand panel: shows the settings of whatever is selected (clip, title, lyrics) in tabs. */
@Component({
  selector: 've-inspector',
  imports: [Slider, Icon, StyleEditor],
  template: `
  <div class="head">
    <ve-icon [name]="headIcon()" [size]="15" />
    <span class="ttl">{{ headTitle() }}</span>
  </div>
  <nav class="tabs" role="tablist">
    @for (t of tabs(); track t.id) {
      <button type="button" role="tab" [class.on]="tab() === t.id" [attr.aria-selected]="tab() === t.id" (click)="tab.set(t.id)">
        <ve-icon [name]="t.icon" [size]="14" /> {{ t.l }}</button>
    }
  </nav>
  <div class="body">
  @switch (mode()) {
    @case ('clip') { @if (c(); as c) {
      @switch (tab()) {
        @case ('video') {
          @if (kind() !== 'audio') {
            <div class="sec">Picture</div>
            <div class="seg" role="group" aria-label="Picture fit">
              @for (f of fits; track f.v) { <button type="button" [class.on]="c.fit === f.v" (click)="store.setClip(c.id, {fit: f.v})" [title]="f.t">{{ f.l }}</button> }
            </div>
            <div class="field" style="margin-top:8px">
              <ve-slider label="Zoom" [value]="c.zoom" [min]="1" [max]="3" [step]="0.01" [def]="1" [scale]="100" unit="%" (changed)="store.setClip(c.id, {zoom: $event}, 'zoom')" />
              <ve-slider label="Left / right" [value]="c.panX" [min]="0" [max]="1" [step]="0.01" [def]="0.5" [scale]="100" unit="%" (changed)="store.setClip(c.id, {panX: $event}, 'px')" />
              <ve-slider label="Up / down" [value]="c.panY" [min]="0" [max]="1" [step]="0.01" [def]="0.5" [scale]="100" unit="%" (changed)="store.setClip(c.id, {panY: $event}, 'py')" />
              <ve-slider label="Darkness" [value]="c.darkness" [min]="0" [max]="0.85" [step]="0.01" [def]="0" [scale]="100" unit="%" (changed)="store.setClip(c.id, {darkness: $event}, 'dk')" />
            </div>
            <p class="mute small">Darkness helps white lyrics stand out. Left / right and Up / down move the picture when it is zoomed or cropped.</p>
          }
          <div class="sec">Time</div>
          <div class="field"><label>Start</label><input [value]="f(c.start)" (change)="setStart($any($event.target).value)" aria-label="Start on timeline" /></div>
          <div class="field"><label>Length</label><input [value]="f(c.length)" (change)="setLen($any($event.target).value)" aria-label="Length on timeline" /></div>
          @if (kind() !== 'image') {
            <div class="sec">Use part of the file</div>
            <div class="field"><label>From</label>
              <div class="row"><input class="t" [value]="f(c.inPoint)" (change)="setPart($any($event.target).value, null)" aria-label="Part start" />
                <button type="button" class="sm" (click)="partHere('from')" title="Use the picture under the playhead as the start">Start here</button></div></div>
            <div class="field"><label>To</label>
              <div class="row"><input class="t" [value]="f(c.inPoint + c.region)" (change)="setPart(null, $any($event.target).value)" aria-label="Part end" />
                <button type="button" class="sm" (click)="partHere('to')" title="Use the picture under the playhead as the end">End here</button></div></div>
            <div class="row"><button type="button" class="sm" (click)="store.setPart(c.id, 0, media()?.duration ?? 0)">Whole file</button>
              <span class="mute small">of {{ f(media()?.duration ?? 0) }}</span></div>
            <div class="row" style="margin-top:10px">
              <button type="button" [class.on]="c.loop" (click)="store.setLoop(c.id, !c.loop)"><ve-icon name="loop" [size]="14" /> Repeat part</button>
              @if (c.loop) { <button type="button" (click)="loopToEnd()" title="Repeat until the end of the song">Repeat to song end</button> }
            </div>
            <p class="mute small">Play to the part you want, press Start here and End here, then Repeat part so it loops while the song plays.</p>
          }
          <div class="sec">Actions</div>
          <div class="row">
            <button type="button" (click)="store.splitAtPlayhead()"><ve-icon name="split" [size]="14" /> Split <kbd>S</kbd></button>
            <button type="button" (click)="store.duplicateClip(c.id)"><ve-icon name="copy" [size]="14" /> Duplicate <kbd>Ctrl+D</kbd></button>
            <button type="button" class="danger" (click)="store.removeClip(c.id)"><ve-icon name="trash" [size]="14" /> Delete</button>
          </div>
        }
        @case ('speed') {
          <div class="sec">Speed</div>
          <div class="big">{{ c.speed.toFixed(2) }}×</div>
          <div class="field"><ve-slider label="Speed" [value]="c.speed" [min]="0.25" [max]="4" [step]="0.05" [def]="1" [decimals]="2" unit="×" (changed)="store.setSpeed(c.id, $event)" /></div>
          <div class="seg">
            @for (v of speeds; track v) { <button type="button" [class.on]="c.speed === v" (click)="store.setSpeed(c.id, v)">{{ v }}×</button> }
          </div>
          <p class="mute small">{{ c.loop ? 'This clip repeats, so its length stays the same.' : 'The clip keeps the same part of the file, so its length on the timeline changes.' }} Sound keeps its pitch.</p>
        }
        @case ('adjust') {
          <div class="sec">Adjust</div>
          <div class="field">
            <ve-slider label="Brightness" [value]="c.effect.brightness" [min]="-0.6" [max]="0.6" [step]="0.01" [def]="0" [decimals]="2" (changed)="fx('brightness', $event)" />
            <ve-slider label="Contrast" [value]="c.effect.contrast" [min]="0.4" [max]="2" [step]="0.01" [def]="1" [decimals]="2" (changed)="fx('contrast', $event)" />
            <ve-slider label="Saturation" [value]="c.effect.saturation" [min]="0" [max]="2.5" [step]="0.01" [def]="1" [decimals]="2" (changed)="fx('saturation', $event)" />
            <ve-slider label="Hue" [value]="c.effect.hue" [min]="-180" [max]="180" [def]="0" unit="°" (changed)="fx('hue', $event)" />
            <ve-slider label="Blur" [value]="c.effect.blur" [min]="0" [max]="20" [step]="0.5" [def]="0" [decimals]="1" (changed)="fx('blur', $event)" />
          </div>
          <div class="row">
            <button type="button" [class.on]="c.effect.grayscale" (click)="fx('grayscale', !c.effect.grayscale)">Black &amp; white</button>
            <button type="button" [class.on]="c.effect.sepia" (click)="fx('sepia', !c.effect.sepia)">Sepia</button>
            <button type="button" [class.on]="c.effect.vignette" (click)="fx('vignette', !c.effect.vignette)">Vignette</button>
          </div>
          <div class="row" style="margin-top:10px"><button type="button" class="sm" (click)="store.setClip(c.id, {effect: def()})">Reset</button>
            <span class="mute small">Ready-made looks are in Filters on the left.</span></div>
        }
        @case ('anim') {
          <div class="sec">Transition in</div>
          <div class="field"><label>In</label>
            <select (change)="setTrans('transitionIn', $any($event.target).value)" aria-label="Transition in">
              <option value="" [selected]="!c.transitionIn">None</option>
              @for (t of trans; track t.v) { <option [value]="t.v" [selected]="c.transitionIn?.kind === t.v">{{ t.l }}</option> }</select></div>
          @if (c.transitionIn) { <div class="field"><ve-slider label="Length" [value]="c.transitionIn.duration" [min]="0.1" [max]="3" [step]="0.1" [decimals]="1" unit=" s" (changed)="setTransLen('transitionIn', $event)" /></div> }
          <div class="sec">Transition out</div>
          <div class="field"><label>Out</label>
            <select (change)="setTrans('transitionOut', $any($event.target).value)" aria-label="Transition out">
              <option value="" [selected]="!c.transitionOut">None</option>
              <option value="fade" [selected]="c.transitionOut?.kind === 'fade'">Fade to black</option>
              <option value="flash" [selected]="c.transitionOut?.kind === 'flash'">Flash (white)</option>
              <option value="dissolve" [selected]="c.transitionOut?.kind === 'dissolve'">Dissolve out</option></select></div>
          @if (c.transitionOut) { <div class="field"><ve-slider label="Length" [value]="c.transitionOut.duration" [min]="0.1" [max]="3" [step]="0.1" [decimals]="1" unit=" s" (changed)="setTransLen('transitionOut', $event)" /></div> }
          <p class="mute small">Dissolve and slide work best when this clip starts exactly where the previous clip on the same track ends. More in Transitions on the left.</p>
        }
        @case ('audio') {
          @if (media()?.hasAudio) {
            <div class="sec">Sound</div>
            <div class="field"><label>Sound</label>
              <label class="inl"><input type="checkbox" [checked]="c.audioOn" (change)="store.setClip(c.id, {audioOn: $any($event.target).checked})" /> {{ c.audioOn ? 'On' : 'Muted' }}</label></div>
            <div class="field">
              <ve-slider label="Volume" [value]="c.volume" [min]="0" [max]="2" [step]="0.01" [def]="1" [scale]="100" unit="%" (changed)="store.setClip(c.id, {volume: $event}, 'vol')" />
              <ve-slider label="Fade in" [value]="c.fadeIn" [min]="0" [max]="10" [step]="0.1" [def]="0" [decimals]="1" unit=" s" (changed)="store.setClip(c.id, {fadeIn: $event}, 'fi')" />
              <ve-slider label="Fade out" [value]="c.fadeOut" [min]="0" [max]="10" [step]="0.1" [def]="0" [decimals]="1" unit=" s" (changed)="store.setClip(c.id, {fadeOut: $event}, 'fo')" />
            </div>
            <p class="mute small">The preview plays volume up to 100%. Export applies the full value (up to 200%).</p>
          } @else { <p class="mute">This file has no sound.</p> }
          <div class="sec">Video sound</div>
          <button type="button" (click)="store.setMuteAllVideoAudio(true)">Mute all video sound</button>
        }
      }
    } }
    @case ('title') { @if (t(); as t) {
      @if (tab() === 'text') {
        <div class="sec">{{ t.kind === 'sticker' ? 'Sticker' : 'Text' }}</div>
        <textarea rows="2" [value]="t.text" (input)="store.updateTitle(t.id, {text: $any($event.target).value}, 'tt')" aria-label="Text" [style.fontFamily]="'\\'' + t.style.font + '\\', Nirmala UI'"></textarea>
        <p class="mute small" style="margin-top:2px">Type | for a line break. Drag the text on the preview to move it.</p>
        <div class="field"><label>Start</label><input [value]="f(t.start)" (change)="titleTime('start', $any($event.target).value)" aria-label="Start" /></div>
        <div class="field"><label>End</label><input [value]="f(t.end)" (change)="titleTime('end', $any($event.target).value)" aria-label="End" /></div>
        <div class="sec">Look</div>
        <ve-style-editor [s]="t.style" [kind]="t.kind === 'sticker' ? 'sticker' : 'title'" part="text" (patch)="store.setTitleStyle(t.id, $event)" />
      } @else {
        <ve-style-editor [s]="t.style" [kind]="t.kind === 'sticker' ? 'sticker' : 'title'" part="anim" (patch)="store.setTitleStyle(t.id, $event)" />
      }
      <div class="sec">Actions</div>
      <div class="row">
        <button type="button" (click)="store.duplicateTitle(t.id)"><ve-icon name="copy" [size]="14" /> Duplicate</button>
        <button type="button" (click)="applyToLyrics(t.style)" title="Use this look for the lyrics too">Use look for lyrics</button>
        <button type="button" class="danger" (click)="store.removeTitle(t.id)"><ve-icon name="trash" [size]="14" /> Delete</button>
      </div>
    } }
    @default {
      @switch (tab()) {
        @case ('text') {
          <p class="mute small" style="margin-top:0">These settings apply to every lyric line. Change one line's size, height or colour by selecting it in the Lyrics list.</p>
          <ve-style-editor [s]="ls()" kind="lyrics" part="text" (patch)="setStyle($event)" />
        }
        @case ('anim') { <ve-style-editor [s]="ls()" kind="lyrics" part="anim" (patch)="setStyle($event)" /> }
        @case ('project') {
          <div class="sec">Video shape</div>
          <div class="seg">
            <button type="button" [class.on]="store.doc().aspect === '16:9'" (click)="setAspect('16:9')">Wide 16:9</button>
            <button type="button" [class.on]="store.doc().aspect === '9:16'" (click)="setAspect('9:16')">Tall 9:16</button>
          </div>
          <div class="sec">Intro and end cards</div>
          @for (k of cardKeys; track k) {
            <div class="card">
              <label class="inl"><input type="checkbox" [checked]="store.doc().cards[k].enabled" (change)="setCard(k, {enabled: $any($event.target).checked})" /> <b>{{ k === 'intro' ? 'Intro card' : 'End card' }}</b></label>
              @if (store.doc().cards[k].enabled) {
                <input [value]="store.doc().cards[k].title" (input)="setCard(k, {title: $any($event.target).value})" [placeholder]="k === 'intro' ? 'Song name' : 'Thanks for watching'" aria-label="Card title" />
                <input [value]="store.doc().cards[k].subtitle" (input)="setCard(k, {subtitle: $any($event.target).value})" [placeholder]="k === 'intro' ? 'Singer · music · lyrics' : 'Subscribe for more'" aria-label="Card subtitle" />
                <div class="field" style="margin:0"><ve-slider label="Length" [value]="store.doc().cards[k].duration" [min]="1" [max]="10" [step]="0.5" [def]="k === 'intro' ? 4 : 5" [decimals]="1" unit=" s" (changed)="setCard(k, {duration: $event})" /></div>
              }
            </div>
          }
          <div class="field" style="margin-top:8px"><ve-slider label="Fade in/out" [value]="store.doc().globalFade" [min]="0" [max]="3" [step]="0.1" [def]="0" [decimals]="1" unit=" s" (changed)="setFade($event)" /></div>
          <p class="mute small">Fade in/out applies to the whole video, picture and sound. Cards appear on the full video, not on Shorts.</p>

          <div class="sec">Channel branding <span class="mute small">(saved for every project)</span></div>
          <div class="field"><label>Channel name</label>
            <div class="row"><input [value]="b().channelName" (input)="store.setBranding({channelName: $any($event.target).value})" placeholder="Your channel" aria-label="Channel name" />
            <input type="checkbox" [checked]="b().showChannel" (change)="store.setBranding({showChannel: $any($event.target).checked})" aria-label="Show channel name" /></div></div>
          <div class="field"><label>Logo</label>
            <div class="row"><button type="button" (click)="pickLogo()">{{ b().logoPath ? 'Change logo' : 'Choose logo' }}</button>
              @if (b().logoPath) { <button type="button" class="sm ghost danger" (click)="store.setBranding({logoPath: ''})" aria-label="Remove logo">×</button> }
              <input type="checkbox" [checked]="b().showLogo" (change)="store.setBranding({showLogo: $any($event.target).checked})" aria-label="Show logo" /></div></div>
          <div class="field"><label>Corner</label>
            <select (change)="store.setBranding({corner: $any($event.target).value})" aria-label="Corner">
              @for (c of corners; track c.v) { <option [value]="c.v" [selected]="b().corner === c.v">{{ c.l }}</option> }</select></div>
          <div class="field">
            <ve-slider label="Size" [value]="b().size" [min]="3" [max]="20" [def]="7" unit="%" (changed)="store.setBranding({size: $event})" />
            <ve-slider label="Opacity" [value]="b().opacity" [min]="0.2" [max]="1" [step]="0.05" [def]="0.85" [scale]="100" unit="%" (changed)="store.setBranding({opacity: $event})" />
          </div>
          <div class="field"><label>Copyright line</label>
            <div class="row"><input [value]="b().copyright" (input)="store.setBranding({copyright: $any($event.target).value})" placeholder="© Your Channel 2026" aria-label="Copyright line" />
            <input type="checkbox" [checked]="b().showCopyright" (change)="store.setBranding({showCopyright: $any($event.target).checked})" aria-label="Show copyright line" /></div></div>
          <p class="mute small">A copyright line on the video is only a notice. It does not give you rights to music or clips you do not own.</p>
          <div class="sec">Tracks</div>
          @for (tr of store.doc().tracks; track tr.id) {
            <div class="trk"><span class="nm">{{ tr.name }}</span>
              <button type="button" class="sm" [class.on]="tr.muted" (click)="store.setTrack(tr.id, {muted: !tr.muted})">{{ tr.muted ? 'Muted' : 'Sound on' }}</button></div>
          }
        }
      }
    }
  }
  </div>`,
  styles: [`
    :host{display:flex;flex-direction:column;min-height:0;height:100%}
    .head{display:flex;align-items:center;gap:8px;padding:10px 12px 6px;font-weight:600;color:var(--ink)}
    .ttl{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .tabs{display:flex;gap:2px;padding:0 8px;border-bottom:1px solid var(--line);overflow-x:auto}
    .tabs button{display:inline-flex;align-items:center;gap:4px;border:0;border-radius:0;background:transparent;padding:8px 6px;color:var(--mute);border-bottom:2px solid transparent;white-space:nowrap;font-size:12px}
    .tabs button:hover{color:var(--ink)}
    .tabs button.on{color:var(--ink);border-bottom-color:var(--ac)}
    .body{flex:1;overflow-y:auto;overflow-x:hidden;padding:12px}
    .row{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
    .row input:not([type=checkbox]):not([type=color]){flex:1;min-width:0}
    .seg{display:flex;gap:0;border:1px solid var(--line);border-radius:8px;overflow:hidden}
    .seg button{flex:1;border:0;border-radius:0;background:var(--bg2);padding:6px 4px;font-size:12px}
    .seg button+button{border-left:1px solid var(--line)}
    .seg button.on{background:var(--acbg);color:var(--ac2)}
    .t{width:84px;font-variant-numeric:tabular-nums}
    .big{font:600 28px/1.2 ui-monospace,Consolas,monospace;text-align:center;margin:6px 0 10px;color:var(--ac2)}
    .card{border:1px solid var(--line);border-radius:8px;padding:8px;margin-bottom:8px;display:grid;gap:6px;background:var(--bg2)}
    .inl{display:flex;gap:6px;align-items:center}
    .trk{display:flex;gap:8px;align-items:center;padding:3px 0}.nm{flex:1}
    textarea{font-size:15px}
  `],
})
export class Inspector {
  store = inject(Store);
  f = fmt;
  fits: { v: Fit; l: string; t: string }[] = [
    { v: 'cover', l: 'Fill', t: 'Fill the screen (crops the edges)' },
    { v: 'contain', l: 'Whole', t: 'Show the whole picture with black bars' },
    { v: 'blur', l: 'Blurred sides', t: 'Show the whole picture over a blurred copy' },
  ];
  speeds = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];
  trans = TRANSITIONS;
  cardKeys: ('intro' | 'outro')[] = ['intro', 'outro'];
  corners: { v: Corner; l: string }[] = [{ v: 'tl', l: 'Top left' }, { v: 'tr', l: 'Top right' }, { v: 'bl', l: 'Bottom left' }, { v: 'br', l: 'Bottom right' }];
  tab = signal<Tab>('text');
  def = defaultEffect;

  c = computed(() => this.store.selectedClip());
  t = computed(() => this.store.selectedTitle());
  media = computed(() => { const c = this.c(); return c ? this.store.media(c.mediaId) : undefined; });
  kind = computed(() => this.media()?.kind ?? 'video');
  ls = computed(() => this.store.doc().lyricStyle);
  b = computed(() => this.store.branding());
  mode = computed<'clip' | 'title' | 'lyrics'>(() => (this.c() ? 'clip' : this.t() ? 'title' : 'lyrics'));
  tabs = computed<{ id: Tab; l: string; icon: string }[]>(() => {
    const m = this.mode();
    if (m === 'clip') {
      const k = this.kind();
      if (k === 'audio') return [{ id: 'audio', l: 'Audio', icon: 'audio' }, { id: 'speed', l: 'Speed', icon: 'speed' }, { id: 'video', l: 'Basic', icon: 'details' }];
      const out: { id: Tab; l: string; icon: string }[] = [{ id: 'video', l: 'Video', icon: 'video' }];
      if (k === 'video') out.push({ id: 'speed', l: 'Speed', icon: 'speed' });
      out.push({ id: 'adjust', l: 'Adjust', icon: 'adjust' }, { id: 'anim', l: 'Animation', icon: 'anim' });
      if (k === 'video') out.push({ id: 'audio', l: 'Audio', icon: 'audio' });
      return out;
    }
    if (m === 'title') return [{ id: 'text', l: 'Text', icon: 'text' }, { id: 'anim', l: 'Animation', icon: 'anim' }];
    return [{ id: 'text', l: 'Lyrics text', icon: 'text' }, { id: 'anim', l: 'Animation', icon: 'anim' }, { id: 'project', l: 'Project', icon: 'details' }];
  });
  headTitle = computed(() => {
    const m = this.mode();
    if (m === 'clip') return this.media()?.name ?? 'Clip';
    if (m === 'title') return this.t()!.kind === 'sticker' ? 'Sticker' : 'Text: ' + this.t()!.text;
    return 'Lyrics and project';
  });
  headIcon = computed(() => (this.mode() === 'clip' ? (this.kind() === 'audio' ? 'audio' : this.kind() === 'image' ? 'image' : 'video') : this.mode() === 'title' ? 'text' : 'lyrics'));

  constructor() {
    // open the first tab when a different kind of item is selected
    let last = '';
    effect(() => {
      const ts = this.tabs(), key = this.mode() + ':' + this.kind();
      if (key !== last || !ts.some((x) => x.id === untracked(this.tab))) this.tab.set(ts[0].id);
      last = key;
    });
  }

  setStart(v: string) { const c = this.c(); const t = parseT(v); if (c && t != null) this.store.moveClip(c.id, t); }
  setLen(v: string) { const c = this.c(); const t = parseT(v); if (c && t != null && t > 0) this.store.trimRight(c.id, c.start + t); }
  setPart(from: string | null, to: string | null) {
    const c = this.c(); if (!c) return;
    const a = from != null ? parseT(from) : c.inPoint, b = to != null ? parseT(to) : c.inPoint + c.region;
    if (a != null && b != null) this.store.setPart(c.id, a, b);
  }
  partHere(which: 'from' | 'to') {
    const c = this.c(); if (!c) return;
    const t = this.store.time();
    if (t < c.start || t > c.start + c.length) { this.store.notify('Move the playhead over this clip first.'); return; }
    const src = this.store.sourceTimeAt(c, t);
    if (which === 'from') this.store.setPart(c.id, src, Math.max(src + 0.1, c.inPoint + c.region));
    else this.store.setPart(c.id, Math.min(c.inPoint, src - 0.1), src);
  }
  fx<K extends keyof Effect>(k: K, v: Effect[K]) { const c = this.c(); if (c) this.store.update((d) => { const x = d.clips.find((y) => y.id === c.id); if (x) x.effect[k] = v; }, 'fx' + k + c.id); }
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
  titleTime(k: 'start' | 'end', v: string) {
    const t = this.t(); const x = parseT(v); if (!t || x == null) return;
    if (k === 'start') this.store.updateTitle(t.id, { start: Math.min(x, t.end - 0.1) });
    else this.store.updateTitle(t.id, { end: Math.max(x, t.start + 0.1) });
  }
  applyToLyrics(st: LyricStyle) {
    const keep = this.ls();
    this.store.update((d) => { d.lyricStyle = { ...st, y: keep.y, x: keep.x, size: keep.size, showSub: keep.showSub, subFont: keep.subFont, box: null }; });
    this.store.notify('Lyrics now use this look');
  }
  setStyle(p: Partial<LyricStyle>) { this.store.update((d) => { Object.assign(d.lyricStyle, p); }, 'style' + Object.keys(p).join()); }
  setCard(k: 'intro' | 'outro', p: Partial<{ enabled: boolean; title: string; subtitle: string; duration: number }>) {
    this.store.update((d) => { Object.assign(d.cards[k], p); }, 'card' + k + Object.keys(p).join());
  }
  setFade(v: number) { this.store.update((d) => { d.globalFade = v; }, 'gf'); }
  setAspect(v: '16:9' | '9:16') { this.store.update((d) => { d.aspect = v; }); }
  async pickLogo() { const p = await Api.pickImage(); if (p) this.store.setBranding({ logoPath: p }); }
}
