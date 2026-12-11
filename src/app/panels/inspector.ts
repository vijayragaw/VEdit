import { TplShelf } from '../ui/templates-ui';
import { SpotEditor } from '../ui/spot-editor';
import { isSpot } from '../core/spot';
import { Dialogs } from '../ui/dialog';
import { fxDef } from '../core/effects';
import { BLENDS, Blend, Chroma, Crop, MASK_SHAPES, Mask, defaultChroma, defaultMask } from '../core/cutout';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { Store } from '../core/store';
import { Api } from '../core/tauri';
import { Slider } from '../ui/ui';
import { Icon } from '../ui/icons';
import { ENTER_ANIMS, StyleEditor } from '../ui/style-editor';
import { SPEED_CURVES } from '../core/timeline-util';
import { PATTERNS } from '../core/background';
import { defaultBackground, Background } from '../core/models';
import { ASPECTS, Aspect, Clip, Corner, Effect, Fit, LyricStyle, TransKind, Transition, Visualizer, defaultEffect, defaultVisualizer, trackOf, ratioOf } from '../core/models';

import { TGROUPS, TRANSITIONS, transId } from '../core/transitions';
import { MotionEditor } from '../ui/motion-editor';
const fmt = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`;
const parseT = (v: string): number | null => {
  const p = v.trim().split(':').map(Number);
  if (!v.trim() || p.some(isNaN)) return null;
  return p.length === 2 ? p[0] * 60 + p[1] : p[0];
};

type Tab = 'video' | 'speed' | 'adjust' | 'cut' | 'anim' | 'move' | 'audio' | 'text' | 'project';

/** Right-hand panel: shows the settings of whatever is selected (clip, title, lyrics) in tabs. */
@Component({
  selector: 've-inspector',
  imports: [Slider, Icon, StyleEditor, MotionEditor, TplShelf, SpotEditor],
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
            <div class="sec">Length</div>
            <div class="row wrap">
              <button type="button" class="sm" (click)="store.fillTo(c.id, 'next')" title="Make it last until the next clip on its track starts (no gap)">⇥ Fill to next clip</button>
              <button type="button" class="sm" (click)="store.fillTo(c.id, 'end')" title="Make it last until the song ends. A video that is too short repeats its part">⇥| Stretch to end of song</button>
            </div>
            <div class="sec">Picture</div>
            @if (c.pip) {
              <div class="note">This picture is in a box (picture in picture). Fill, Whole and Blurred sides work inside the box when you give the box a shape below.
                <button type="button" class="sm" (click)="store.setPip(c.id, false)">Back to full screen</button></div>
              <div class="mute small" style="margin:6px 0 3px">Box shape</div>
              <div class="seg" role="group" aria-label="Box shape">
                @for (b of boxShapes; track b.v) { <button type="button" [class.on]="(c.boxAr ?? 0) === b.v" (click)="store.setClip(c.id, {boxAr: b.v})" [title]="b.t">{{ b.l }}</button> }
              </div>
            }
            <div class="fits" role="group" aria-label="Picture fit">
              @for (f of fits; track f.v) {
                <button type="button" class="fitb" [class.on]="c.fit === f.v" [disabled]="c.pip && !c.boxAr" (click)="store.setClip(c.id, {fit: f.v})" [title]="f.t">
                  <svg [attr.viewBox]="'0 0 ' + prev(c).fw + ' ' + prev(c).fh" [attr.width]="prev(c).fw" [attr.height]="prev(c).fh">
                    <defs><clipPath [attr.id]="'fc' + f.v"><rect [attr.width]="prev(c).fw" [attr.height]="prev(c).fh" /></clipPath></defs>
                    <g [attr.clip-path]="'url(#fc' + f.v + ')'">
                      <rect [attr.width]="prev(c).fw" [attr.height]="prev(c).fh" fill="#000" />
                      @if (f.v === 'blur') { <rect [attr.x]="prev(c).cover.x" [attr.y]="prev(c).cover.y" [attr.width]="prev(c).cover.w" [attr.height]="prev(c).cover.h" fill="#5b7fa8" opacity=".45" /> }
                      @let r = f.v === 'cover' ? prev(c).cover : prev(c).whole;
                      <rect [attr.x]="r.x" [attr.y]="r.y" [attr.width]="r.w" [attr.height]="r.h" fill="#7fb2e5" />
                      <circle [attr.cx]="r.x + r.w * 0.3" [attr.cy]="r.y + r.h * 0.35" [attr.r]="Math.min(r.w, r.h) * 0.12" fill="#ffd54a" />
                    </g>
                    <rect x=".5" y=".5" [attr.width]="prev(c).fw - 1" [attr.height]="prev(c).fh - 1" fill="none" stroke="currentColor" opacity=".5" />
                  </svg>
                  <span>{{ f.l }}</span>
                </button>
              }
            </div>
            @if (!c.pip && sameShape(c)) { <p class="note">This picture already has the same shape as the video frame, so Fill, Whole and Blurred sides look the same. They matter for pictures of another shape (for example a phone video in a wide project).</p> }
            <div class="field" style="margin-top:8px">
              <ve-slider label="Zoom" [value]="c.zoom" [min]="1" [max]="3" [step]="0.01" [def]="1" [scale]="100" unit="%" (changed)="store.setClip(c.id, {zoom: $event}, 'zoom')" />
              <ve-slider label="Left / right" [value]="c.panX" [min]="0" [max]="1" [step]="0.01" [def]="0.5" [scale]="100" unit="%" (changed)="store.setClip(c.id, {panX: $event}, 'px')" />
              <ve-slider label="Up / down" [value]="c.panY" [min]="0" [max]="1" [step]="0.01" [def]="0.5" [scale]="100" unit="%" (changed)="store.setClip(c.id, {panY: $event}, 'py')" />
              <ve-slider label="Darkness" [value]="c.darkness" [min]="0" [max]="0.85" [step]="0.01" [def]="0" [scale]="100" unit="%" (changed)="store.setClip(c.id, {darkness: $event}, 'dk')" />
            </div>
            <p class="mute small">Darkness helps white lyrics stand out. Left / right and Up / down move the picture when it is zoomed or cropped.</p>
            <div class="sec">Picture in picture</div>
            <label class="inl"><input type="checkbox" [checked]="c.pip" (change)="store.setPip(c.id, $any($event.target).checked)" /> Place it in a box instead of filling the screen</label>
            @if (c.pip) {
              <div class="field" style="margin-top:8px">
                <ve-slider label="Box size" [value]="c.boxW" [min]="0.05" [max]="1.5" [step]="0.01" [def]="0.4" [scale]="100" unit="%" (changed)="store.setClip(c.id, {boxW: $event}, 'bw')" />
                <ve-slider label="Left / right" [value]="c.boxX" [min]="-0.2" [max]="1.2" [step]="0.005" [def]="0.5" [scale]="100" unit="%" (changed)="store.setClip(c.id, {boxX: $event}, 'bx')" />
                <ve-slider label="Up / down" [value]="c.boxY" [min]="-0.2" [max]="1.2" [step]="0.005" [def]="0.5" [scale]="100" unit="%" (changed)="store.setClip(c.id, {boxY: $event}, 'by')" />
              </div>
            }
            <p class="mute small">Or drag the picture on the player, and pull its corner to make it smaller. Put it on Video 2 to place it over the background.</p>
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
          @if (!c.loop) {
            <div class="sec">Play backwards</div>
            <label class="inl" title="The clip plays from its end to its start. The export reverses the sound too; the player plays it without sound"><input type="checkbox" [checked]="!!c.reverse" (change)="store.setClip(c.id, {reverse: $any($event.target).checked, freeze: false, curve: null})" /> Reverse</label>
            @if (c.reverse && c.length > 30) { <p class="warn small">Long reversed clips need a lot of memory to export. Under 30 s is best.</p> }
            @if (kind() === 'video') {
              <div class="sec">Speed curve</div>
              <select (change)="setCurve(c, $any($event.target).value)" aria-label="Speed curve" [disabled]="!!c.reverse || !!c.freeze">
                <option value="" [selected]="!c.curve">None (steady speed)</option>
                @for (k of curves; track k.id) { <option [value]="k.id" [selected]="c.curveName === k.id && !!c.curve" [title]="k.d">{{ k.l }}</option> }
              </select>
              @if (c.curve) { <svg class="curve" viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true"><polyline [attr.points]="curvePts(c)" /></svg>
                <p class="mute small">The clip keeps its length and the same part of the file; only the speed inside it changes. The clip's own sound is left out.</p> }
              <div class="sec">Freeze frame</div>
              <div class="row wrap">
                <button type="button" class="sm" (click)="store.freezeFrame(c.id, 1)" title="Hold the frame at the playhead for 1 second">Hold 1 s</button>
                <button type="button" class="sm" (click)="store.freezeFrame(c.id, 2)">Hold 2 s</button>
                <button type="button" class="sm" (click)="store.freezeFrame(c.id, 3)">Hold 3 s</button>
              </div>
              <p class="mute small">Holds the picture at the playhead; later clips on this track move right.</p>
              <label class="inl" title="The whole clip shows one still frame (its first frame)"><input type="checkbox" [checked]="!!c.freeze" (change)="store.setClip(c.id, {freeze: $any($event.target).checked, reverse: false, curve: null})" /> This whole clip is a still frame</label>
            }
          }
        }
        @case ('adjust') {
          <label class="inl" title="Off: the clip shows without its filter and adjustments (they are kept)"><input type="checkbox" [checked]="!c.effect.off" (change)="fx('off', !$any($event.target).checked)" /> Colour grade on</label>
          <div class="sec">Use this grade on other clips</div>
          <div class="row wrap">
            <button type="button" class="sm" (click)="applyGrade(c.id, 'all')" title="Every picture and video in the project gets this filter and these adjustments">All clips</button>
            <button type="button" class="sm" (click)="applyGrade(c.id, 'track')" title="Every clip on this track gets this grade">Clips on this track</button>
            <button type="button" class="sm" (click)="applyGrade(c.id, 'picked')" title="The clips you Ctrl+clicked on the timeline get this grade">Selected clips</button>
          </div>
          <div class="row wrap" style="margin-top:6px">
            <button type="button" class="sm" (click)="store.copyGrade(c.id)" title="Keep this clip's grade to paste on other clips later">Copy grade</button>
            <button type="button" class="sm" [disabled]="!store.gradeClip()" (click)="pasteGrade()" title="Put the copied grade on this clip (and the other Ctrl+clicked clips)">Paste grade</button>
          </div>
          <p class="mute small">Only the colour (filter, adjustments, darkness) is copied. Length, place, speed and transitions stay.</p>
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
              @for (g of tgroups; track g) { <optgroup [label]="g">
                @for (t of trans; track t.id) { @if (t.group === g) { <option [value]="t.id" [selected]="tid(c.transitionIn?.kind) === t.id">{{ t.name }}</option> } }
              </optgroup> }</select></div>
          @if (c.transitionIn) { <div class="field"><ve-slider label="Length" [value]="c.transitionIn.duration" [min]="0.1" [max]="3" [step]="0.1" [decimals]="1" unit=" s" (changed)="setTransLen('transitionIn', $event)" /></div> }
          @if (isSpot(c.transitionIn?.kind)) { <ve-spot-editor [clip]="c" /> }
          <div class="sec">Transition out</div>
          <div class="field"><label>Out</label>
            <select (change)="setTrans('transitionOut', $any($event.target).value)" aria-label="Transition out">
              <option value="" [selected]="!c.transitionOut">None</option>
              <option value="fade" [selected]="c.transitionOut?.kind === 'fade'">Fade to black</option>
              <option value="flash" [selected]="c.transitionOut?.kind === 'flash'">Flash (white)</option>
              <option value="dissolve" [selected]="c.transitionOut?.kind === 'dissolve'">Dissolve out</option></select></div>
          @if (c.transitionOut) { <div class="field"><ve-slider label="Length" [value]="c.transitionOut.duration" [min]="0.1" [max]="3" [step]="0.1" [decimals]="1" unit=" s" (changed)="setTransLen('transitionOut', $event)" /></div> }
          <p class="mute small">The transition mixes this clip with the clip that ends where it starts on the same track; both keep playing. With no clip before it, it comes in from black. Tiles that show each one are in Transitions on the left, or click the round button between two clips.</p>
        }
        @case ('move') { <ve-tpl-shelf [kinds]="['motion']" hint="Set motion, then Save motion to use it on other pictures and texts." /><ve-motion-editor [item]="{ kind: 'clip', id: c.id }" /> }
        @case ('cut') {
          <ve-tpl-shelf [kinds]="['cutout']" hint="Crop, mask or key out a clip, then Save cut out." />
          <div class="sec">Crop, turn, flip</div>
          <label class="inl"><input type="checkbox" [checked]="c.crop?.on !== false" (change)="setCrop({on: $any($event.target).checked})" /> Crop on</label>
          <div class="field">
            <ve-slider label="Cut left" [value]="(c.crop?.l ?? 0) * 100" [min]="0" [max]="45" [def]="0" unit="%" (changed)="setCrop({l: $event / 100})" />
            <ve-slider label="Cut right" [value]="(c.crop?.r ?? 0) * 100" [min]="0" [max]="45" [def]="0" unit="%" (changed)="setCrop({r: $event / 100})" />
            <ve-slider label="Cut top" [value]="(c.crop?.t ?? 0) * 100" [min]="0" [max]="45" [def]="0" unit="%" (changed)="setCrop({t: $event / 100})" />
            <ve-slider label="Cut bottom" [value]="(c.crop?.b ?? 0) * 100" [min]="0" [max]="45" [def]="0" unit="%" (changed)="setCrop({b: $event / 100})" />
          </div>
          <div class="row wrap">
            <button type="button" class="sm" (click)="setC({rot: ((c.rot ?? 0) + 270) % 360})" title="Turn left 90°">⟲ 90°</button>
            <button type="button" class="sm" (click)="setC({rot: ((c.rot ?? 0) + 90) % 360})" title="Turn right 90°">⟳ 90°</button>
            <button type="button" class="sm" [class.on]="c.flipH" (click)="setC({flipH: !c.flipH})" title="Mirror left and right">⇋ Flip</button>
            <button type="button" class="sm" [class.on]="c.flipV" (click)="setC({flipV: !c.flipV})" title="Upside down">⇵ Flip</button>
            <button type="button" class="sm" (click)="setC({crop: null, rot: 0, flipH: false, flipV: false})">Reset</button>
          </div>

          <div class="sec">Mask (show only a shape)</div>
          <label class="inl"><input type="checkbox" [checked]="!!c.mask && c.mask.on !== false" (change)="toggleMask($any($event.target).checked)" /> Mask on</label>
          @if (c.mask; as mk) {
            <div class="seg" style="margin:6px 0;flex-wrap:wrap">
              @for (s of maskShapes; track s.id) { <button type="button" [class.on]="mk.shape === s.id" (click)="setMask({shape: s.id})">{{ s.name }}</button> }
            </div>
            <div class="field">
              <ve-slider label="Width" [value]="mk.w * 100" [min]="5" [max]="150" [def]="60" unit="%" (changed)="setMask({w: $event / 100})" />
              <ve-slider label="Height" [value]="mk.h * 100" [min]="5" [max]="150" [def]="60" unit="%" (changed)="setMask({h: $event / 100})" />
              <ve-slider label="Left / right" [value]="mk.x * 100" [min]="0" [max]="100" [def]="50" unit="%" (changed)="setMask({x: $event / 100})" />
              <ve-slider label="Up / down" [value]="mk.y * 100" [min]="0" [max]="100" [def]="50" unit="%" (changed)="setMask({y: $event / 100})" />
              <ve-slider label="Soft edge" [value]="mk.feather * 100" [min]="0" [max]="30" [def]="5" unit="%" (changed)="setMask({feather: $event / 100})" />
            </div>
            <label class="inl"><input type="checkbox" [checked]="mk.invert" (change)="setMask({invert: $any($event.target).checked})" /> Invert (cut the shape out instead)</label>
          }

          <div class="sec">Green screen</div>
          <label class="inl"><input type="checkbox" [checked]="!!c.key && c.key.on !== false" (change)="toggleKey($any($event.target).checked)" /> Remove a colour (green or blue background)</label>
          @if (c.key; as k) {
            <div class="field"><label>Colour</label><input type="color" [value]="k.color" (input)="setKey({color: $any($event.target).value})" aria-label="Colour to remove" /></div>
            <div class="row wrap" style="margin-bottom:6px">
              <button type="button" class="sm" (click)="setKey({color: '#00ff00'})">Green</button>
              <button type="button" class="sm" (click)="setKey({color: '#0047bb'})">Blue</button>
            </div>
            <div class="field">
              <ve-slider label="Strength" [value]="k.sim * 100" [min]="1" [max]="80" [def]="30" unit="%" (changed)="setKey({sim: $event / 100})" />
              <ve-slider label="Soft edge" [value]="k.blend * 100" [min]="0" [max]="40" [def]="10" unit="%" (changed)="setKey({blend: $event / 100})" />
            </div>
            <p class="mute small">Raise Strength until the background is gone; Soft edge smooths hair and edges.</p>
          }

          <div class="sec">Blend with the clips below</div>
          <label class="inl"><input type="checkbox" [checked]="!!c.blend && c.blend.on !== false" (change)="setBlend({on: $any($event.target).checked})" /> Blend on</label>
          <select (change)="setBlend({mode: $any($event.target).value, on: true})" aria-label="Blend mode" style="margin-top:6px;width:100%">
            @for (b of blends; track b.id) { <option [value]="b.id" [selected]="(c.blend?.mode ?? 'normal') === b.id" [title]="b.desc">{{ b.name }}</option> }
          </select>
          @if (blendDesc(c); as bd) { <p class="mute small">{{ bd }}</p> }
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
            <div class="row"><button type="button" (click)="store.normalize(c.id)" title="Sets the volume so the loudest moment is just below full">Normalize volume</button>
              @if (c.volPts?.length) { <button type="button" class="sm" (click)="store.setClip(c.id, {volPts: null})" title="Remove all volume points of this clip">Clear volume points ({{ c.volPts!.length }})</button> }</div>
            <p class="mute small">Volume points: double-click the waveform of the selected clip to add a point, drag it up or down, right-click it to remove it. Use them to lower the music under a voice-over.</p>
            <p class="mute small">Cut a part: drag across the lower half of the waveform to pick it, then press <kbd>Delete</kbd>. <kbd>Ctrl+C</kbd> copies it, <kbd>Ctrl+V</kbd> pastes it at the playhead.</p>
            <p class="mute small">The player plays volume up to 100%. Export applies the full value (up to 200%).</p>
            <div class="sec">Clean up and space</div>
            <div class="field"><ve-slider label="Noise reduction" [value]="c.denoise ?? 0" [min]="0" [max]="100" [def]="0" (changed)="store.setClip(c.id, {denoise: $event}, 'dn')" /></div>
            <div class="field"><label>Space</label>
              <select (change)="setEcho(c, $any($event.target).value)" aria-label="Echo or reverb">
                <option value="" [selected]="!c.echo">None</option>
                <option value="room" [selected]="c.echo?.kind === 'room'">Room (small reverb)</option>
                <option value="hall" [selected]="c.echo?.kind === 'hall'">Hall (big reverb)</option>
                <option value="echo" [selected]="c.echo?.kind === 'echo'">Echo (repeats)</option></select></div>
            @if (c.echo; as e) { <div class="field"><ve-slider label="Amount" [value]="e.mix" [min]="0" [max]="100" [def]="40" (changed)="store.setClip(c.id, {echo: {kind: e.kind, mix: $event}}, 'em')" /></div> }
            <p class="mute small">Noise reduction takes out steady hiss and hum. Both are added in the export; the player plays the plain sound.</p>
            @if (kind() === 'video' && store.track(c.track)?.kind !== 'audio') {
              <button type="button" (click)="store.separateSound(c.id)" title="The sound becomes its own clip on an audio track, so you can move, cut or clean it on its own">Separate sound</button>
            }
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
        <p class="mute small" style="margin-top:2px">Type <b>|</b> between lines (Song name | Singer). Type <b>*word*</b> to colour a word. Drag the text on the player to move it; pull a corner to resize.</p>
        <div class="field"><label>Start</label><input [value]="f(t.start)" (change)="titleTime('start', $any($event.target).value)" aria-label="Start" /></div>
        <div class="field"><label>End</label><input [value]="f(t.end)" (change)="titleTime('end', $any($event.target).value)" aria-label="End" /></div>
        <div class="sec">Look</div>
        <ve-style-editor [s]="t.style" [kind]="t.kind === 'sticker' ? 'sticker' : 'title'" part="text" (patch)="store.setTitleStyle(t.id, $event)" />
      } @else if (tab() === 'move') {
        <ve-tpl-shelf [kinds]="['motion']" hint="Set motion, then Save motion to use it again." />
        <ve-motion-editor [item]="{ kind: 'title', id: t.id }" [inOut]="false" />
      } @else {
        <ve-style-editor [s]="t.style" [kind]="t.kind === 'sticker' ? 'sticker' : 'title'" part="anim" (patch)="store.setTitleStyle(t.id, $event)" />
        @if (titleLines().length > 1) {
          <div class="sec">Each line</div>
          <p class="mute small" style="margin-top:0">Give each line its own moment and animation, e.g. the song name first and the singer 1.5 s later.</p>
          @for (ln of titleLines(); track $index; let i = $index) {
            <div class="line">
              <div class="lt"><b>Line {{ i + 1 }}</b> <span class="mute">{{ ln }}</span></div>
              @if (i > 0) {
                <div class="field"><ve-slider label="Appears after" [value]="t.segs?.[i]?.delay ?? 0" [min]="0" [max]="Math.max(0.5, t.end - t.start - 0.2)" [step]="0.1" [def]="0" [decimals]="1" unit=" s" (changed)="store.setTitleSeg(t.id, i, {delay: $event})" /></div>
              }
              <div class="field"><label>Enter</label>
                <select (change)="store.setTitleSeg(t.id, i, {enter: $any($event.target).value})" [attr.aria-label]="'Enter animation of line ' + (i + 1)">
                  <option value="" [selected]="!(t.segs?.[i]?.enter)">Same as above</option>
                  @for (a of enters; track a.v) { <option [value]="a.v" [selected]="t.segs?.[i]?.enter === a.v" [title]="a.d">{{ a.l }}</option> }</select></div>
            </div>
          }
        }
      }
      <div class="sec">Actions</div>
      <div class="row">
        <button type="button" (click)="store.duplicateTitle(t.id)"><ve-icon name="copy" [size]="14" /> Duplicate <kbd>Ctrl+D</kbd></button>
        <button type="button" (click)="applyToLyrics(t.style)" title="Use this look for the selected lyric track too">Use look for lyrics</button>
        <button type="button" class="danger" (click)="store.removeTitle(t.id)"><ve-icon name="trash" [size]="14" /> Delete</button>
      </div>
    } }
    @case ('fx') { @if (fxItem(); as f) {
      <label class="inl"><input type="checkbox" [checked]="f.on !== false" (change)="store.updateFx(f.id, {on: $any($event.target).checked})" /> Effect on</label>
      <p class="mute small">{{ fxDesc(f.kind) }}</p>
      @if (f.kind !== 'adjust') { <div class="field"><ve-slider label="Strength" [value]="(f.strength ?? 0.6) * 100" [min]="5" [max]="100" [def]="60" unit="%" (changed)="store.updateFx(f.id, {strength: $event / 100}, 'fxs')" /></div> }
      @if (f.kind === 'pulse' || f.kind === 'flash' || f.kind === 'bright') {
        <p class="mute small">{{ store.beatGrid() ? 'Follows the song: ' + Math.round(60 / store.beatGrid()!.period) + ' beats a minute.' : 'Add the song first: the beats come from the music.' }}</p>
      }
      @if (f.kind === 'adjust' && f.effect; as e) {
        <div class="field">
          <ve-slider label="Brightness" [value]="e.brightness" [min]="-0.6" [max]="0.6" [step]="0.01" [def]="0" [decimals]="2" (changed)="fxEff(f.id, {brightness: $event})" />
          <ve-slider label="Contrast" [value]="e.contrast" [min]="0.4" [max]="2" [step]="0.01" [def]="1" [decimals]="2" (changed)="fxEff(f.id, {contrast: $event})" />
          <ve-slider label="Colour" [value]="e.saturation" [min]="0" [max]="2.5" [step]="0.01" [def]="1" [decimals]="2" (changed)="fxEff(f.id, {saturation: $event})" />
          <ve-slider label="Hue" [value]="e.hue" [min]="-180" [max]="180" [def]="0" unit="°" (changed)="fxEff(f.id, {hue: $event})" />
          <ve-slider label="Blur" [value]="e.blur" [min]="0" [max]="20" [step]="0.5" [def]="0" [decimals]="1" (changed)="fxEff(f.id, {blur: $event})" />
        </div>
        <div class="row wrap">
          <label class="inl"><input type="checkbox" [checked]="e.grayscale" (change)="fxEff(f.id, {grayscale: $any($event.target).checked})" /> Black & white</label>
          <label class="inl"><input type="checkbox" [checked]="e.sepia" (change)="fxEff(f.id, {sepia: $any($event.target).checked})" /> Sepia</label>
          <label class="inl"><input type="checkbox" [checked]="e.vignette" (change)="fxEff(f.id, {vignette: $any($event.target).checked})" /> Dark corners</label>
        </div>
      }
      <div class="field"><label>From</label><input [value]="fmtT(f.start)" (change)="fxTime(f.id, 'start', $any($event.target).value)" aria-label="Start" /></div>
      <div class="field"><label>To</label><input [value]="fmtT(f.end)" (change)="fxTime(f.id, 'end', $any($event.target).value)" aria-label="End" /></div>
      <div class="row wrap">
        <button type="button" class="sm" (click)="store.updateFx(f.id, {start: 0, end: Math.max(store.songEnd(), f.end)})" title="Make it last the whole song">Whole song</button>
        <button type="button" class="sm danger" (click)="store.removeFx(f.id)">Remove effect</button>
      </div>
      <p class="mute small">Drag it on the Effects row of the timeline to move it; pull its ends to change how long it lasts.</p>
    } }
    @case ('brand') {
      <p class="mute small" style="margin-top:0">Saved for every project. Drag the logo on the player to place it anywhere; pull a corner to resize it.</p>
      <div class="field"><label>Logo picture</label>
        <div class="row"><button type="button" (click)="pickLogo()">{{ b().logoPath ? 'Change picture' : 'Choose picture' }}</button>
          @if (b().logoPath) { <button type="button" class="sm ghost danger" (click)="store.setBranding({logoPath: ''})" aria-label="Remove logo" title="Remove the logo picture">×</button> }
          <label class="inl small"><input type="checkbox" [checked]="b().showLogo" (change)="store.setBranding({showLogo: $any($event.target).checked})" /> Show</label></div></div>
      <div class="field"><label>Channel name</label>
        <div class="row"><input [value]="b().channelName" (input)="store.setBranding({channelName: $any($event.target).value})" placeholder="Your channel" aria-label="Channel name" />
          <label class="inl small"><input type="checkbox" [checked]="b().showChannel" (change)="store.setBranding({showChannel: $any($event.target).checked})" /> Show</label></div></div>
      <div class="field">
        <ve-slider label="Size" [value]="b().size" [min]="2" [max]="60" [def]="7" unit="%" (changed)="store.setBranding({size: $event})" />
        <ve-slider label="Opacity" [value]="b().opacity" [min]="0.1" [max]="1" [step]="0.05" [def]="0.85" [scale]="100" unit="%" (changed)="store.setBranding({opacity: $event})" />
      </div>
      @if (b().x != null) {
        <div class="field">
          <ve-slider label="Left / right" [value]="b().x ?? 50" [min]="2" [max]="98" [step]="0.5" [def]="50" unit="%" (changed)="store.setBranding({x: $event})" />
          <ve-slider label="Up / down" [value]="b().y ?? 50" [min]="2" [max]="98" [step]="0.5" [def]="50" unit="%" (changed)="store.setBranding({y: $event})" />
        </div>
      }
      <div class="field"><label>Snap to corner</label>
        <div class="seg">
          @for (c of corners; track c.v) { <button type="button" [class.on]="b().x == null && b().corner === c.v" (click)="store.setBranding({corner: c.v, x: null, y: null})" [title]="c.l">{{ c.s }}</button> }
        </div></div>
      <div class="field"><label>Copyright line</label>
        <div class="row"><input [value]="b().copyright" (input)="store.setBranding({copyright: $any($event.target).value})" placeholder="© Your Channel 2026" aria-label="Copyright line" />
        <label class="inl small"><input type="checkbox" [checked]="b().showCopyright" (change)="store.setBranding({showCopyright: $any($event.target).checked})" /> Show</label></div></div>
      <p class="mute small">A copyright line on the video is only a notice. It does not give you rights to music or clips you do not own.</p>
    }
    @case ('card') { @if (card(); as cd) {
      @if (tab() === 'text') {
        <div class="field"><label>Show</label><label class="inl"><input type="checkbox" [checked]="cd.c.enabled" (change)="setCard(cd.key, {enabled: $any($event.target).checked})" /> {{ cd.key === 'intro' ? 'Intro card at the start' : 'End card at the end' }}</label></div>
        <div class="field"><label>Title</label><input [value]="cd.c.title" (input)="setCard(cd.key, {title: $any($event.target).value})" [placeholder]="cd.key === 'intro' ? 'Song name' : 'Thanks for watching'" aria-label="Card title" /></div>
        <div class="field"><label>Subtitle</label><input [value]="cd.c.subtitle" (input)="setCard(cd.key, {subtitle: $any($event.target).value})" [placeholder]="cd.key === 'intro' ? 'Singer · music · lyrics' : 'Subscribe for more'" aria-label="Card subtitle" /></div>
        <div class="field">
          <ve-slider label="Length" [value]="cd.c.duration" [min]="1" [max]="15" [step]="0.5" [def]="cd.key === 'intro' ? 4 : 5" [decimals]="1" unit=" s" (changed)="setCard(cd.key, {duration: $event})" />
          <ve-slider label="Subtitle after" [value]="cd.c.subDelay" [min]="0" [max]="Math.max(0.5, cd.c.duration - 0.5)" [step]="0.1" [def]="0.6" [decimals]="1" unit=" s" (changed)="setCard(cd.key, {subDelay: $event})" />
          <ve-slider label="Darken picture" [value]="cd.c.dim" [min]="0" [max]="0.9" [step]="0.05" [def]="0.6" [scale]="100" unit="%" (changed)="setCard(cd.key, {dim: $event})" />
        </div>
        <div class="seg" style="margin:6px 0 10px">
          <button type="button" [class.on]="cd.which === 'style'" (click)="pickCardPart('t')">Title look</button>
          <button type="button" [class.on]="cd.which === 'subStyle'" (click)="pickCardPart('s')">Subtitle look</button>
        </div>
        <ve-style-editor [s]="cd.st" kind="title" part="text" (patch)="setCardStyle($event)" />
      } @else {
        <div class="seg" style="margin-bottom:10px">
          <button type="button" [class.on]="cd.which === 'style'" (click)="pickCardPart('t')">Title</button>
          <button type="button" [class.on]="cd.which === 'subStyle'" (click)="pickCardPart('s')">Subtitle</button>
        </div>
        <ve-style-editor [s]="cd.st" kind="title" part="anim" (patch)="setCardStyle($event)" />
      }
    } }
    @default {
      @if (tab() !== 'project' && selLine(); as l) {
        <div class="own">
          <span>Selected line:</span>
          <div class="seg">
            <button type="button" [class.on]="!l.style" (click)="lineOwn(l.id, false)" title="This line looks and moves like the rest of its track">Same as track</button>
            <button type="button" [class.on]="!!l.style" (click)="lineOwn(l.id, true)" title="This line gets its own look, animation and motion (e.g. for the chorus)">Own look</button>
          </div>
          @if (l.style && pickedLines().length > 1) {
            <button type="button" class="sm" (click)="copyLine(l.id)" title="Give the other Ctrl+clicked lines this line's look, animation and motion">Copy to {{ pickedLines().length - 1 }} selected line(s)</button>
          }
        </div>
        @if (l.style) { <p class="mute small" style="margin:0 0 8px">Changes below are for this line only.</p> }
      }
      @switch (tab()) {
        @case ('text') {
          <div class="trks">
            @for (tr of store.doc().lyricTracks; track tr.id) {
              <button type="button" class="tk" [class.on]="tr.id === curTrack().id" (click)="store.curTrack.set(tr.id)" [title]="'Edit the look of ' + tr.name">{{ tr.name }}</button>
            }
            <button type="button" class="tk add" (click)="store.addLyricTrack()" title="Add a lyric track with its own position, look and animation">+ Track</button>
          </div>
          <p class="mute small" style="margin-top:0">Settings for every line on <b>{{ curTrack().name }}</b>. Drag a lyric on the player to move its track; pull a corner to resize.</p>
          <ve-style-editor [s]="editStyle()" kind="lyrics" part="text" (patch)="setStyle($event)" />
        }
        @case ('anim') {
          <div class="trks">
            @for (tr of store.doc().lyricTracks; track tr.id) {
              <button type="button" class="tk" [class.on]="tr.id === curTrack().id" (click)="store.curTrack.set(tr.id)">{{ tr.name }}</button>
            }
          </div>
          <ve-style-editor [s]="editStyle()" kind="lyrics" part="anim" (patch)="setStyle($event)" />
          <div class="row wrap" style="margin-top:8px"><button type="button" class="sm" (click)="lookToAll()" title="Every lyric track gets this track's look, animation and motion (each keeps its place on screen)">Use for all tracks</button></div>
        }
        @case ('move') {
          <div class="trks">
            @for (tr of store.doc().lyricTracks; track tr.id) {
              <button type="button" class="tk" [class.on]="tr.id === curTrack().id" (click)="store.curTrack.set(tr.id)">{{ tr.name }}</button>
            }
          </div>
          <p class="mute small" style="margin-top:0">Motion for every line on <b>{{ curTrack().name }}</b>. Keyframe times count from the start of each line, so every line moves the same way.</p>
          <ve-tpl-shelf [kinds]="['motion']" hint="Set motion, then Save motion to use it again." />
          @if (selLine()?.motion) { <ve-motion-editor [item]="{ kind: 'line', id: selLine()!.id }" [inOut]="false" /> }
          @else { <ve-motion-editor [item]="{ kind: 'track', id: curTrack().id }" [inOut]="false" /> }
        }
        @case ('project') {
          <div class="sec">Video shape</div>
          <div class="seg">
            @for (a of aspects; track a.v) { <button type="button" [class.on]="store.doc().aspect === a.v" (click)="setAspect(a.v)" [title]="a.t">{{ a.l }}</button> }
          </div>
          <div class="sec">Author</div>
          <input [value]="store.doc().author ?? ''" (change)="setAuthor($any($event.target).value)" [placeholder]="(store.settingsAuthor() || 'Your name') + ' (from Settings › About)'" aria-label="Author of this project" />
          <p class="mute small">Written into the exported video with the song name and year (Settings › About can switch this off).</p>
          <div class="sec">Intro and end cards</div>
          @for (k of cardKeys; track k) {
            <div class="card">
              <label class="inl"><input type="checkbox" [checked]="store.doc().cards[k].enabled" (change)="setCard(k, {enabled: $any($event.target).checked})" /> <b>{{ k === 'intro' ? 'Intro card' : 'End card' }}</b></label>
              @if (store.doc().cards[k].enabled) {
                <input [value]="store.doc().cards[k].title" (input)="setCard(k, {title: $any($event.target).value})" [placeholder]="k === 'intro' ? 'Song name' : 'Thanks for watching'" aria-label="Card title" />
                <input [value]="store.doc().cards[k].subtitle" (input)="setCard(k, {subtitle: $any($event.target).value})" [placeholder]="k === 'intro' ? 'Singer · music · lyrics' : 'Subscribe for more'" aria-label="Card subtitle" />
                <button type="button" class="sm" (click)="editCard(k)" title="Font, colours, size and animation of this card">Edit look and animation</button>
              }
            </div>
          }
          <div class="field" style="margin-top:8px"><ve-slider label="Fade in/out" [value]="store.doc().globalFade" [min]="0" [max]="3" [step]="0.1" [def]="0" [decimals]="1" unit=" s" (changed)="setFade($event)" /></div>
          <p class="mute small">Fade in/out applies to the whole video, picture and sound. Cards appear on the full video, not on Shorts.</p>
          <div class="sec">Background</div>
          <label class="inl" title="Shown where no clip covers the picture: gaps, around picture-in-picture and see-through pictures"><input type="checkbox" [checked]="!!store.doc().background?.on" (change)="setBg({on: $any($event.target).checked})" /> Colour or pattern behind the clips</label>
          @if (store.doc().background?.on) {
            @let bg = store.doc().background!;
            <div class="seg" style="margin:6px 0">
              <button type="button" [class.on]="bg.kind === 'color'" (click)="setBg({kind: 'color'})">Colour</button>
              <button type="button" [class.on]="bg.kind === 'gradient'" (click)="setBg({kind: 'gradient'})">Gradient</button>
              <button type="button" [class.on]="bg.kind === 'pattern'" (click)="setBg({kind: 'pattern'})">Pattern</button></div>
            <div class="row"><input type="color" [value]="bg.color" (input)="setBg({color: $any($event.target).value})" aria-label="Colour" />
              @if (bg.kind !== 'color') { <input type="color" [value]="bg.color2" (input)="setBg({color2: $any($event.target).value})" aria-label="Second colour" /> }</div>
            @if (bg.kind === 'gradient') { <div class="field"><ve-slider label="Direction" [value]="bg.angle" [min]="0" [max]="360" [def]="135" unit="°" (changed)="setBg({angle: $event})" /></div> }
            @if (bg.kind === 'pattern') {
              <div class="seg" style="margin:6px 0;flex-wrap:wrap">@for (p of patterns; track p.v) { <button type="button" [class.on]="bg.pattern === p.v" (click)="setBg({pattern: p.v})">{{ p.l }}</button> }</div>
              <div class="field"><ve-slider label="Size" [value]="bg.scale" [min]="30" [max]="300" [def]="100" unit="%" (changed)="setBg({scale: $event})" /></div>
            }
          }
          <div class="sec">Music visualizer</div>
          <label class="inl"><input type="checkbox" [checked]="!!store.doc().visualizer" (change)="toggleVis($any($event.target).checked)" /> Bars or a wave that move with the music</label>
          @if (store.doc().visualizer; as v) {
            <div class="seg" style="margin:6px 0">
              <button type="button" [class.on]="v.style === 'bars'" (click)="setVis({style: 'bars'})">Bars</button>
              <button type="button" [class.on]="v.style === 'wave'" (click)="setVis({style: 'wave'})">Wave</button>
            </div>
            <div class="field"><label>Colour</label><input type="color" [value]="v.color" (input)="setVis({color: $any($event.target).value})" aria-label="Visualizer colour" /></div>
            @if (v.style === 'bars') { <div class="field"><ve-slider label="Bars" [value]="v.bars" [min]="8" [max]="128" [step]="1" [def]="48" (changed)="setVis({bars: $event})" /></div> }
            <div class="field"><ve-slider label="Width" [value]="v.w" [min]="5" [max]="100" [def]="80" unit="%" (changed)="setVis({w: $event})" /></div>
            <div class="field"><ve-slider label="Height" [value]="v.h" [min]="2" [max]="60" [def]="14" unit="%" (changed)="setVis({h: $event})" /></div>
            <div class="field"><ve-slider label="Left / right" [value]="v.x" [min]="0" [max]="100" [def]="50" unit="%" (changed)="setVis({x: $event})" /></div>
            <div class="field"><ve-slider label="Up / down" [value]="v.y" [min]="0" [max]="100" [def]="88" unit="%" (changed)="setVis({y: $event})" /></div>
            <div class="field"><ve-slider label="Opacity" [value]="v.opacity * 100" [min]="5" [max]="100" [def]="85" unit="%" (changed)="setVis({opacity: $event / 100})" /></div>
            <p class="mute small">It sits above the video and under the lyrics. The player shows the loudness; the exported video draws the real sound frequencies, so the bars move a little differently there.</p>
          }
          <div class="sec">Logo and channel name</div>
          <button type="button" (click)="store.selection.set({type: 'brand', id: 'brand'})" title="Logo picture, channel name, size, position and copyright line">Edit logo and channel name</button>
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
    .curve{width:100%;height:36px;background:var(--bg2);border-radius:6px;margin:6px 0}.curve polyline{fill:none;stroke:var(--ac);stroke-width:1.5;vector-effect:non-scaling-stroke}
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
    .own{display:flex;align-items:center;gap:8px;flex-wrap:wrap;background:var(--acbg);border-radius:8px;padding:6px 8px;margin-bottom:8px;font-size:12px}
    .trks{display:flex;flex-wrap:wrap;gap:4px;margin-bottom:8px}
    .tk{padding:3px 10px;font-size:12px;border-radius:99px}
    .tk.on{background:var(--acbg);border-color:var(--ac);color:var(--ac2)}
    .tk.add{border-style:dashed;color:var(--mute)}
    .line{border:1px solid var(--line);border-radius:8px;padding:8px;margin-bottom:8px;background:var(--bg2)}
    .lt{font-size:12px;margin-bottom:6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    textarea{font-size:15px}
    .note{background:var(--bg2);border:1px solid var(--line);border-radius:7px;padding:7px 9px;font-size:11.5px;color:var(--ink2);line-height:1.45;margin:6px 0}
    .note button{margin-top:6px;display:block}
    .fits{display:flex;gap:6px;margin-top:6px}
    .fitb{flex:1;display:flex;flex-direction:column;align-items:center;gap:4px;padding:6px 4px;font-size:11px}
    .fitb.on{background:var(--acbg);color:var(--ac2);border-color:var(--ac)}
    .fitb svg{display:block}
  `],
})
export class Inspector {
  dialogs = inject(Dialogs);
  store = inject(Store);
  f = fmt;
  fits: { v: Fit; l: string; t: string }[] = [
    { v: 'cover', l: 'Fill', t: 'Fill the screen (crops the edges)' },
    { v: 'contain', l: 'Whole', t: 'Show the whole picture with black bars' },
    { v: 'blur', l: 'Blurred sides', t: 'Show the whole picture over a blurred copy' },
  ];
  isSpot = isSpot;
  boxShapes = [
    { v: 0, l: 'Own', t: "The picture's own shape" }, { v: 16 / 9, l: '16:9', t: 'Wide box' }, { v: 9 / 16, l: '9:16', t: 'Tall box' },
    { v: 1, l: '1:1', t: 'Square box' }, { v: 4 / 5, l: '4:5', t: 'Portrait box' },
  ];
  /** picture shape (after crop and turn) */
  private picAr(c: Clip): number {
    const m = this.store.media(c.mediaId);
    const cr = c.crop && c.crop.on !== false ? c.crop : { l: 0, t: 0, r: 0, b: 0 };
    let a = ((m?.width || 16) * (1 - cr.l - cr.r)) / Math.max(1, (m?.height || 9) * (1 - cr.t - cr.b));
    if (c.rot === 90 || c.rot === 270) a = 1 / a;
    return a;
  }
  private frameAr(c: Clip): number { return c.pip && c.boxAr ? c.boxAr : ratioOf(this.store.doc().aspect); }
  sameShape(c: Clip) { return Math.abs(this.picAr(c) / this.frameAr(c) - 1) < 0.03; }
  /** little drawing for each fit button: the frame and where the picture goes */
  prev(c: Clip) {
    const fa = this.frameAr(c), pa = this.picAr(c);
    const fw = fa >= 1 ? 40 : Math.round(26 * fa), fh = fa >= 1 ? Math.round(40 / fa) : 26;
    const fitR = (cover: boolean) => {
      const k = cover ? Math.max(fw / pa, fh) : Math.min(fw / pa, fh);
      const w = pa * k, h = k;
      return { x: (fw - w) / 2, y: (fh - h) / 2, w, h };
    };
    return { fw, fh, cover: fitR(true), whole: fitR(false) };
  }
  speeds = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];
  trans = TRANSITIONS;
  tgroups = TGROUPS;
  tid = (k?: string) => (k ? transId(k) : '');
  cardKeys: ('intro' | 'outro')[] = ['intro', 'outro'];
  corners: { v: Corner; l: string; s: string }[] = [{ v: 'tl', l: 'Top left', s: '↖' }, { v: 'tr', l: 'Top right', s: '↗' }, { v: 'bl', l: 'Bottom left', s: '↙' }, { v: 'br', l: 'Bottom right', s: '↘' }];
  readonly Math = Math;
  enters = ENTER_ANIMS;
  tab = signal<Tab>('text');
  def = defaultEffect;

  c = computed(() => this.store.selectedClip());
  t = computed(() => this.store.selectedTitle());
  media = computed(() => { const c = this.c(); return c ? this.store.media(c.mediaId) : undefined; });
  curves = SPEED_CURVES;
  patterns = PATTERNS;
  setCurve(c: Clip, id: string) {
    const k = SPEED_CURVES.find((x) => x.id === id);
    this.store.setClip(c.id, k ? { curve: structuredClone(k.pts), curveName: k.id } : { curve: null, curveName: '' });
  }
  curvePts(c: Clip) {
    const p = c.curve ?? []; const mx = Math.max(...p.map((x) => x[1]), 1);
    return p.map(([x, y]) => `${(x * 100).toFixed(1)},${(29 - (y / mx) * 27).toFixed(1)}`).join(' ');
  }
  setEcho(c: Clip, k: string) { this.store.setClip(c.id, { echo: k ? { kind: k as 'room', mix: c.echo?.mix ?? 40 } : null }); }
  setAuthor(v: string) { this.store.update((d) => { d.author = v.trim() || undefined; }); }
  setBg(p: Partial<Background>) { this.store.update((d) => { d.background = { ...(d.background ?? defaultBackground()), ...p }; }, 'bg' + Object.keys(p).join()); }
  kind = computed(() => { const c = this.c(); if (c && this.store.track(c.track)?.kind === 'audio') return 'audio'; return this.media()?.kind ?? 'video'; });
  curTrack = computed(() => trackOf(this.store.doc(), this.store.curTrackId()));
  titleLines = computed(() => (this.t()?.text ?? '').split('|').map((x) => x.trim()));
  card = computed(() => {
    const s = this.store.selection();
    if (s?.type !== 'card') return null;
    const [k, w] = s.id.split(':') as ['intro' | 'outro', string];
    const c = this.store.doc().cards[k];
    if (!c) return null;
    const which: 'style' | 'subStyle' = w === 's' ? 'subStyle' : 'style';
    return { key: k, c, which, st: c[which] };
  });
  b = computed(() => this.store.branding());
  mode = computed<'clip' | 'title' | 'lyrics' | 'brand' | 'card' | 'fx'>(() => {
    const s = this.store.selection();
    if (s?.type === 'fx' && this.fxItem()) return 'fx';
    return this.c() ? 'clip' : this.t() ? 'title' : s?.type === 'brand' ? 'brand' : s?.type === 'card' ? 'card' : 'lyrics';
  });
  tabs = computed<{ id: Tab; l: string; icon: string }[]>(() => {
    const m = this.mode();
    if (m === 'clip') {
      const k = this.kind();
      if (k === 'audio') return [{ id: 'audio', l: 'Audio', icon: 'audio' }, { id: 'speed', l: 'Speed', icon: 'speed' }, { id: 'video', l: 'Basic', icon: 'details' }];
      const out: { id: Tab; l: string; icon: string }[] = [{ id: 'video', l: 'Video', icon: 'video' }];
      if (k === 'video') out.push({ id: 'speed', l: 'Speed', icon: 'speed' });
      out.push({ id: 'adjust', l: 'Adjust', icon: 'adjust' }, { id: 'cut', l: 'Cut out', icon: 'crop' }, { id: 'anim', l: 'Transition', icon: 'transition' }, { id: 'move', l: 'Motion', icon: 'move' });
      if (k === 'video') out.push({ id: 'audio', l: 'Audio', icon: 'audio' });
      return out;
    }
    if (m === 'title') return [{ id: 'text', l: 'Text', icon: 'text' }, { id: 'anim', l: 'Animation', icon: 'anim' }, { id: 'move', l: 'Motion', icon: 'move' }];
    if (m === 'card') return [{ id: 'text', l: 'Text', icon: 'text' }, { id: 'anim', l: 'Animation', icon: 'anim' }];
    if (m === 'brand') return [{ id: 'text', l: 'Logo', icon: 'image' }];
    if (m === 'fx') return [{ id: 'text', l: 'Effect', icon: 'sparkle' }];
    return [{ id: 'text', l: 'Lyrics text', icon: 'text' }, { id: 'anim', l: 'Animation', icon: 'anim' }, { id: 'move', l: 'Motion', icon: 'move' }, { id: 'project', l: 'Project', icon: 'details' }];
  });
  headTitle = computed(() => {
    const m = this.mode();
    if (m === 'clip') return this.media()?.name ?? 'Clip';
    if (m === 'title') return this.t()!.kind === 'sticker' ? 'Sticker' : 'Text: ' + this.t()!.text;
    if (m === 'brand') return 'Logo and channel name';
    if (m === 'fx') return 'Effect: ' + (fxDef(this.fxItem()!.kind)?.name ?? '');
    if (m === 'card') return this.card()?.key === 'outro' ? 'End card' : 'Intro card';
    return 'Lyrics and project';
  });
  headIcon = computed(() => (this.mode() === 'clip' ? (this.kind() === 'audio' ? 'audio' : this.kind() === 'image' ? 'image' : 'video') : this.mode() === 'title' || this.mode() === 'card' ? 'text' : this.mode() === 'brand' ? 'image' : 'lyrics'));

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
    const tr = this.curTrack(), keep = tr.style;
    this.store.update((d) => {
      const t = d.lyricTracks.find((x) => x.id === tr.id);
      if (t) t.style = { ...structuredClone(st), y: keep.y, x: keep.x, size: keep.size, showSub: keep.showSub, subFont: keep.subFont, box: null };
    });
    this.store.notify(tr.name + ' now uses this look');
  }
  maskShapes = MASK_SHAPES; blends = BLENDS;
  fxItem = computed(() => { const s = this.store.selection(); return s?.type === 'fx' ? (this.store.doc().fx ?? []).find((f) => f.id === s.id) ?? null : null; });
  fxDesc(k: string) { return fxDef(k)?.desc ?? ''; }
  fxEff(id: string, p: Partial<Effect>) { const f = this.fxItem(); if (f?.effect) this.store.updateFx(id, { effect: { ...f.effect, ...p } }, 'fxe' + Object.keys(p)[0]); }
  fmtT(t: number) { const m = Math.floor(t / 60), s = t - m * 60; return `${m}:${s.toFixed(2).padStart(5, '0')}`; }
  fxTime(id: string, k: 'start' | 'end', v: string) {
    const x = parseT(v); const f = this.fxItem(); if (x == null || !f) return;
    if (k === 'start') this.store.updateFx(id, { start: Math.max(0, Math.min(x, f.end - 0.2)) }); else this.store.updateFx(id, { end: Math.max(x, f.start + 0.2) });
  }
  private editC(fn: (x: Clip) => void, key?: string) { const c = this.c(); if (c) this.store.update((d) => { const x = d.clips.find((y) => y.id === c.id); if (x) fn(x); }, key); }
  setC(p: Partial<Clip>) { this.editC((x) => Object.assign(x, p)); }
  setCrop(p: Partial<Crop>) { this.editC((x) => { x.crop = { l: 0, t: 0, r: 0, b: 0, on: true, ...x.crop, ...p }; }, 'crop' + Object.keys(p)[0]); }
  toggleMask(on: boolean) { this.editC((x) => { x.mask = x.mask ? { ...x.mask, on } : on ? defaultMask() : null; }); }
  setMask(p: Partial<Mask>) { this.editC((x) => { if (x.mask) Object.assign(x.mask, p); }, 'mask' + Object.keys(p)[0]); }
  toggleKey(on: boolean) { this.editC((x) => { x.key = x.key ? { ...x.key, on } : on ? defaultChroma() : null; }); }
  setKey(p: Partial<Chroma>) { this.editC((x) => { if (x.key) Object.assign(x.key, p); }, 'key' + Object.keys(p)[0]); }
  setBlend(p: { mode?: Blend; on?: boolean }) { this.editC((x) => { x.blend = { mode: 'screen', on: true, ...x.blend, ...p }; }); }
  blendDesc(c: Clip) { return BLENDS.find((b) => b.id === (c.blend?.mode ?? 'normal'))?.desc; }
  async applyGrade(id: string, scope: 'all' | 'track' | 'picked') {
    const c = this.store.clip(id); if (!c) return;
    const ids = this.store.gradeTargets(id, scope).filter((x) => x !== id);
    if (!ids.length) { this.store.notify(scope === 'picked' ? 'Ctrl+click other clips on the timeline first.' : 'There are no other clips to grade.'); return; }
    if (scope !== 'picked' && !(await this.dialogs.confirm('Use this grade on ' + ids.length + ' clip(s)?', `Their filter, adjustments and darkness are replaced with this clip's. Ctrl+Z undoes it.`, 'Apply grade', false))) return;
    const n = this.store.setGrade(ids, { effect: c.effect, darkness: c.darkness ?? 0 });
    this.store.notify(`Grade put on ${n} clip(s)`);
  }
  pasteGrade() {
    const g = this.store.gradeClip(), s = this.store.selectedClip(); if (!g || !s) return;
    const ids = [s.id, ...this.store.picked().filter((p) => p.type === 'clip').map((p) => p.id)];
    const n = this.store.setGrade([...new Set(ids)], g);
    this.store.notify(`Grade pasted on ${n} clip(s)`);
  }
  /** the lyric line selected on the timeline or player, if any */
  selLine = computed(() => { const s = this.store.selection(); return s?.type === 'lyric' ? this.store.doc().lyrics.find((l) => l.id === s.id) ?? null : null; });
  editStyle = computed(() => this.selLine()?.style ?? this.curTrack().style);
  setStyle(p: Partial<LyricStyle>) {
    const l = this.selLine();
    if (l?.style) this.store.setLineStyle(l.id, p); else this.store.setTrackStyle(this.curTrack().id, p);
  }
  pickedLines() { return this.store.picked().filter((p) => p.type === 'lyric').map((p) => p.id); }
  lineOwn(id: string, own: boolean) { this.store.setLineOwn(id, own); }
  copyLine(id: string) { const ids = this.pickedLines(); this.store.copyLineLook(id, ids); this.store.notify(`Copied to ${ids.length - 1} line(s)`); }
  async lookToAll() {
    const tr = this.curTrack();
    if (this.store.doc().lyricTracks.length < 2) { this.store.notify('There is only one lyric track.'); return; }
    if (!(await this.dialogs.confirm('Use for all tracks?', `Every lyric track gets the look, animation and motion of ${tr.name}. Each keeps its place on the screen. Lines with their own look keep theirs.`, 'Use for all tracks', false))) return;
    this.store.trackLookToAll(tr.id);
  }
  editCard(k: 'intro' | 'outro') { this.store.selection.set({ type: 'card', id: k + ':t' }); }
  pickCardPart(w: 't' | 's') { const cd = this.card(); if (cd) this.store.selection.set({ type: 'card', id: cd.key + ':' + w }); }
  toggleVis(on: boolean) { this.store.update((d) => { d.visualizer = on ? defaultVisualizer() : null; }); }
  setVis(p: Partial<Visualizer>) { this.store.update((d) => { if (d.visualizer) Object.assign(d.visualizer, p); }, 'vis' + Object.keys(p)[0]); }
  setCardStyle(p: Partial<LyricStyle>) {
    const cd = this.card(); if (!cd) return;
    this.store.update((d) => { Object.assign(d.cards[cd.key][cd.which], p); }, 'cst' + cd.key + cd.which + Object.keys(p).join());
  }
  setCard(k: 'intro' | 'outro', p: Partial<{ enabled: boolean; title: string; subtitle: string; duration: number; subDelay: number; dim: number }>) {
    this.store.update((d) => { Object.assign(d.cards[k], p); }, 'card' + k + Object.keys(p).join());
  }
  setFade(v: number) { this.store.update((d) => { d.globalFade = v; }, 'gf'); }
  aspects = ASPECTS;
  async setAspect(v: Aspect) {
    const d0 = this.store.doc();
    if (d0.aspect === v) return;
    const busy = d0.clips.length + d0.titles.length + d0.lyrics.length > 0;
    if (busy && !(await this.store.warn.confirm('warnAspect', `Change the shape to ${v}?`, 'Pictures are cropped or fitted again, and text and stickers move to fit the new shape. Ctrl+Z goes back.', 'Change shape', false))) return;
    this.store.update((d) => { d.aspect = v; });
  }
  async pickLogo() { const p = await Api.pickImage(); if (p) this.store.setBranding({ logoPath: p }); }
}
