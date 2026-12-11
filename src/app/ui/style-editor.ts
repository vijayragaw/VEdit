import { Component, input, output, signal } from '@angular/core';
import { Api } from '../core/tauri';
import { EnterAnim, ExitAnim, LyricStyle } from '../core/models';
import { FontPicker } from './font-picker';
import { Slider } from './ui';

export const ENTER_ANIMS: { v: EnterAnim; l: string; d: string }[] = [
  { v: 'fade', l: 'Fade in', d: 'The text slowly appears.' },
  { v: 'up', l: 'Slide up', d: 'The text rises into place while it appears.' },
  { v: 'down', l: 'Slide down', d: 'The text drops into place from above.' },
  { v: 'left', l: 'Slide from right', d: 'The text glides in from the right.' },
  { v: 'right', l: 'Slide from left', d: 'The text glides in from the left.' },
  { v: 'zin', l: 'Zoom in', d: 'The text grows from small to full size.' },
  { v: 'zout', l: 'Zoom out', d: 'The text shrinks from large to full size.' },
  { v: 'blur', l: 'Blur to sharp', d: 'The text starts blurred and becomes sharp.' },
  { v: 'bounce', l: 'Bounce', d: 'The text drops in and bounces once. Lively, for upbeat songs.' },
  { v: 'word', l: 'Word by word', d: 'Words appear one after another. With word timing (W), each appears when it is sung.' },
  { v: 'wordup', l: 'Word by word, rising', d: 'Like Word by word, and each word rises a little as it appears.' },
  { v: 'karaoke', l: 'Karaoke (word lights up when sung)', d: 'The whole line shows; each word changes to the sung colour when it is sung.' },
  { v: 'pop', l: 'Pop', d: 'The text pops up from small, goes a little too big and settles.' },
  { v: 'drop', l: 'Drop and bounce', d: 'The text falls from above and bounces a few times on its line.' },
  { v: 'slam', l: 'Slam', d: 'The text hits the screen from very big, with a small shake. Strong, for a beat drop.' },
  { v: 'wave', l: 'Wave (word by word)', d: 'Words jump up one after another, like a wave.' },
  { v: 'spin', l: 'Spin in (word by word)', d: 'Each word turns and grows into place.' },
  { v: 'flip', l: 'Flip (word by word)', d: 'Each word flips open from a thin line.' },
  { v: 'scatter', l: 'Gather from all sides', d: 'The words fly in from all over the screen and meet on the line.' },
  { v: 'split', l: 'Split (from both sides)', d: 'Words slide in from the left and right in turn.' },
  { v: 'wipe', l: 'Wipe (left to right)', d: 'The line is uncovered from left to right, like writing.' },
  { v: 'stretch', l: 'Stretch', d: 'The text starts wide and flat and pulls into shape.' },
  { v: 'elastic', l: 'Elastic', d: 'The text springs into shape like a rubber band.' },
  { v: 'shake', l: 'Shake', d: 'The text shakes and comes to rest.' },
  { v: 'glow', l: 'Glow', d: 'The text appears in a bright glow that fades to its normal look.' },
  { v: 'flicker', l: 'Neon flicker', d: 'The text flickers on like a neon sign.' },
  { v: 'none', l: 'None (cut)', d: 'The text is simply there, with no movement.' },
];
export const EXIT_ANIMS: { v: ExitAnim; l: string; d: string }[] = [
  { v: 'fade', l: 'Fade out', d: 'The text slowly disappears.' },
  { v: 'up', l: 'Slide up', d: 'The text moves up while it disappears.' },
  { v: 'down', l: 'Slide down', d: 'The text moves down while it disappears.' },
  { v: 'zoom', l: 'Shrink', d: 'The text gets smaller while it disappears.' },
  { v: 'blur', l: 'Blur out', d: 'The text blurs away.' },
  { v: 'pop', l: 'Pop away', d: 'The text grows a little and vanishes.' },
  { v: 'drop', l: 'Fall', d: 'The text falls down out of the picture.' },
  { v: 'spin', l: 'Spin out', d: 'Each word turns and shrinks away.' },
  { v: 'scatter', l: 'Scatter', d: 'The words fly apart in all directions.' },
  { v: 'left', l: 'Slide out left', d: 'The text glides out to the left.' },
  { v: 'right', l: 'Slide out right', d: 'The text glides out to the right.' },
  { v: 'split', l: 'Split apart', d: 'Words slide out to the left and right in turn.' },
  { v: 'wipe', l: 'Wipe away', d: 'The line is covered from left to right.' },
  { v: 'flicker', l: 'Neon flicker off', d: 'The text flickers and goes out like a neon sign.' },
  { v: 'none', l: 'None (cut)', d: 'The text simply goes away.' },
];

import { TplShelf } from './templates-ui';
import { TextFxEditor } from './text-fx-editor';
const LS = 'vedit.stylePresets';
const readPresets = (): { name: string; style: LyricStyle }[] => { try { return JSON.parse(Api.getLS(LS) || '[]'); } catch { return []; } };

/** Style controls shared by lyrics and titles. `part` picks the text or the animation controls. */
@Component({
  selector: 've-style-editor',
  imports: [Slider, FontPicker, TplShelf, TextFxEditor],
  template: `
  @if (part() === 'text') {
    <ve-tpl-shelf [kinds]="['text']" hint="Select a text or lyric line and Save text look: font, colours, outline, shadow and animation, for every project." />
    <div class="field"><label>{{ kind() === 'lyrics' ? 'Tamil font' : 'Font' }}</label>
      <ve-font-picker [value]="s().font" label="Font" (changed)="set({font: $event})" /></div>
    @if (kind() === 'lyrics' && s().showSub) {
      <div class="field"><label>English font</label><ve-font-picker [value]="s().subFont" label="English font" sample="English Aa" (changed)="set({subFont: $event})" /></div>
    }
    <div class="field"><label>Style</label>
      <div class="row">
        <button type="button" [class.on]="s().bold" (click)="set({bold: !s().bold})" aria-label="Bold" title="Bold"><b>B</b></button>
        <button type="button" [class.on]="s().italic" (click)="set({italic: !s().italic})" aria-label="Italic" title="Italic"><i>I</i></button>
        @if (kind() === 'lyrics') { <button type="button" [class.on]="s().showSub" (click)="set({showSub: !s().showSub})" title="Show the English line under the Tamil line">English line</button> }
      </div></div>
    <div class="field">
      <ve-slider label="Size" [value]="s().size" [min]="30" [max]="kind() === 'sticker' ? 400 : 240" [def]="kind() === 'sticker' ? 160 : kind() === 'title' ? 90 : 100" unit="%" (changed)="set({size: $event})" />
      <ve-slider label="Width" [value]="s().sx ?? 100" [min]="20" [max]="400" [def]="100" unit="%" (changed)="set({sx: $event})" />
      <ve-slider label="Height" [value]="s().sy ?? 100" [min]="20" [max]="400" [def]="100" unit="%" (changed)="set({sy: $event})" />
      @if (kind() !== 'sticker') {
        <ve-slider label="Line spacing" [value]="s().lineSpacing" [min]="100" [max]="240" [def]="145" unit="%" (changed)="set({lineSpacing: $event})" />
        <ve-slider label="Word spacing" [value]="s().wordSpacing" [min]="30" [max]="300" [def]="100" unit="%" (changed)="set({wordSpacing: $event})" />
        <ve-slider label="Letter spacing" [value]="s().letterSpacing" [min]="0" [max]="20" [def]="0" (changed)="set({letterSpacing: $event})" />
      }
      <ve-slider label="Up / down" [value]="s().y" [min]="5" [max]="95" [def]="kind() === 'lyrics' ? 50 : s().y" unit="%" (changed)="set({y: $event})" />
      <ve-slider label="Left / right" [value]="s().x" [min]="5" [max]="95" [def]="50" unit="%" (changed)="set({x: $event})" />
      @if (kind() === 'lyrics' && s().showSub) { <ve-slider label="English size" [value]="s().subSize" [min]="25" [max]="100" [def]="55" unit="%" (changed)="set({subSize: $event})" /> }
    </div>
    @if (kind() !== 'sticker') {
      <div class="field"><label>Colours</label>
        <div class="row cols">
          <label class="sw"><input type="color" [value]="s().color" (input)="set({color: $any($event.target).value})" aria-label="Text colour" /><span>Text</span></label>
          @if (kind() === 'lyrics' && s().showSub) { <label class="sw"><input type="color" [value]="s().subColor" (input)="set({subColor: $any($event.target).value})" aria-label="English colour" /><span>English</span></label> }
          <label class="sw"><input type="color" [value]="s().outlineColor" (input)="set({outlineColor: $any($event.target).value})" aria-label="Outline colour" /><span>Outline</span></label>
          <label class="sw"><input type="color" [value]="s().shadowColor" (input)="set({shadowColor: $any($event.target).value})" aria-label="Shadow colour" /><span>Shadow</span></label>
        </div></div>
      <div class="field">
        <ve-slider label="Outline" [value]="s().outlineWidth" [min]="0" [max]="12" [step]="0.5" [def]="0" [decimals]="1" (changed)="set({outlineWidth: $event})" />
        <ve-slider label="Shadow" [value]="s().shadow" [min]="0" [max]="100" [def]="30" (changed)="set({shadow: $event})" />
      </div>
      <div class="sec">Two colours</div>
      <div class="field"><label title="Solid: one colour. Gradient: blends from the text colour to a second colour.">Fill</label>
        <div class="seg">
          <button type="button" [class.on]="s().fill !== 'gradient'" (click)="set({fill: 'solid'})" title="One colour">Solid</button>
          <button type="button" [class.on]="s().fill === 'gradient'" (click)="set({fill: 'gradient'})" title="Blends from the text colour to a second colour">Gradient</button>
        </div></div>
      @if (s().fill === 'gradient') {
        <div class="field"><label>Gradient</label>
          <div class="row cols">
            <label class="sw"><input type="color" [value]="s().color2" (input)="set({color2: $any($event.target).value})" aria-label="Second colour" /><span>To</span></label>
            <div class="seg">
              <button type="button" [class.on]="s().gradDir !== 'h'" (click)="set({gradDir: 'v'})" title="Top to bottom">↓</button>
              <button type="button" [class.on]="s().gradDir === 'h'" (click)="set({gradDir: 'h'})" title="Left to right">→</button>
            </div></div></div>
      }
      <div class="field"><label title="Words between stars, like *love*, get this colour">*Starred* words</label>
        <div class="row cols"><label class="sw"><input type="color" [value]="s().accentColor" (input)="set({accentColor: $any($event.target).value})" aria-label="Starred word colour" /><span>Colour</span></label>
          <span class="mute small">Type *word* to colour it</span></div></div>
      @if (kind() !== 'sticker') {
        <div class="field"><label title="The second line of a two-line row (after |) can have its own colour">Line 2 colour</label>
          <div class="row"><input type="checkbox" [checked]="!!s().line2Color" (change)="set({line2Color: $any($event.target).checked ? '#ffd54a' : null})" aria-label="Own colour for line 2" />
            @if (s().line2Color) { <input type="color" [value]="s().line2Color" (input)="set({line2Color: $any($event.target).value})" aria-label="Line 2 colour" /> }</div></div>
      }
      @if (kind() === 'title') {
        <div class="field"><label>Box behind</label>
          <div class="row"><input type="checkbox" [checked]="!!s().box" (change)="set({box: $any($event.target).checked ? '#000000aa' : null})" aria-label="Box behind the text" />
            @if (s().box) { <input type="color" [value]="(s().box || '#000000').slice(0, 7)" (input)="set({box: $any($event.target).value + 'aa'})" aria-label="Box colour" /> }</div></div>
      }
    }
  } @else {
    <div class="field"><label>Enter</label>
      <select (change)="set({enter: $any($event.target).value})" aria-label="Enter animation">
        @for (a of enters; track a.v) { <option [value]="a.v" [selected]="s().enter === a.v" [title]="a.d">{{ a.l }}</option> }</select></div>
    <p class="desc">{{ enterDesc() }}</p>
    <div class="field"><ve-slider label="Enter time" [value]="s().enterDur" [min]="0.1" [max]="3" [step]="0.1" [def]="0.5" [decimals]="1" unit=" s" (changed)="set({enterDur: $event})" /></div>
    <div class="field"><label>Exit</label>
      <select (change)="set({exit: $any($event.target).value})" aria-label="Exit animation">
        @for (a of exits; track a.v) { <option [value]="a.v" [selected]="s().exit === a.v" [title]="a.d">{{ a.l }}</option> }</select></div>
    <p class="desc">{{ exitDesc() }}</p>
    <div class="field"><ve-slider label="Exit time" [value]="s().exitDur" [min]="0.1" [max]="2" [step]="0.1" [def]="0.3" [decimals]="1" unit=" s" (changed)="set({exitDur: $event})" /></div>
    <p class="mute small">The exit plays just before the end time{{ kind() === 'lyrics' ? ', or before the next line starts' : '' }}.</p>
    <ve-text-fx [s]="s()" (patch)="set($event)" />
    @if (kind() === 'lyrics') {
      <div class="sec">Karaoke</div>
      <div class="field"><label>Sung word</label>
        <div class="row cols"><label class="sw"><input type="color" [value]="s().hiColor" (input)="set({hiColor: $any($event.target).value})" aria-label="Sung word colour" /><span>Colour</span></label></div></div>
      <div class="field"><ve-slider label="Glow" [value]="s().glow" [min]="0" [max]="100" [def]="40" (changed)="set({glow: $event})" /></div>
      <label class="chk" title="The sung colour fills each word from left to right while it is sung, like karaoke on TV"><input type="checkbox" [checked]="!!s().smooth" (change)="set({smooth: $any($event.target).checked})" /> Smooth fill (left to right, word by word)</label>
      <p class="mute small">Word timing: play the song and press <kbd>W</kbd> as each word is sung. Works with Karaoke and Word by word. Untapped words are spread evenly.</p>
    }
  }`,
  styles: [`
    .row{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
    .cols{gap:10px}
    .presets{background:var(--bg2);border:1px solid var(--line);border-radius:8px;padding:7px 8px;margin-bottom:10px}
    .ph{display:flex;align-items:center;justify-content:space-between;gap:6px}
    .lbl{font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.06em;color:var(--mute)}
    .nm{display:flex;gap:4px;margin-top:6px}.nm input{flex:1;min-width:0}
    .chips{display:flex;flex-wrap:wrap;gap:5px;margin-top:6px}
    .chip{display:inline-flex;align-items:center;background:#1b1a26;border:1px solid var(--line2);border-radius:14px;overflow:hidden}
    .chip .ap{border:0;background:transparent;padding:3px 4px 3px 10px;font-size:13px;font-weight:700;text-shadow:0 1px 2px #000}
    .chip .x{border:0;background:transparent;padding:2px 8px 2px 4px;color:var(--mute)}
    .chk{display:flex;gap:6px;align-items:center;font-size:12px;margin:4px 0 8px}
    .sw{display:flex;flex-direction:column;align-items:center;gap:2px;font-size:10px;color:var(--mute)}
    .seg{display:inline-flex;border:1px solid var(--line);border-radius:7px;overflow:hidden}
    .seg button{border:0;border-radius:0;background:var(--bg2);padding:4px 10px;font-size:12px}
    .seg button.on{background:var(--acbg);color:var(--ac2)}
    .desc{margin:-4px 0 10px 100px;font-size:11px;color:var(--mute)}
  `],
})
export class StyleEditor {
  s = input.required<LyricStyle>();
  kind = input<'lyrics' | 'title' | 'sticker'>('lyrics');
  part = input<'text' | 'anim'>('text');
  patch = output<Partial<LyricStyle>>();
  enters = ENTER_ANIMS;
  exits = EXIT_ANIMS;
  set(p: Partial<LyricStyle>) { this.patch.emit(p); }
  naming = signal(false);
  presets = signal<{ name: string; style: LyricStyle }[]>(readPresets());
  save(name: string) {
    name = name.trim();
    if (!name) return;
    const list = [...this.presets().filter((p) => p.name !== name), { name, style: { ...this.s() } }];
    this.presets.set(list); Api.setLS(LS, JSON.stringify(list)); this.naming.set(false);
  }
  /** a saved look, without its place on screen */
  use(st: LyricStyle) { const { x, y, ...look } = st; void x; void y; this.patch.emit(look); }
  del(name: string) { const list = this.presets().filter((p) => p.name !== name); this.presets.set(list); Api.setLS(LS, JSON.stringify(list)); }
  enterDesc() { return this.enters.find((a) => a.v === this.s().enter)?.d ?? ''; }
  exitDesc() { return this.exits.find((a) => a.v === this.s().exit)?.d ?? ''; }
}
