import { Component, input, output } from '@angular/core';
import { EnterAnim, ExitAnim, LyricStyle } from '../core/models';
import { FontPicker } from './font-picker';
import { Slider } from './ui';

export const ENTER_ANIMS: { v: EnterAnim; l: string }[] = [
  { v: 'fade', l: 'Fade in' }, { v: 'up', l: 'Slide up' }, { v: 'down', l: 'Slide down' }, { v: 'left', l: 'Slide from right' },
  { v: 'right', l: 'Slide from left' }, { v: 'zin', l: 'Zoom in' }, { v: 'zout', l: 'Zoom out' }, { v: 'blur', l: 'Blur to sharp' },
  { v: 'bounce', l: 'Bounce' }, { v: 'word', l: 'Word by word' }, { v: 'wordup', l: 'Word by word, rising' },
  { v: 'karaoke', l: 'Karaoke (word lights up when sung)' }, { v: 'none', l: 'None (cut)' },
];
export const EXIT_ANIMS: { v: ExitAnim; l: string }[] = [
  { v: 'fade', l: 'Fade out' }, { v: 'up', l: 'Slide up' }, { v: 'down', l: 'Slide down' }, { v: 'zoom', l: 'Shrink' },
  { v: 'blur', l: 'Blur out' }, { v: 'none', l: 'None (cut)' },
];

/** Style controls shared by lyrics and titles. `part` picks the text or the animation controls. */
@Component({
  selector: 've-style-editor',
  imports: [Slider, FontPicker],
  template: `
  @if (part() === 'text') {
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
      @if (kind() === 'title') {
        <div class="field"><label>Box behind</label>
          <div class="row"><input type="checkbox" [checked]="!!s().box" (change)="set({box: $any($event.target).checked ? '#000000aa' : null})" aria-label="Box behind the text" />
            @if (s().box) { <input type="color" [value]="(s().box || '#000000').slice(0, 7)" (input)="set({box: $any($event.target).value + 'aa'})" aria-label="Box colour" /> }</div></div>
      }
    }
  } @else {
    <div class="field"><label>Enter</label>
      <select (change)="set({enter: $any($event.target).value})" aria-label="Enter animation">
        @for (a of enters; track a.v) { <option [value]="a.v" [selected]="s().enter === a.v">{{ a.l }}</option> }</select></div>
    <div class="field"><ve-slider label="Enter time" [value]="s().enterDur" [min]="0.1" [max]="3" [step]="0.1" [def]="0.5" [decimals]="1" unit=" s" (changed)="set({enterDur: $event})" /></div>
    <div class="field"><label>Exit</label>
      <select (change)="set({exit: $any($event.target).value})" aria-label="Exit animation">
        @for (a of exits; track a.v) { <option [value]="a.v" [selected]="s().exit === a.v">{{ a.l }}</option> }</select></div>
    <div class="field"><ve-slider label="Exit time" [value]="s().exitDur" [min]="0.1" [max]="2" [step]="0.1" [def]="0.3" [decimals]="1" unit=" s" (changed)="set({exitDur: $event})" /></div>
    <p class="mute small">The exit plays just before the end time{{ kind() === 'lyrics' ? ', or before the next line starts' : '' }}.</p>
    @if (kind() === 'lyrics') {
      <div class="sec">Karaoke</div>
      <div class="field"><label>Sung word</label>
        <div class="row cols"><label class="sw"><input type="color" [value]="s().hiColor" (input)="set({hiColor: $any($event.target).value})" aria-label="Sung word colour" /><span>Colour</span></label></div></div>
      <div class="field"><ve-slider label="Glow" [value]="s().glow" [min]="0" [max]="100" [def]="40" (changed)="set({glow: $event})" /></div>
      <p class="mute small">Word timing: play the song and press <kbd>W</kbd> as each word is sung. Works with Karaoke and Word by word. Untapped words are spread evenly.</p>
    }
  }`,
  styles: [`
    .row{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
    .cols{gap:10px}
    .sw{display:flex;flex-direction:column;align-items:center;gap:2px;font-size:10px;color:var(--mute)}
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
}
