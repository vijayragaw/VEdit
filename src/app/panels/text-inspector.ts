import { Component, computed, inject } from '@angular/core';
import { Store } from '../core/store';
import { Api } from '../core/tauri';
import { Slider } from '../ui/ui';
import { ENGLISH_FONTS, EnterAnim, LyricStyle, TAMIL_FONTS, Corner } from '../core/models';
import { basename } from '../core/pathutil';

@Component({
  selector: 've-text-inspector',
  imports: [Slider],
  template: `
  <div class="sec">Lyric style <span class="mute small">(all lines)</span></div>
  <div class="field"><label>Tamil font</label>
    <select [value]="s().font" (change)="set({font: $any($event.target).value})" aria-label="Lyric font" [style.fontFamily]="'\\'' + s().font + '\\''">
      <optgroup label="Tamil fonts">@for (f of tamil; track f) { <option [value]="f" [selected]="s().font === f" [style.fontFamily]="'\\'' + f + '\\''">{{ f }}  தமிழ்</option> }</optgroup>
      @if (store.doc().customFonts.length) { <optgroup label="Your fonts">@for (f of store.doc().customFonts; track f.name) { <option [value]="f.name" [selected]="s().font === f.name">{{ f.name }}</option> }</optgroup> }
      <optgroup label="Windows fonts"><option value="Nirmala UI" [selected]="s().font === 'Nirmala UI'">Nirmala UI</option><option value="Latha" [selected]="s().font === 'Latha'">Latha</option></optgroup>
      <optgroup label="English fonts">@for (f of english; track f) { <option [value]="f" [selected]="s().font === f">{{ f }}</option> }</optgroup>
    </select></div>
  <div class="field"><label>Your font file</label><div class="row"><button (click)="addFont()">+ Add .ttf / .otf</button></div></div>
  <div class="field"><label>Style</label>
    <div class="row">
      <button [class.on]="s().bold" (click)="set({bold: !s().bold})" aria-label="Bold"><b>B</b></button>
      <button [class.on]="s().italic" (click)="set({italic: !s().italic})" aria-label="Italic"><i>I</i></button>
      <button [class.on]="s().showSub" (click)="set({showSub: !s().showSub})" title="Show the English line under the Tamil line">English line</button></div></div>
  <div class="field">
    <ve-slider label="Size" [value]="s().size" [min]="40" [max]="220" [def]="100" unit="%" (changed)="set({size: $event})" />
    <ve-slider label="Line spacing" [value]="s().lineSpacing" [min]="100" [max]="240" [def]="145" unit="%" (changed)="set({lineSpacing: $event})" />
    <ve-slider label="Word spacing" [value]="s().wordSpacing" [min]="30" [max]="300" [def]="100" unit="%" (changed)="set({wordSpacing: $event})" />
    <ve-slider label="Letter spacing" [value]="s().letterSpacing" [min]="0" [max]="20" [def]="0" (changed)="set({letterSpacing: $event})" />
    <ve-slider label="Height" [value]="s().y" [min]="8" [max]="94" [def]="50" unit="%" (changed)="set({y: $event})" />
    @if (s().showSub) { <ve-slider label="English size" [value]="s().subSize" [min]="25" [max]="100" [def]="55" unit="%" (changed)="set({subSize: $event})" /> }
  </div>
  <div class="field"><label>Colours</label>
    <div class="row"><input type="color" [value]="s().color" (input)="set({color: $any($event.target).value})" aria-label="Text colour" />
      <input type="color" [value]="s().subColor" (input)="set({subColor: $any($event.target).value})" aria-label="English colour" />
      <input type="color" [value]="s().outlineColor" (input)="set({outlineColor: $any($event.target).value})" aria-label="Outline colour" />
      <span class="mute small">text · English · outline</span></div></div>
  <div class="field">
    <ve-slider label="Outline" [value]="s().outlineWidth" [min]="0" [max]="12" [step]="0.5" [def]="0" [decimals]="1" (changed)="set({outlineWidth: $event})" />
    <ve-slider label="Shadow" [value]="s().shadow" [min]="0" [max]="100" [def]="30" (changed)="set({shadow: $event})" />
  </div>

  <div class="sec">Text animation</div>
  <div class="field"><label>Enter</label>
    <select [value]="s().enter" (change)="set({enter: $any($event.target).value})" aria-label="Enter animation">
      @for (a of anims; track a.v) { <option [value]="a.v" [selected]="s().enter === a.v">{{ a.l }}</option> }</select></div>
  <div class="field"><label>Exit</label>
    <select [value]="s().exit" (change)="set({exit: $any($event.target).value})" aria-label="Exit animation">
      <option value="fade" [selected]="s().exit === 'fade'">Fade out</option><option value="none" [selected]="s().exit === 'none'">Cut</option></select></div>
  <div class="field">
    <ve-slider label="Enter time" [value]="s().enterDur" [min]="0.1" [max]="3" [step]="0.1" [def]="0.5" [decimals]="1" unit=" s" (changed)="set({enterDur: $event})" />
    <ve-slider label="Exit time" [value]="s().exitDur" [min]="0.1" [max]="2" [step]="0.1" [def]="0.3" [decimals]="1" unit=" s" (changed)="set({exitDur: $event})" />
  </div>
  @if (s().enter === 'word') { <p class="mute small">Word by word uses more memory when exporting lines with many words.</p> }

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
    <div class="row"><button (click)="pickLogo()">{{ b().logoPath ? 'Change logo' : 'Choose logo' }}</button>
      @if (b().logoPath) { <button class="sm ghost danger" (click)="store.setBranding({logoPath: ''})" aria-label="Remove logo">×</button> }
      <input type="checkbox" [checked]="b().showLogo" (change)="store.setBranding({showLogo: $any($event.target).checked})" aria-label="Show logo" /></div></div>
  <div class="field"><label>Corner</label>
    <select [value]="b().corner" (change)="store.setBranding({corner: $any($event.target).value})" aria-label="Corner">
      @for (c of corners; track c.v) { <option [value]="c.v" [selected]="b().corner === c.v">{{ c.l }}</option> }</select></div>
  <div class="field">
    <ve-slider label="Size" [value]="b().size" [min]="3" [max]="20" [def]="7" unit="%" (changed)="store.setBranding({size: $event})" />
    <ve-slider label="Opacity" [value]="b().opacity" [min]="0.2" [max]="1" [step]="0.05" [def]="0.85" [scale]="100" unit="%" (changed)="store.setBranding({opacity: $event})" />
  </div>
  <div class="field"><label>Copyright line</label>
    <div class="row"><input [value]="b().copyright" (input)="store.setBranding({copyright: $any($event.target).value})" placeholder="© Your Channel 2026. All rights reserved." aria-label="Copyright line" />
    <input type="checkbox" [checked]="b().showCopyright" (change)="store.setBranding({showCopyright: $any($event.target).checked})" aria-label="Show copyright line" /></div></div>
  <p class="mute small">A copyright line on the video is only a notice. It does not give you rights to music or clips you do not own.</p>`,
  styles: [`.row{display:flex;gap:6px;align-items:center;flex-wrap:wrap}.row input:not([type=checkbox]):not([type=color]){flex:1;min-width:0}.card{border:1px solid var(--line);border-radius:8px;padding:8px;margin-bottom:8px;display:grid;gap:6px;background:var(--bg2)}.inl{display:flex;gap:6px;align-items:center}`],
})
export class TextInspector {
  store = inject(Store);
  tamil = TAMIL_FONTS;
  english = ENGLISH_FONTS;
  cardKeys: ('intro' | 'outro')[] = ['intro', 'outro'];
  anims: { v: EnterAnim; l: string }[] = [
    { v: 'fade', l: 'Fade in' }, { v: 'up', l: 'Slide up' }, { v: 'down', l: 'Slide down' }, { v: 'left', l: 'Slide left' },
    { v: 'right', l: 'Slide right' }, { v: 'word', l: 'Word by word' }, { v: 'none', l: 'None (cut)' },
  ];
  corners: { v: Corner; l: string }[] = [{ v: 'tl', l: 'Top left' }, { v: 'tr', l: 'Top right' }, { v: 'bl', l: 'Bottom left' }, { v: 'br', l: 'Bottom right' }];
  s = computed(() => this.store.doc().lyricStyle);
  b = computed(() => this.store.branding());
  set(p: Partial<LyricStyle>) { this.store.update((d) => { Object.assign(d.lyricStyle, p); }, 'style' + Object.keys(p).join()); }
  setCard(k: 'intro' | 'outro', p: Partial<{ enabled: boolean; title: string; subtitle: string; duration: number }>) {
    this.store.update((d) => { Object.assign(d.cards[k], p); }, 'card' + k + Object.keys(p).join());
  }
  setFade(v: number) { this.store.update((d) => { d.globalFade = v; }, 'gf'); }
  async pickLogo() { const p = await Api.pickImage(); if (p) this.store.setBranding({ logoPath: p }); }
  async addFont() {
    const p = await Api.pickFont();
    if (!p) return;
    const name = basename(p).replace(/\.[^.]+$/, '');
    try {
      const ff = new FontFace(name, `url(${Api.toUrl(p)})`);
      await ff.load();
      document.fonts.add(ff);
      this.store.update((d) => {
        if (!d.customFonts.some((f) => f.name === name)) d.customFonts.push({ name, path: p });
        d.lyricStyle.font = name;
      });
      this.store.notify('Font added: ' + name);
    } catch { this.store.notify('That font file could not be loaded.', 'error'); }
  }
}
