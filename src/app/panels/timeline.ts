import { Dialogs } from '../ui/dialog';
import { Component, ElementRef, HostListener, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { PickBase, Store } from '../core/store';
import { MenuItem, Menus } from '../ui/menu';
import { Templates, kindName } from '../core/templates';
import { Engine } from '../core/engine';
import { Clip, Lyric, Short, Title, trackOf } from '../core/models';
import { Api } from '../core/tauri';
import { Wave } from '../ui/ui';
import { Icon } from '../ui/icons';
import { effEnd } from '../core/lyrics';
import { TransPicker } from './transition-picker';
import { Settings } from '../core/settings';
import { Fx, fxDef } from '../core/effects';
import { transDef } from '../core/transitions';

const HD = 200; // header column width

type Drag =
  | { kind: 'clip'; mode: 'move' | 'l' | 'r'; id: string; x0: number; start0: number; len0: number; moved: boolean; track0: string }
  | { kind: 'lyric'; mode: 'move' | 'l' | 'r'; id: string; x0: number; start0: number; end0: number; hadEnd: boolean; words0: (number | null)[] | null; segs0: (number | null)[] | null }
  | { kind: 'seg'; id: string; seg: number; x0: number; t0: number }
  | { kind: 'range'; id: string; t0: number }
  | { kind: 'vol'; id: string; i: number; lane: DOMRect; start: number }
  | { kind: 'multi'; x0: number; base: PickBase; room: [number, number]; moved: boolean }
  | { kind: 'box'; x0: number; y0: number; add: boolean; keep: { type: 'clip' | 'title' | 'lyric' | 'fx'; id: string }[] }
  | { kind: 'row'; id: string; y0: number; moved: boolean }
  | { kind: 'short'; mode: 'move' | 'l' | 'r'; id: string; x0: number; start0: number; end0: number }
  | { kind: 'fx'; mode: 'move' | 'l' | 'r'; id: string; x0: number; start0: number; end0: number }
  | { kind: 'title'; mode: 'move' | 'l' | 'r'; id: string; x0: number; start0: number; end0: number }
  | { kind: 'ruler' }
  | { kind: 'marker'; id: string; x0: number; t0: number; moved: boolean }
  | { kind: 'fade'; id: string; side: 'in' | 'out'; x0: number; v0: number };

@Component({
  selector: 've-timeline',
  imports: [Wave, Icon, TransPicker],
  template: `
  <div class="bar">
    <button class="ib" (click)="store.splitAtPlayhead() || store.notify('Move the playhead over a clip first.')" title="Split at playhead (S)" aria-label="Split"><ve-icon name="split" /></button>
    <button class="ib" [disabled]="!store.selection()" (click)="del()" title="Delete (Del)" aria-label="Delete"><ve-icon name="trash" /></button>
    <button class="ib" [disabled]="!store.selectedClip() && !store.selectedTitle()" (click)="dup()" title="Duplicate (Ctrl+D)" aria-label="Duplicate"><ve-icon name="copy" /></button>
    <button class="ib" [class.on]="store.selectedClip()?.loop" [disabled]="!canLoop()" (click)="toggleLoop()" title="Repeat clip (L)" aria-label="Repeat clip"><ve-icon name="loop" /></button>
    @if (range()) {
      <span class="div"></span>
      <button class="sm danger" (click)="store.cutRange()" title="Remove the picked part of the music and close the gap (Delete)">Cut part</button>
      <button class="sm" (click)="store.cutRange(true)" title="Copy the picked part (Ctrl+C). Paste with Ctrl+V at the playhead.">Copy part</button>
      <button class="sm ghost" (click)="store.range.set(null)" title="Clear the picked part (Esc)">×</button>
    }
    <span class="div"></span>
    <button class="ib" [class.on]="settings.voiceShow()" (click)="settings.setVoiceShow(!settings.voiceShow())" title="Voice: shade where someone sings on the music, and snap lyric lines to where singing starts ([ and ] jump there)" aria-label="Voice shading"><ve-icon name="mic" /></button>
    <button class="ib" [class.on]="settings.beatShow()" (click)="settings.setBeatShow(!settings.beatShow())" [title]="'Beats: marks on the ruler, and snap cuts and transitions to the beat' + (bpm() ? ' (' + bpm() + ' BPM)' : '')" aria-label="Beat marks"><ve-icon name="beat" /></button>
    <button class="ib" [class.on]="store.moveWithSong()" (click)="store.moveWithSong.set(!store.moveWithSong())" title="Lyrics follow cuts: when you cut or paste music, lyrics, text and Shorts after that point move with the song" aria-label="Lyrics follow cuts"><ve-icon name="lyrics" /></button>
    <button class="ib" [class.on]="store.snapOn()" (click)="store.snapOn.set(!store.snapOn())" title="Snap to edges and playhead" aria-label="Snap"><ve-icon name="magnet" /></button>
    <button class="ib mkb" (click)="addMarker()" (contextmenu)="markersMenu($event)" title="Add a marker with a note at the playhead (M). Right-click: list of markers, YouTube chapters" aria-label="Add marker">◆</button>
    <button class="ib txt" [class.on]="settings.flag('clipsStop')" (click)="settings.setFlag('clipsStop', !settings.flag('clipsStop'))" title="Clips stop at each other: moving or trimming stops at the next clip, no overlap (hold Alt to pass through)" aria-label="Clips stop at each other">⇤|</button>
    <button class="sm ghost" (click)="viewMenu($event)" title="Fold rows away, Lyrics focus, saved views">👁 View</button>
    <button class="sm ghost" (click)="store.addTrack('video')" title="Add a video track">+ Video track</button>
    <button class="sm ghost" (click)="store.addTrack('audio')" title="Add an audio track">+ Audio track</button>
    <span class="sp"></span>
    <span class="tc">{{ clock(store.time()) }}</span>
    <span class="div"></span>
    <button class="ib" (click)="zoomBy(1/1.4)" title="Zoom out (Ctrl+scroll)" aria-label="Zoom out"><ve-icon name="zoomOut" /></button>
    <input type="range" min="0" max="100" [value]="zoomPos()" (input)="setZoomPos(+$any($event.target).value)" aria-label="Timeline zoom" style="width:110px"/>
    <button class="ib" (click)="zoomBy(1.4)" title="Zoom in (Ctrl+scroll)" aria-label="Zoom in"><ve-icon name="zoomIn" /></button>
    <button class="ib" (click)="fit()" title="Zoom to fit the whole project (Shift+Z)" aria-label="Fit"><ve-icon name="fit" /></button>
    <button class="ib txt" [disabled]="!store.selection()" (click)="zoomSel()" title="Zoom to the selection (Z)" aria-label="Zoom to selection">⤢</button>
  </div>
  <div class="body" #body (wheel)="onWheel($event)" (pointerdown)="store.focusArea.set('timeline')">
    <div class="inner" [style.width.px]="HD + laneW()">
      <div class="tr ruler">
        <div class="hd"></div>
        <div class="lane" (pointerdown)="rulerDown($event)">
          @for (tk of ticks(); track tk.t) { <span class="tick" [style.left.px]="tk.t*pps()"><b>{{ tk.label }}</b></span> }
          @if (settings.beatShow()) { @for (b of beatsShown(); track $index) { <i class="beat" [style.left.px]="b * pps()"></i> } }
          @for (m of store.doc().markers ?? []; track m.id) {
            <i class="mk" [style.left.px]="m.t * pps()" [style.--mc]="m.color" (pointerdown)="markerDown($event, m.id, m.t)" (dblclick)="editMarker(m.id)" (contextmenu)="markerMenu($event, m.id)"
               [title]="(m.note || 'Marker') + ' · click: go there · drag: move · double-click: note · right-click: more'"><span>{{ m.note }}</span></i>
          }
        </div>
      </div>
      <div class="tr shorts" [class.fold]="store.isHidden('shorts')">
        <div class="hd" (contextmenu)="rowMenu($event, 'shorts')"><button class="ib s eye" [class.on]="store.isHidden('shorts')" (pointerdown)="$event.stopPropagation()" (click)="$event.stopPropagation(); store.toggleHidden('shorts')" [title]="store.isHidden('shorts') ? 'Show this row' : 'Fold this row away for now (it still plays and exports)'" aria-label="Show or fold row">{{ store.isHidden('shorts') ? '◌' : '👁' }}</button><ve-icon name="shorts" [size]="13" /> <span class="nm">Shorts</span></div>
        <div class="lane" (pointerdown)="laneDown($event)" (contextmenu)="laneMenu($event)">
          @for (s of store.doc().shorts; track s.id) {
            <div class="blk short" [class.sel]="isSel('short', s.id)" [class.act]="store.activeShort() === s.id"
                 [style.left.px]="s.start*pps()" [style.width.px]="(s.end-s.start)*pps()" (pointerdown)="shortDown($event, s)">
              <i class="h l"></i>{{ s.name }}<i class="h r"></i>
            </div>
          }
        </div>
      </div>
      <div class="tr ttl" [class.fold]="store.isHidden('text')">
        <div class="hd" (contextmenu)="rowMenu($event, 'text')"><button class="ib s eye" [class.on]="store.isHidden('text')" (pointerdown)="$event.stopPropagation()" (click)="$event.stopPropagation(); store.toggleHidden('text')" [title]="store.isHidden('text') ? 'Show this row' : 'Fold this row away for now (it still plays and exports)'" aria-label="Show or fold row">{{ store.isHidden('text') ? '◌' : '👁' }}</button><ve-icon name="text" [size]="13" /> <span class="nm">Text</span>
          <button class="ib s lk" [class.on]="store.doc().textLocked" (click)="store.toggleLock('text')" [title]="store.doc().textLocked ? 'Unlock the Text row' : 'Lock the Text row: its texts cannot be changed'" aria-label="Lock Text row"><ve-icon [name]="store.doc().textLocked ? 'lock' : 'unlock'" [size]="13" /></button></div>
        <div class="lane" (pointerdown)="laneDown($event)" (contextmenu)="laneMenu($event)">
          @for (t of store.doc().titles; track t.id) {
            <div class="blk title" [attr.data-pick]="'title:' + t.id" (contextmenu)="itemMenu($event, 'title', t.id)" [class.stk]="t.kind === 'sticker'" [class.sel]="isSel('title', t.id)" [style.left.px]="t.start*pps()"
                 [style.width.px]="Math.max(8, (t.end-t.start)*pps())" (pointerdown)="titleDown($event, t)" [title]="t.text">
              <i class="h l"></i><span>{{ t.text }}</span><i class="h r"></i>
              @for (k of t.keys ?? []; track $index) { <i class="kf" [style.left.px]="k.t * pps()" (pointerdown)="keyDown($event, t.start + k.t)" title="Keyframe · click to go there"></i> }
            </div>
          }
        </div>
      </div>
      @for (lt of store.doc().lyricTracks; track lt.id; let li = $index) {
        <div class="tr lyr" [attr.data-ltrack]="lt.id" [attr.data-row]="lt.id" [class.cur]="lt.id === store.curTrackId()" [class.fold]="store.isHidden(lt.id)" [class.rowdrag]="rowDrag() === lt.id">
          <div class="hd" (click)="store.curTrack.set(lt.id)" (pointerdown)="hdDown($event, lt.id)" (contextmenu)="rowMenu($event, lt.id)" [title]="lt.name + ': click to edit its look on the right. Drag to move up or down.'"><button class="ib s eye" [class.on]="store.isHidden(lt.id)" (pointerdown)="$event.stopPropagation()" (click)="$event.stopPropagation(); store.toggleHidden(lt.id)" [title]="store.isHidden(lt.id) ? 'Show this row' : 'Fold this row away for now (it still plays and exports)'" aria-label="Show or fold row">{{ store.isHidden(lt.id) ? '◌' : '👁' }}</button><ve-icon name="lyrics" [size]="13" /> <span class="nm">{{ lt.name }}</span>
            <button class="ib s lk" [class.on]="lt.locked" (click)="$event.stopPropagation(); store.toggleLock(lt.id)" [title]="lt.locked ? 'Unlock ' + lt.name : 'Lock ' + lt.name + ': its lines and look cannot be changed'" [attr.aria-label]="'Lock ' + lt.name"><ve-icon [name]="lt.locked ? 'lock' : 'unlock'" [size]="13" /></button></div>
          <div class="lane" (pointerdown)="laneDown($event)" (contextmenu)="laneMenu($event)">
            @for (l of lyricsOn(lt.id); track l.id) {
              <div class="blk lyric" [attr.data-pick]="'lyric:' + l.id" (contextmenu)="itemMenu($event, 'lyric', l.id)" [class.l2]="li % 2 === 1" [class.sel]="isSel('lyric', l.id)" [style.left.px]="l.start!*pps()"
                   [style.width.px]="Math.max(8, (lEnd(l)-l.start!)*pps())" (pointerdown)="lyricDown($event, l)" [title]="l.text">
                <i class="h l"></i><span>{{ l.text }}</span><i class="h r"></i>
                @for (sg of segTicks(l); track sg.i) {
                  <b class="sgt" [style.left.px]="(sg.t - l.start!) * pps()" (pointerdown)="segDown($event, l, sg.i, sg.t)" [title]="'Line ' + (sg.i + 1) + ' appears here. Drag to change.'"></b>
                }
              </div>
            }
          </div>
        </div>
      }
      <div class="tr fxr" [class.locked]="store.doc().fxLocked" [class.fold]="store.isHidden('fx')">
        <div class="hd" (contextmenu)="rowMenu($event, 'fx')"><button class="ib s eye" [class.on]="store.isHidden('fx')" (pointerdown)="$event.stopPropagation()" (click)="$event.stopPropagation(); store.toggleHidden('fx')" [title]="store.isHidden('fx') ? 'Show this row' : 'Fold this row away for now (it still plays and exports)'" aria-label="Show or fold row">{{ store.isHidden('fx') ? '◌' : '👁' }}</button><ve-icon name="sparkle" [size]="13" /> <span class="nm">Effects</span>
          <button class="ib s lk" [class.on]="store.doc().fxLocked" (click)="store.toggleLock('fx')" [title]="store.doc().fxLocked ? 'Unlock the Effects row' : 'Lock the Effects row'" aria-label="Lock Effects row"><ve-icon [name]="store.doc().fxLocked ? 'lock' : 'unlock'" [size]="13" /></button></div>
        <div class="lane" (pointerdown)="laneDown($event)" (contextmenu)="laneMenu($event)">
          @for (f of store.doc().fx ?? []; track f.id) {
            <div class="blk fxb" [attr.data-pick]="'fx:' + f.id" (contextmenu)="itemMenu($event, 'fx', f.id)" [class.off]="f.on === false" [class.sel]="isSel('fx', f.id)" [style.left.px]="f.start*pps()" [style.width.px]="Math.max(8, (f.end-f.start)*pps())" (pointerdown)="fxDown($event, f)" [title]="fxName(f.kind) + (f.on === false ? ' (off)' : '')">
              <i class="h l"></i><span>✦ {{ fxName(f.kind) }}</span><i class="h r"></i>
            </div>
          }
        </div>
      </div>
      @for (t of store.doc().tracks; track t.id) {
        <div class="tr trk" [class.locked]="t.locked" [class.aud]="t.kind==='audio'" [class.big]="t.kind==='audio' && store.selectedClip()?.track === t.id && !store.isHidden(t.id)" [attr.data-track]="t.id" [attr.data-row]="t.id" [class.fold]="store.isHidden(t.id)" [class.rowdrag]="rowDrag() === t.id">
          <div class="hd" (pointerdown)="hdDown($event, t.id)" (contextmenu)="rowMenu($event, t.id)" title="Drag to move this track up or down"><button class="ib s eye" [class.on]="store.isHidden(t.id)" (pointerdown)="$event.stopPropagation()" (click)="$event.stopPropagation(); store.toggleHidden(t.id)" [title]="store.isHidden(t.id) ? 'Show this row' : 'Fold this row away for now (it still plays and exports)'" aria-label="Show or fold row">{{ store.isHidden(t.id) ? '◌' : '👁' }}</button>
            <ve-icon [name]="t.kind === 'audio' ? 'audio' : 'video'" [size]="13" />
            <span class="nm">{{ t.name }}</span>
            <button class="ib s lk" [class.on]="t.locked" (click)="store.toggleLock(t.id)" [title]="t.locked ? 'Unlock ' + t.name : 'Lock ' + t.name + ': its clips cannot be moved, trimmed, cut or deleted'" [attr.aria-label]="'Lock ' + t.name"><ve-icon [name]="t.locked ? 'lock' : 'unlock'" [size]="13" /></button>
            <button class="ib s" [class.on]="t.muted" (click)="store.setTrack(t.id, {muted: !t.muted})" [title]="t.muted ? 'Unmute track' : 'Mute track sound'" [attr.aria-label]="'Mute ' + t.name"><ve-icon [name]="t.muted ? 'mute' : 'volume'" [size]="13" /></button>
            <button class="ib s" (click)="store.rippleTrack(t.id)" title="Close gaps on this track" [attr.aria-label]="'Close gaps on ' + t.name"><ve-icon name="gap" [size]="13" /></button>
            <button class="ib s" (click)="store.removeTrack(t.id)" title="Remove this track (asks first if it has clips)" [attr.aria-label]="'Remove ' + t.name"><ve-icon name="close" [size]="13" /></button>
          </div>
          <div class="lane" [attr.data-track]="t.id" [class.dropok]="dropTrack() === t.id" (dragover)="$event.preventDefault()" (drop)="drop($event, t.id)" (pointerdown)="laneDown($event)" (contextmenu)="laneMenu($event)">
            @if (dropTrack() === t.id && dropAt() !== null) { <i class="dropmark" [style.left.px]="dropAt()! * pps()"></i> }
            @for (c of clipsOf(t.id); track c.id) {
              <div class="clip" [attr.data-pick]="'clip:' + c.id" (contextmenu)="itemMenu($event, 'clip', c.id)" [class.sel]="isSel('clip', c.id)" [class.audio]="t.kind==='audio'"
                   [style.left.px]="c.start*pps()" [style.width.px]="c.length*pps()"
                   [style.background-image]="thumbOf(c)" (pointerdown)="clipDown($event, c)" [title]="nameOf(c)">
                @if (t.kind==='audio' || c.audioOn) {
                  @if (settings.voiceShow()) { @for (v of voiceOf(c); track $index) { <i class="vsh" [style.left.px]="v[0] * pps()" [style.width.px]="(v[1] - v[0]) * pps()" title="Singing (found from the song)"></i> } }
                  <canvas class="wv" [wave]="peaksOf(c)" [inPoint]="c.inPoint" [region]="c.region" [lead]="c.lead" [length]="c.length" [speed]="c.speed" [pps]="pps()" [version]="store.peaksVersion()"></canvas>
                }
                @if (range()?.clipId === c.id) {
                  <span class="rng" [style.left.px]="(rangeA() - c.start) * pps()" [style.width.px]="Math.max(1, (rangeB() - rangeA()) * pps())"></span>
                }
                @if (t.kind === 'audio' && isSel('clip', c.id)) {
                  <svg class="vol" [attr.width]="c.length * pps()" height="100%" (dblclick)="volAdd($event, c)" (pointerdown)="volLaneDown($event, c)">
                    <polyline [attr.points]="volLine(c)" fill="none" stroke="#ffd54a" stroke-width="1.5" />
                    @for (p of c.volPts ?? []; track $index; let i = $index) {
                      <circle [attr.cx]="p.t * pps()" [attr.cy]="volY(p.v)" r="5" class="vp" (pointerdown)="volDown($event, c, i)" (contextmenu)="volDel($event, c, i)"><title>{{ (p.v * 100).toFixed(0) }}% · drag to change, right-click to remove</title></circle>
                    }
                  </svg>
                }
                @for (k of c.keys ?? []; track $index) { <i class="kf" [style.left.px]="k.t * pps()" (pointerdown)="keyDown($event, c.start + k.t)" title="Keyframe · click to go there"></i> }
                @if (isSel('clip', c.id) && c.length * pps() > 24) {
                  @if (c.fadeIn > 0.01 || c.fadeOut > 0.01) {
                    <svg class="fades" [attr.width]="c.length * pps()" height="100%" preserveAspectRatio="none" viewBox="0 0 100 100" aria-hidden="true">
                      <path [attr.d]="fadeShape(c)" />
                    </svg>
                  }
                  <i class="fh in" [style.left.px]="c.fadeIn * pps()" (pointerdown)="fadeDown($event, c.id, 'in', c.fadeIn)" [title]="'Fade in ' + c.fadeIn.toFixed(1) + ' s · drag'"></i>
                  <i class="fh out" [style.right.px]="c.fadeOut * pps()" (pointerdown)="fadeDown($event, c.id, 'out', c.fadeOut)" [title]="'Fade out ' + c.fadeOut.toFixed(1) + ' s · drag'"></i>
                }
                @if (c.transitionIn) { <span class="tin" [style.width.px]="Math.max(10, c.transitionIn.duration*pps())" title="Transition in: {{c.transitionIn.kind}}"></span> }
                <span class="lbl">@if (c.reverse) { <b class="bdg">◀◀</b> }@if (c.freeze) { <b class="bdg">❚❚</b> }@if (c.curve) { <b class="bdg">∿</b> }@if (c.speed !== 1) { <b class="bdg">{{ c.speed }}×</b> }@if (c.loop) { <b class="bdg">⟳</b> }{{ nameOf(c) }}@if (missing(c)) { <b class="miss"> ⚠ missing</b> }</span>
                <i class="h l"></i><i class="h r"></i>
              </div>
            }
            @if (t.kind === 'video') {
              @for (j of joinsOf(t.id); track j.b.id) {
                <button type="button" class="join" [class.has]="!!j.b.transitionIn" [class.open]="menu()?.clipId === j.b.id" [style.left.px]="j.at * pps()"
                        (pointerdown)="$event.stopPropagation()" (click)="openMenu($event, j.b)"
                        [title]="j.b.transitionIn ? 'Transition: ' + transName(j.b.transitionIn.kind) + ' (' + j.b.transitionIn.duration.toFixed(1) + ' s). Click to change' : 'Add a transition between these clips'"
                        [attr.aria-label]="j.b.transitionIn ? 'Change transition' : 'Add transition'"><ve-icon name="transition" [size]="12" /></button>
              }
            }
          </div>
        </div>
      }
      <div class="ph" [style.left.px]="HD + store.time()*pps()"><i></i></div>
      @if (box(); as b) { <div class="boxsel" [style.left.px]="b.x" [style.top.px]="b.y" [style.width.px]="b.w" [style.height.px]="b.h"></div> }
    </div>
  </div>
  @if (menu(); as mn) {
    <div class="tmask" (pointerdown)="menu.set(null)"></div>
    <div class="tmenu" role="dialog" aria-label="Transition" [style.left.px]="mn.x" [style.top.px]="mn.y" (keydown.escape)="menu.set(null)">
      <div class="tmh"><b>Transition</b><button type="button" class="ib" (click)="menu.set(null)" aria-label="Close" title="Close (Esc)"><ve-icon name="close" [size]="14" /></button></div>
      <ve-trans-picker [quick]="true" [clipId]="mn.clipId" (more)="more()" />
    </div>
  }`,
  styles: [`
    :host{display:flex;flex-direction:column;min-height:0;height:100%;background:var(--bg1);border-top:1px solid var(--line)}
    .bar{display:flex;gap:4px;align-items:center;padding:4px 10px;border-bottom:1px solid var(--line);flex-wrap:nowrap;overflow:hidden;background:var(--bg1)}
    .div{width:1px;height:18px;background:var(--line);margin:0 4px}
    .tc{font:600 12px ui-monospace,Consolas,monospace;color:var(--ink2);padding:0 6px}
    .ib{display:inline-grid;place-items:center;width:28px;height:26px;padding:0;background:transparent;border-color:transparent;color:var(--ink2)}
    .ib:hover:not(:disabled){background:var(--bg3);color:var(--ink)}
    .ib.on{background:var(--acbg);color:var(--ac2);border-color:transparent}
    .ib.s{width:22px;height:22px;display:none}
    .ib.txt{font-size:13px;font-weight:700;width:auto;padding:0 6px}
    .ib.s.eye{display:inline-grid;font-size:12px;opacity:.55}.ib.s.eye:hover,.ib.s.eye.on{opacity:1}
    .tr.fold{height:16px !important}
    .tr.fold .lane>*{display:none}
    .tr.fold .hd{font-size:10px;padding-top:0;padding-bottom:0}
    .tr.fold .hd ve-icon,.tr.fold .hd .ib.s:not(.eye){display:none !important}
    .tr.fold .hd .ib.s.eye{height:14px;width:18px}
    .tr.fold .lane{background:repeating-linear-gradient(90deg,var(--bg2) 0 6px,transparent 6px 12px) !important;opacity:.6}
    .tr.rowdrag{outline:2px solid var(--ac);outline-offset:-2px;position:relative;z-index:5}
    .tr.droprow{box-shadow:inset 0 2px 0 var(--ac)}
    .tr.droprow.below{box-shadow:inset 0 -2px 0 var(--ac)}
    .boxsel{position:absolute;z-index:8;border:1px solid var(--ac);background:color-mix(in srgb, var(--ac) 14%, transparent);pointer-events:none}
    .tr .hd{cursor:default}.tr.trk .hd,.tr.lyr .hd{cursor:grab}
    .tr:hover .hd .ib.s,.hd .ib.s.on{display:inline-grid}
    .body{flex:1;overflow:auto;position:relative;min-height:0}
    .inner{position:relative;min-width:100%}
    .tr{display:flex;align-items:stretch;border-bottom:1px solid var(--line);height:54px}
    .mk{position:absolute;top:0;bottom:0;width:0;border-left:2px solid var(--mc,#ffd54a);z-index:3;cursor:grab}
    .mk::before{content:"";position:absolute;left:-6px;top:0;width:10px;height:10px;background:var(--mc,#ffd54a);clip-path:polygon(50% 100%,0 0,100% 0)}
    .mk span{position:absolute;left:5px;top:1px;font-size:10px;white-space:nowrap;color:var(--mc,#ffd54a);pointer-events:none;max-width:160px;overflow:hidden;text-overflow:ellipsis}
    .mkb{font-size:13px;color:#ffd54a}
    .fades{position:absolute;left:0;top:0;pointer-events:none}.fades path{fill:rgba(0,0,0,.35)}
    .fh{position:absolute;top:2px;width:10px;height:10px;margin-left:-5px;border-radius:50%;background:#fff;border:2px solid var(--ac);z-index:4;cursor:ew-resize}
    .fh.out{margin-left:0;margin-right:-5px}
    .tr.ruler{height:26px;position:sticky;top:0;z-index:7;background:var(--bg2)}
    .tr.shorts{height:26px}.tr.lyr{height:34px}.tr.ttl{height:30px}.tr.fxr{height:30px}
    .tr.lyr.cur .hd{color:var(--ac2)}
    .lk{opacity:.45}.lk.on{opacity:1;color:var(--ac2)}
    .tr.locked .lane{background-image:repeating-linear-gradient(135deg,transparent 0 8px,rgba(255,255,255,.035) 8px 16px)}
    .tr.trk.big{height:110px}.tr.trk.big .clip{height:100px}.tr.trk.big .clip .wv{height:80px}
    .rng{position:absolute;top:0;bottom:0;background:rgba(255,213,74,.28);border-left:1px solid #ffd54a;border-right:1px solid #ffd54a;pointer-events:none;z-index:1}
    .vol{position:absolute;left:0;top:0;z-index:3;overflow:visible}
    .vp{fill:#ffd54a;stroke:#000;stroke-width:1;cursor:ns-resize}
    .sgt{position:absolute;top:-2px;bottom:-2px;width:3px;margin-left:-1px;background:#fff;border-radius:2px;cursor:ew-resize;z-index:3;box-shadow:0 0 0 1px rgba(0,0,0,.5)}
    .blk.lyric.l2{background:#4a2f6b;border-color:#a77be6}
    .hd{position:sticky;left:0;z-index:6;flex:0 0 ${HD}px;width:${HD}px;background:var(--bg1);border-right:1px solid var(--line);display:flex;align-items:center;gap:5px;padding:0 8px;font-size:12px;color:var(--ink2)}
    .tr.ruler .hd{z-index:8}
    .nm{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .hd .ib{flex:none}
    .lane{position:relative;flex:1}
    .tr.trk .lane{background:repeating-linear-gradient(90deg,transparent 0 99px,rgba(255,255,255,.025) 99px 100px)}
    .tr.aud .lane{background-color:rgba(139,92,246,.04)}
    .tick{position:absolute;top:0;bottom:0;border-left:1px solid var(--line2);padding-left:4px;font-size:10px;color:var(--mute)}
    .tick b{font-weight:500;position:relative;top:6px}
    .ruler .lane{cursor:pointer}
    .clip{position:absolute;top:4px;height:44px;border-radius:6px;background:#2b4c6f center/auto 100% repeat-x;border:1px solid #3f6d99;overflow:hidden;cursor:grab;touch-action:none}
    .clip.audio{background:#173d36;border-color:#2a7a68}
    .clip.sel{border-color:#fff;box-shadow:0 0 0 1px var(--ac),0 0 12px rgba(32,197,208,.45)}
    .bdg{display:inline-block;background:rgba(0,0,0,.55);border-radius:4px;padding:0 4px;margin-right:4px;font-weight:600}
    .clip .lbl{position:absolute;left:6px;top:3px;right:6px;font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-shadow:0 1px 3px #000;pointer-events:none}
    .clip .wv{position:absolute;left:0;bottom:2px;width:100%;height:26px;pointer-events:none}
    .clip .miss{color:#fbbf24}
    .lane.dropok{background:color-mix(in srgb, var(--ac) 14%, transparent);outline:1px dashed var(--ac);outline-offset:-1px}
    .dropmark{position:absolute;top:0;bottom:0;width:2px;background:var(--ac);z-index:6}
    .beat{position:absolute;bottom:0;width:1px;height:7px;background:var(--ac2);opacity:.7;pointer-events:none}
    .vsh{position:absolute;top:0;bottom:0;background:rgba(255,213,74,.16);border-left:2px solid rgba(255,213,74,.75);pointer-events:none;z-index:0}
    .blk.fxb{background:linear-gradient(90deg,#6d3bd1,#b04fd8);color:#fff}
    .blk.fxb.off{opacity:.4;filter:grayscale(1)}
    .join{position:absolute;top:50%;width:22px;height:22px;margin:-11px 0 0 -11px;padding:0;border-radius:50%;display:grid;place-items:center;z-index:4;
      background:var(--bg1);border:1px solid var(--line2);color:var(--ink2);opacity:.85;box-shadow:0 1px 4px rgba(0,0,0,.5)}
    .join:hover,.join.open{opacity:1;background:var(--ac);color:var(--on-ac);border-color:var(--ac)}
    .join.has{background:var(--acbg);color:var(--ac2);border-color:var(--ac);opacity:1}
    .tmask{position:fixed;inset:0;z-index:60}
    .tmenu{position:fixed;z-index:61;width:440px;max-width:calc(100vw - 16px);background:var(--bg1);border:1px solid var(--line2);border-radius:12px;padding:10px 12px 12px;box-shadow:0 12px 40px rgba(0,0,0,.6)}
    .tmh{display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;font-size:13px}
    .kf{position:absolute;bottom:3px;width:9px;height:9px;margin-left:-4.5px;background:#ffd54a;border:1px solid #000;transform:rotate(45deg);z-index:3;cursor:pointer}
    .blk .kf{bottom:auto;top:50%;margin-top:-4.5px}
    .tin{position:absolute;left:0;top:0;bottom:0;background:linear-gradient(90deg,rgba(255,255,255,.55),rgba(255,255,255,0));pointer-events:none}
    .h{position:absolute;top:0;bottom:0;width:7px;cursor:ew-resize;z-index:2}
    .h.l{left:0}.h.r{right:0}
    .h:hover{background:rgba(255,255,255,.35)}
    .blk{position:absolute;top:3px;bottom:3px;border-radius:5px;font-size:11px;padding:2px 8px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;touch-action:none;cursor:grab}
    .blk.short{background:#4b3a7a;border:1px solid #8b75d6}
    .blk.short.act{background:#6d4fd1}
    .blk.lyric{background:#5a4210;border:1px solid #c79a2c;top:4px;bottom:4px}
    .blk.title{background:#6b2350;border:1px solid #d0559c}
    .blk.title.stk{background:#244a2a;border-color:#4fae5d}
    .blk.sel{border-color:#fff;box-shadow:0 0 0 1px var(--ac2)}
    .blk span{pointer-events:none}
    .ph{position:absolute;top:0;bottom:0;width:0;z-index:9;pointer-events:none;border-left:2px solid #fff}
    .ph i{position:absolute;top:0;left:-7px;border:6px solid transparent;border-top:9px solid #fff}
  `],
})
export class Timeline {
  readonly Math = Math;
  readonly HD = HD;
  store = inject(Store);
  engine = inject(Engine);
  body = viewChild.required<ElementRef<HTMLDivElement>>('body');
  pps = signal(40);
  private drag: Drag | null = null;

  laneW = computed(() => Math.max((this.store.duration() + 20) * this.pps(), (this.body()?.nativeElement.clientWidth ?? 1200) - HD));
  zoomPos = computed(() => Math.round(((Math.log(this.pps()) - Math.log(3)) / (Math.log(400) - Math.log(3))) * 100));
  timedLyrics = computed(() => this.store.doc().lyrics.filter((l) => l.start != null));
  ticks = computed(() => {
    const pps = this.pps();
    const steps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800];
    const step = steps.find((s) => s * pps >= 80) ?? 1800;
    const out: { t: number; label: string }[] = [];
    const max = this.laneW() / pps;
    for (let t = 0; t <= max; t += step) {
      const m = Math.floor(t / 60), s = t % 60;
      out.push({ t: +t.toFixed(3), label: `${m}:${(step < 1 ? s.toFixed(1) : Math.floor(s).toString()).padStart(step < 1 ? 4 : 2, '0')}` });
    }
    return out;
  });

  constructor() {
    effect(() => {
      const t = this.store.time();
      if (!this.store.playing()) return;
      const el = this.body().nativeElement, x = t * this.pps();
      if (x > el.scrollLeft + el.clientWidth - HD - 80 || x < el.scrollLeft) el.scrollLeft = Math.max(0, x - 120);
    });
  }

  /** Clicking here takes keyboard focus away from text boxes, so shortcuts work again (capture phase: runs before drags stop the event). */
  private focusFix = inject(ElementRef).nativeElement.addEventListener('pointerdown', (e: PointerEvent) => {
    const a = document.activeElement as HTMLElement | null;
    if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && !(e.target as HTMLElement).closest('input,textarea,select')) a.blur();
  }, true);
  /* ------------------------------ helpers ------------------------------ */
  clipsOf(track: string): Clip[] { return this.store.doc().clips.filter((c) => c.track === track); }
  /** places where one clip ends and the next starts on the same video track */
  joinsOf(track: string): { b: Clip; at: number }[] {
    const cs = this.clipsOf(track).filter((c) => !c.pip).sort((a, b) => a.start - b.start);
    const out: { b: Clip; at: number }[] = [];
    for (let i = 1; i < cs.length; i++) if (Math.abs(cs[i - 1].start + cs[i - 1].length - cs[i].start) < 0.06) out.push({ b: cs[i], at: cs[i].start });
    return out;
  }
  get menu() { return this.store.transMenu; }
  transName(k: string) { return transDef(k)?.name ?? k; }
  settings = inject(Settings);
  /** beats in view (thinned out when zoomed far out) */
  beatsShown = computed(() => { const b = this.store.beatTimes(); return this.pps() < 12 ? b.filter((_, i) => i % 4 === 0) : b; });
  bpm = computed(() => { this.store.soundVersion(); for (const s of this.store.sound.values()) if (s.bpm) return Math.round(s.bpm); return 0; });
  /** sung parts of a music clip, in seconds from the clip's start */
  voiceOf(c: Clip): [number, number][] {
    this.store.soundVersion();
    const s = this.store.sound.get(c.mediaId);
    if (!s || c.loop) return [];
    const sp = c.speed || 1;
    return s.voice.map(([a, b]) => [(a - c.inPoint) / sp, (b - c.inPoint) / sp] as [number, number]).filter(([a, b]) => b > 0 && a < c.length).map(([a, b]) => [Math.max(0, a), Math.min(c.length, b)]);
  }
  keyDown(e: PointerEvent, t: number) { e.stopPropagation(); e.preventDefault(); this.engine.seek(t); }
  openMenu(e: MouseEvent, b: Clip) {
    this.store.selection.set({ type: 'clip', id: b.id });
    const w = Math.min(440, innerWidth - 16), h = 330;
    const x = Math.max(8, Math.min(innerWidth - w - 8, e.clientX - w / 2));
    const y = e.clientY - h - 14 > 8 ? e.clientY - h - 14 : Math.min(innerHeight - h - 8, e.clientY + 18);
    this.menu.set({ clipId: b.id, x, y });
  }
  more() { this.menu.set(null); this.store.openTool.set('transitions'); }
  nameOf(c: Clip) { return this.store.media(c.mediaId)?.name ?? '(missing media)'; }
  missing(c: Clip) { return !!this.store.media(c.mediaId)?.missing; }
  thumbOf(c: Clip) { const m = this.store.media(c.mediaId); return m?.thumb && m.kind !== 'audio' ? `url("${Api.toUrl(m.thumb)}")` : 'none'; }
  peaksOf(c: Clip) { return this.store.peaks.get(c.mediaId); }
  lEnd(l: Lyric) { return effEnd(this.store.doc().lyrics, l, this.store.duration()); }
  isSel(type: string, id: string) { void type; return this.store.isPicked(id); }
  range = this.store.range;
  rangeA() { const r = this.range(); return r ? Math.min(r.a, r.b) : 0; }
  rangeB() { const r = this.range(); return r ? Math.max(r.a, r.b) : 0; }
  lyricsOn(trackId: string) { const d = this.store.doc(), first = d.lyricTracks[0].id; return this.timedLyrics().filter((l) => (l.track && d.lyricTracks.some((t) => t.id === l.track) ? l.track : first) === trackId); }
  segTicks(l: Lyric) { return (l.segStarts ?? []).map((t, i) => ({ i, t })).filter((x) => x.i > 0 && x.t != null && x.t > l.start!) as { i: number; t: number }[]; }
  /** Volume line of a clip: y from the top of the clip box (0..2 maps to bottom..top). */
  volY(v: number) { const h = this.clipH(); return 4 + (1 - v / 2) * (h - 8); }
  private clipH() { return 100; }
  volLine(c: Clip) {
    const pts = (c.volPts ?? []).slice().sort((a, b) => a.t - b.t);
    if (!pts.length) return `0,${this.volY(1)} ${c.length * this.pps()},${this.volY(1)}`;
    const xs = [`0,${this.volY(pts[0].v)}`, ...pts.map((p) => `${p.t * this.pps()},${this.volY(p.v)}`), `${c.length * this.pps()},${this.volY(pts[pts.length - 1].v)}`];
    return xs.join(' ');
  }
  volAdd(e: MouseEvent, c: Clip) {
    e.stopPropagation();
    const r = (e.currentTarget as SVGElement).getBoundingClientRect();
    const t = (e.clientX - r.left) / this.pps(), v = Math.max(0, Math.min(2, 2 * (1 - (e.clientY - r.top - 4) / (r.height - 8))));
    this.store.addVolPt(c.id, t, v);
  }
  /** Clicking the volume line area works like the clip below it, except it keeps the picked part. */
  volLaneDown(e: PointerEvent, c: Clip) {
    // the second press of a double-click adds a volume point; it must not start a drag or clear the picked part
    if (e.detail > 1) { e.stopPropagation(); e.preventDefault(); }
    void c;
  }
  volDel(e: MouseEvent, c: Clip, i: number) { e.preventDefault(); e.stopPropagation(); this.store.removeVolPt(c.id, i); }
  volDown(e: PointerEvent, c: Clip, i: number) {
    e.preventDefault(); e.stopPropagation();
    const svg = (e.target as SVGElement).ownerSVGElement!;
    this.drag = { kind: 'vol', id: c.id, i, lane: svg.getBoundingClientRect(), start: c.start };
    this.store.beginGesture();
    this.listen();
  }
  segDown(e: PointerEvent, l: Lyric, i: number, t: number) {
    e.preventDefault(); e.stopPropagation();
    this.store.selection.set({ type: 'lyric', id: l.id });
    this.drag = { kind: 'seg', id: l.id, seg: i, x0: e.clientX, t0: t };
    this.store.beginGesture();
    this.listen();
  }
  canLoop() { const c = this.store.selectedClip(); return !!c && this.store.media(c.mediaId)?.kind !== 'image'; }
  toggleLoop() { const c = this.store.selectedClip(); if (c) this.store.setLoop(c.id, !c.loop); }
  clock(t: number) { return `${Math.floor(t / 60).toString().padStart(2, '0')}:${(t % 60).toFixed(2).padStart(5, '0')}`; }
  del() {
    const s = this.store.selection(); if (!s) return;
    if (this.store.multi().length) { this.store.deletePicked(); return; }
    if (s.type === 'clip') this.store.removeClip(s.id); else if (s.type === 'title') this.store.removeTitle(s.id);
    else if (s.type === 'lyric') this.store.removeLyric(s.id); else if (s.type === 'fx') this.store.removeFx(s.id); else this.store.removeShort(s.id);
  }
  dup() { const c = this.store.selectedClip(); if (c) this.store.duplicateClip(c.id); const t = this.store.selectedTitle(); if (t) this.store.duplicateTitle(t.id); }

  private laneEl(): HTMLElement | null { return this.body().nativeElement.querySelector('.ruler .lane'); }
  private timeAt(clientX: number): number {
    const r = this.laneEl()!.getBoundingClientRect();
    return Math.max(0, (clientX - r.left) / this.pps());
  }

  /* -------------------------------- zoom -------------------------------- */
  setPps(v: number, anchorClientX?: number) {
    const el = this.body().nativeElement;
    const old = this.pps();
    v = Math.min(400, Math.max(3, v));
    let anchorT = 0, off = 0;
    if (anchorClientX != null) { off = anchorClientX - el.getBoundingClientRect().left - HD; anchorT = (el.scrollLeft + off) / old; }
    this.pps.set(v);
    if (anchorClientX != null) requestAnimationFrame(() => { el.scrollLeft = anchorT * v - off; });
  }
  zoomBy(f: number) { const el = this.body().nativeElement; this.setPps(this.pps() * f, el.getBoundingClientRect().left + HD + el.clientWidth / 2); }
  setZoomPos(p: number) { this.setPps(Math.exp(Math.log(3) + (p / 100) * (Math.log(400) - Math.log(3)))); }
  fit() { const el = this.body().nativeElement; this.setPps((el.clientWidth - HD - 40) / Math.max(5, this.store.duration())); el.scrollLeft = 0; }
  onWheel(e: WheelEvent) {
    if (e.ctrlKey) { e.preventDefault(); this.setPps(this.pps() * (e.deltaY < 0 ? 1.15 : 1 / 1.15), e.clientX); }
    else if (e.shiftKey) { e.preventDefault(); this.body().nativeElement.scrollLeft += e.deltaY; }
  }

  /* ------------------------------ snapping ------------------------------ */
  private snapPoints(excludeClip?: string): number[] {
    const d = this.store.doc();
    const pts = [0, this.store.time()];
    for (const c of d.clips) if (c.id !== excludeClip) pts.push(c.start, c.start + c.length);
    for (const l of d.lyrics) if (l.start != null) pts.push(l.start, this.lEnd(l));
    for (const s of d.shorts) pts.push(s.start, s.end);
    for (const t of d.titles) pts.push(t.start, t.end);
    if (this.settings.voiceShow()) pts.push(...this.store.voiceStarts());
    if (this.settings.beatShow()) pts.push(...this.store.beatTimes());
    return pts;
  }
  private snap(t: number, pts: number[]): number {
    if (!this.store.snapOn()) return t;
    const th = 9 / this.pps();
    let best = t, bd = th;
    for (const p of pts) { const dd = Math.abs(p - t); if (dd < bd) { bd = dd; best = p; } }
    return best;
  }

  /* -------------------------------- seek -------------------------------- */
  /* -------------------------------- markers and fades -------------------------------- */
  addMarker() { this.store.addMarker(); this.store.notify('Marker added. Double-click it to write a note.'); }
  markerDown(e: PointerEvent, id: string, t: number) {
    e.stopPropagation(); e.preventDefault();
    if (e.button !== 0) return;
    this.drag = { kind: 'marker', id, x0: e.clientX, t0: t, moved: false };
    const up = () => { document.removeEventListener('pointerup', up); const d = this.drag; if (d?.kind === 'marker' && !d.moved) this.engine.seek(t); };
    document.addEventListener('pointerup', up);
    this.listen();
  }
  async editMarker(id: string) {
    const m = this.store.doc().markers?.find((x) => x.id === id); if (!m) return;
    const v = await this.dialogs.prompt('Marker note', 'For you, and the chapter name if you copy YouTube chapters.', m.note, 'Save');
    if (v !== null) this.store.setMarker(id, { note: v });
  }
  markerMenu(e: MouseEvent, id: string) {
    e.preventDefault(); e.stopPropagation();
    const cols = [['#ffd54a', 'Yellow'], ['#ff5252', 'Red'], ['#69f0ae', 'Green'], ['#40c4ff', 'Blue'], ['#e040fb', 'Purple']];
    this.menus.show(e, [
      { label: 'Write a note…', act: () => this.editMarker(id) },
      ...cols.map(([c, l]) => ({ label: l, act: () => this.store.setMarker(id, { color: c }) })),
      { sep: true },
      { label: 'Delete marker', danger: true, act: () => this.store.removeMarker(id) },
    ], 'Marker');
  }
  markersMenu(e: MouseEvent) {
    e.preventDefault();
    const ms = this.store.doc().markers ?? [];
    const clock = (t: number) => Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0');
    this.menus.show(e, [
      ...ms.map((m) => ({ label: clock(m.t) + '  ' + (m.note || 'Marker'), act: () => this.engine.seek(m.t) })),
      ...(ms.length ? [{ sep: true } as const] : []),
      { label: 'Add marker at the playhead', key: 'marker', act: () => this.addMarker() },
      { label: 'Copy as YouTube chapters', off: !ms.some((m) => m.note.trim()), act: () => this.copyChapters() },
      { label: 'Delete all markers', danger: true, off: !ms.length, act: () => this.store.update((d) => { d.markers = []; }) },
    ], 'Markers');
  }
  async copyChapters() {
    const txt = this.store.chapters();
    try { await navigator.clipboard.writeText(txt); this.store.notify('Chapters copied. Paste them into the YouTube description.'); }
    catch { await this.dialogs.prompt('YouTube chapters', 'Copy this into the YouTube description.', txt, 'OK'); }
  }
  fadeDown(e: PointerEvent, id: string, side: 'in' | 'out', v0: number) {
    e.stopPropagation(); e.preventDefault();
    this.store.beginGesture();
    this.drag = { kind: 'fade', id, side, x0: e.clientX, v0 };
    this.listen();
  }
  /** dark triangles where the clip fades in and out */
  fadeShape(c: { length: number; fadeIn: number; fadeOut: number }) {
    const a = ((c.fadeIn / c.length) * 100).toFixed(2), b = (100 - (c.fadeOut / c.length) * 100).toFixed(2);
    return `M0,0 L${a},0 L0,100 Z M100,0 L${b},0 L100,100 Z`;
  }
  rulerDown(e: PointerEvent) {
    e.preventDefault();
    this.drag = { kind: 'ruler' };
    this.engine.seek(this.timeAt(e.clientX));
    this.listen();
  }
  /** Empty part of a row: click clears the pick, drag draws a box that picks what it touches (Ctrl/Shift adds). */
  laneDown(e: PointerEvent) {
    if (!(e.target as HTMLElement).classList.contains('lane') || e.button !== 0) return;
    const add = e.ctrlKey || e.metaKey || e.shiftKey;
    const keep = add ? (this.store.picked().filter((x) => ['clip', 'title', 'lyric', 'fx'].includes(x.type)) as { type: 'clip' | 'title' | 'lyric' | 'fx'; id: string }[]) : [];
    if (!add) { this.store.selection.set(null); this.store.clearMulti(); }
    e.preventDefault();
    this.drag = { kind: 'box', x0: e.clientX, y0: e.clientY, add, keep };
    this.listen();
  }
  readonly box = signal<{ x: number; y: number; w: number; h: number } | null>(null);
  private boxMove(e: PointerEvent, d: { x0: number; y0: number; keep: { type: 'clip' | 'title' | 'lyric' | 'fx'; id: string }[] }) {
    if (Math.abs(e.clientX - d.x0) < 4 && Math.abs(e.clientY - d.y0) < 4) return;
    const inner = this.body().nativeElement.querySelector('.inner') as HTMLElement, r0 = inner.getBoundingClientRect();
    const x1 = Math.min(d.x0, e.clientX), x2 = Math.max(d.x0, e.clientX), y1 = Math.min(d.y0, e.clientY), y2 = Math.max(d.y0, e.clientY);
    this.box.set({ x: x1 - r0.left, y: y1 - r0.top, w: x2 - x1, h: y2 - y1 });
    const out = [...d.keep];
    for (const el of Array.from(inner.querySelectorAll<HTMLElement>('[data-pick]'))) {
      const r = el.getBoundingClientRect();
      if (r.right < x1 || r.left > x2 || r.bottom < y1 || r.top > y2) continue;
      const [type, id] = el.dataset['pick']!.split(':') as ['clip' | 'title' | 'lyric' | 'fx', string];
      if (type !== 'fx' && this.store.lockedName(type, id)) continue;
      if (type === 'fx' && this.store.doc().fxLocked) continue;
      if (!out.some((x) => x.id === id)) out.push({ type, id });
    }
    this.store.selection.set(out.length ? out[out.length - 1] : null);
    this.store.multi.set(out.slice(0, -1));
  }

  /* ------------------------------ Shift+click: pick a range on one row ------------------------------ */
  private shiftPick(type: 'clip' | 'title' | 'lyric' | 'fx', id: string): boolean {
    const a = this.store.selection();
    if (!a || !['clip', 'title', 'lyric', 'fx'].includes(a.type)) { this.store.selection.set({ type, id }); return true; }
    const d = this.store.doc();
    const startOf = (t: string, i: string) => t === 'clip' ? d.clips.find((x) => x.id === i)?.start : t === 'title' ? d.titles.find((x) => x.id === i)?.start : t === 'lyric' ? d.lyrics.find((x) => x.id === i)?.start ?? undefined : (d.fx ?? []).find((x) => x.id === i)?.start;
    const t1 = startOf(a.type, a.id), t2 = startOf(type, id);
    if (t1 == null || t2 == null) return false;
    const lo = Math.min(t1, t2) - 1e-3, hi = Math.max(t1, t2) + 1e-3;
    const out = this.store.picked().filter((x) => ['clip', 'title', 'lyric', 'fx'].includes(x.type)) as { type: 'clip' | 'title' | 'lyric' | 'fx'; id: string }[];
    const push = (t: 'clip' | 'title' | 'lyric' | 'fx', i: string) => { if (!out.some((x) => x.id === i)) out.push({ type: t, id: i }); };
    if (type === 'clip') { const tr = d.clips.find((x) => x.id === id)!.track; for (const c of d.clips) if (c.track === tr && c.start >= lo && c.start <= hi && !this.store.lockedName('clip', c.id)) push('clip', c.id); }
    else if (type === 'title') for (const x of d.titles) { if (x.start >= lo && x.start <= hi) push('title', x.id); }
    else if (type === 'lyric') { const tr = trackOf(d, d.lyrics.find((x) => x.id === id)).id; for (const l of d.lyrics) if (l.start != null && trackOf(d, l).id === tr && l.start >= lo && l.start <= hi) push('lyric', l.id); }
    else for (const f of d.fx ?? []) if (f.start >= lo && f.start <= hi) push('fx', f.id);
    const i = out.findIndex((x) => x.id === id); const [me] = out.splice(i, 1);
    this.store.selection.set(me); this.store.multi.set(out);
    return true;
  }

  /* ------------------------------ clip drag ------------------------------ */
  /** a locked item can be picked (to see its settings) but not dragged */
  private lockedPick(type: 'clip' | 'lyric' | 'title', id: string): boolean {
    const name = this.store.lockedName(type, id);
    if (!name) return false;
    this.store.clearMulti();
    this.store.selection.set({ type, id });
    this.store.notify(`${name} is locked. Click its 🔒 to unlock it.`);
    return true;
  }
  clipDown(e: PointerEvent, c: Clip) {
    e.preventDefault(); e.stopPropagation();
    if (e.button === 2) return;
    if (this.lockedPick('clip', c.id)) return;
    const t = e.target as HTMLElement;
    const mode = t.classList.contains('l') ? 'l' : t.classList.contains('r') ? 'r' : 'move';
    if (e.ctrlKey || e.metaKey) { this.store.toggleMulti('clip', c.id); return; }
    if (e.shiftKey && this.shiftPick('clip', c.id)) return;
    if (mode === 'move' && this.startMulti(e, c.id)) return;
    const isAudio = this.store.media(c.mediaId)?.kind === 'audio';
    const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
    if (isAudio && mode === 'move' && this.store.selectedClip()?.id === c.id && e.clientY > box.top + box.height * 0.45) {
      // lower half of a selected music clip: pick a part to cut or copy
      const t0 = this.timeAt(e.clientX);
      this.store.range.set({ clipId: c.id, a: t0, b: t0 });
      this.drag = { kind: 'range', id: c.id, t0 };
      this.listen();
      return;
    }
    this.store.range.set(null);
    this.store.clearMulti();
    this.store.selection.set({ type: 'clip', id: c.id });
    this.drag = { kind: 'clip', mode, id: c.id, x0: e.clientX, start0: c.start, len0: c.length, moved: false, track0: c.track };
    this.store.beginGesture();
    this.listen();
  }
  lyricDown(e: PointerEvent, l: Lyric) {
    e.preventDefault(); e.stopPropagation();
    if (e.button === 2) return;
    if (this.lockedPick('lyric', l.id)) return;
    const t = e.target as HTMLElement;
    const mode = t.classList.contains('l') ? 'l' : t.classList.contains('r') ? 'r' : 'move';
    if (e.ctrlKey || e.metaKey) { this.store.toggleMulti('lyric', l.id); return; }
    if (e.shiftKey && this.shiftPick('lyric', l.id)) return;
    if (mode === 'move' && this.startMulti(e, l.id)) return;
    this.store.clearMulti();
    this.store.selection.set({ type: 'lyric', id: l.id });
    if (l.track) this.store.curTrack.set(l.track);
    this.drag = { kind: 'lyric', mode, id: l.id, x0: e.clientX, start0: l.start!, end0: this.lEnd(l), hadEnd: l.end != null, words0: l.words ?? null, segs0: l.segStarts ?? null };
    this.store.beginGesture();
    this.listen();
  }
  fxName(k: string) { return fxDef(k)?.name ?? k; }
  fxDown(e: PointerEvent, f: Fx) {
    e.preventDefault(); e.stopPropagation();
    if (e.button === 2) return;
    const t = e.target as HTMLElement;
    const mode = t.classList.contains('l') ? 'l' : t.classList.contains('r') ? 'r' : 'move';
    if (e.ctrlKey || e.metaKey) { this.store.toggleMulti('fx', f.id); return; }
    if (e.shiftKey && this.shiftPick('fx', f.id)) return;
    if (mode === 'move' && !this.store.doc().fxLocked && this.startMulti(e, f.id)) return;
    this.store.clearMulti();
    this.store.selection.set({ type: 'fx', id: f.id });
    if (this.store.doc().fxLocked) { this.store.notify('Effects is locked. Click its 🔒 to unlock it.'); return; }
    this.drag = { kind: 'fx', mode, id: f.id, x0: e.clientX, start0: f.start, end0: f.end };
    this.store.beginGesture();
    this.listen();
  }
  shortDown(e: PointerEvent, s: Short) {
    e.preventDefault(); e.stopPropagation();
    const t = e.target as HTMLElement;
    const mode = t.classList.contains('l') ? 'l' : t.classList.contains('r') ? 'r' : 'move';
    this.store.selection.set({ type: 'short', id: s.id });
    this.drag = { kind: 'short', mode, id: s.id, x0: e.clientX, start0: s.start, end0: s.end };
    this.store.beginGesture();
    this.listen();
  }

  titleDown(e: PointerEvent, ti: Title) {
    e.preventDefault(); e.stopPropagation();
    if (e.button === 2) return;
    if (this.lockedPick('title', ti.id)) return;
    const t = e.target as HTMLElement;
    const mode = t.classList.contains('l') ? 'l' : t.classList.contains('r') ? 'r' : 'move';
    if (e.ctrlKey || e.metaKey) { this.store.toggleMulti('title', ti.id); return; }
    if (e.shiftKey && this.shiftPick('title', ti.id)) return;
    if (mode === 'move' && this.startMulti(e, ti.id)) return;
    this.store.clearMulti();
    this.store.selection.set({ type: 'title', id: ti.id });
    this.drag = { kind: 'title', mode, id: ti.id, x0: e.clientX, start0: ti.start, end0: ti.end };
    this.store.beginGesture();
    this.listen();
  }

  /** Dragging one of several picked clips or texts moves them all. */
  private startMulti(e: PointerEvent, id: string): boolean {
    if (!this.store.multi().length || !this.store.isPicked(id)) return false;
    const base = this.store.pickBase();
    this.drag = { kind: 'multi', x0: e.clientX, base, room: [this.store.pickRoom(base, false)[0], Infinity], moved: false };
    this.store.beginGesture();
    this.listen();
    return true;
  }

  private listen() {
    const move = (e: PointerEvent) => this.onMove(e);
    const up = (e: PointerEvent) => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      const d = this.drag;
      if (d?.kind === 'row') this.rowDrop(e, d);
      this.box.set(null);
      this.rowDrag.set(null);
      this.markRow(null);
      this.drag = null;
      this.store.endGesture();
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
  }

  private onMove(e: PointerEvent) {
    const d = this.drag;
    if (!d) return;
    if (d.kind === 'ruler') { this.engine.seek(this.timeAt(e.clientX)); return; }
    if (d.kind === 'marker') {
      if (!d.moved && Math.abs(e.clientX - d.x0) < 3) return;
      if (!d.moved) this.store.beginGesture();
      d.moved = true;
      this.store.setMarker(d.id, { t: Math.max(0, +(d.t0 + (e.clientX - d.x0) / this.pps()).toFixed(2)) });
      return;
    }
    if (d.kind === 'fade') {
      const c = this.store.clip(d.id); if (!c) return;
      const dv = ((e.clientX - d.x0) / this.pps()) * (d.side === 'in' ? 1 : -1);
      const v = Math.max(0, Math.min(c.length / 2, +(d.v0 + dv).toFixed(2)));
      this.store.setClip(d.id, d.side === 'in' ? { fadeIn: v } : { fadeOut: v }, 'fade' + d.side);
      return;
    }
    if (d.kind === 'box') { this.boxMove(e, d); return; }
    if (d.kind === 'row') { if (Math.abs(e.clientY - d.y0) > 4) { d.moved = true; this.rowDrag.set(d.id); this.markRow(this.rowTarget(e, d.id)); } return; }
    if (d.kind === 'range') {
      const c = this.store.clip(d.id); if (!c) return;
      const t = Math.max(c.start, Math.min(c.start + c.length, this.timeAt(e.clientX)));
      this.store.range.set({ clipId: d.id, a: Math.max(c.start, Math.min(c.start + c.length, d.t0)), b: t });
      return;
    }
    if (d.kind === 'vol') {
      const c = this.store.clip(d.id); if (!c) return;
      const t = (e.clientX - d.lane.left) / this.pps(), v = 2 * (1 - (e.clientY - d.lane.top - 4) / (d.lane.height - 8));
      this.store.moveVolPt(d.id, d.i, t, v);
      return;
    }
    const dt = (e.clientX - d.x0) / this.pps();
    if (d.kind === 'multi') {
      if (!d.moved && Math.abs(e.clientX - d.x0) < 3) return;
      d.moved = true;
      // the group stops at clips outside it (Alt passes through) and at 0:00
      const [lo, hi] = this.settings.flag('clipsStop') && !e.altKey ? this.store.pickRoom(d.base, true) : d.room;
      this.store.movePicked(Math.max(lo, Math.min(hi, dt)), d.base);
      return;
    }
    if (d.kind === 'seg') {
      const l = this.store.doc().lyrics.find((x) => x.id === d.id); if (!l || l.start == null) return;
      const t = Math.max(l.start + 0.05, Math.min(this.lEnd(l) - 0.05, this.snap(d.t0 + dt, this.snapPoints())));
      this.store.setSegStart(d.id, d.seg, t);
      return;
    }
    if (d.kind === 'clip') {
      if (!d.moved && Math.abs(e.clientX - d.x0) < 3) return;
      d.moved = true;
      const pts = this.snapPoints(d.id);
      if (d.mode === 'move') {
        let s = Math.max(0, d.start0 + dt);
        const a = this.snap(s, pts), b = this.snap(s + d.len0, pts) - d.len0;
        s = Math.abs(a - s) <= Math.abs(b - s) ? a : b;
        const clip = this.store.clip(d.id);
        const under = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-track]') as HTMLElement | null;
        let track = clip?.track ?? d.track0;
        if (under) {
          const tid = under.dataset['track']!;
          const want = this.store.track(tid), kind = this.store.media(clip?.mediaId ?? '')?.kind;
          if (want && !want.locked && ((kind === 'audio') === (want.kind === 'audio'))) track = tid;
        }
        s = Math.max(0, s);
        if (this.settings.flag('clipsStop') && !e.altKey) {
          const me = new Set([d.id]);
          if (track !== d.track0) {
            // on another track it goes into the nearest free space; if there is none it stays on its own track
            const f = this.store.fitOn(track, s, d.len0, me);
            if (f == null) track = d.track0; else s = f;
          }
          if (track === d.track0) { const [lo, hi] = this.store.roomOf(d.track0, d.start0, d.start0 + d.len0, me); s = Math.max(lo, Math.min(hi - d.len0, s)); }
        }
        this.store.moveClip(d.id, s, track);
      } else {
        const stop = this.settings.flag('clipsStop') && !e.altKey;
        const c = this.store.clip(d.id);
        const [lo, hi] = stop && c ? this.store.roomOf(c.track, d.start0, d.start0 + d.len0, new Set([d.id])) : [0, Infinity];
        if (d.mode === 'l') this.store.trimLeft(d.id, Math.max(lo, this.snap(d.start0 + dt, pts)));
        else this.store.trimRight(d.id, Math.min(hi, this.snap(d.start0 + d.len0 + dt, pts)));
      }
    } else if (d.kind === 'lyric') {
      const pts = this.snapPoints();
      if (d.mode === 'move') {
        const s = this.snap(Math.max(0, d.start0 + dt), pts);
        const delta = s - d.start0;
        const sh = (v: number | null) => (v == null ? null : +(v + delta).toFixed(2));
        // dropping on another lyric track row moves the line to that track
        const row = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-ltrack]') as HTMLElement | null;
        const track = row?.dataset['ltrack'];
        this.store.updateLyric(d.id, {
          start: +s.toFixed(2), end: d.hadEnd ? +(d.end0 + delta).toFixed(2) : null,
          words: d.words0?.map(sh) ?? null, segStarts: d.segs0?.map(sh) ?? null, ...(track ? { track } : {}),
        });
      } else if (d.mode === 'l') {
        this.store.updateLyric(d.id, { start: +Math.max(0, Math.min(this.snap(d.start0 + dt, pts), d.end0 - 0.1)).toFixed(2) });
      } else {
        this.store.updateLyric(d.id, { end: +Math.max(d.start0 + 0.1, this.snap(d.end0 + dt, pts)).toFixed(2) });
      }
    } else if (d.kind === 'title') {
      const pts = this.snapPoints();
      if (d.mode === 'move') {
        const s = Math.max(0, this.snap(d.start0 + dt, pts)), len = d.end0 - d.start0;
        this.store.updateTitle(d.id, { start: +s.toFixed(2), end: +(s + len).toFixed(2) });
      } else if (d.mode === 'l') this.store.updateTitle(d.id, { start: +Math.max(0, Math.min(this.snap(d.start0 + dt, pts), d.end0 - 0.1)).toFixed(2) });
      else this.store.updateTitle(d.id, { end: +Math.max(d.start0 + 0.1, this.snap(d.end0 + dt, pts)).toFixed(2) });
    } else if (d.kind === 'fx') {
      const pts = this.snapPoints();
      if (d.mode === 'move') {
        const s = Math.max(0, this.snap(d.start0 + dt, pts)), len = d.end0 - d.start0;
        this.store.updateFx(d.id, { start: +s.toFixed(2), end: +(s + len).toFixed(2) });
      } else if (d.mode === 'l') this.store.updateFx(d.id, { start: +Math.max(0, Math.min(this.snap(d.start0 + dt, pts), d.end0 - 0.2)).toFixed(2) });
      else this.store.updateFx(d.id, { end: +Math.max(d.start0 + 0.2, this.snap(d.end0 + dt, pts)).toFixed(2) });
    } else if (d.kind === 'short') {
      const pts = this.snapPoints();
      if (d.mode === 'move') {
        const s = Math.max(0, this.snap(d.start0 + dt, pts)), len = d.end0 - d.start0;
        this.store.updateShort(d.id, { start: +s.toFixed(2), end: +(s + len).toFixed(2) });
      } else if (d.mode === 'l') this.store.updateShort(d.id, { start: +Math.max(0, Math.min(this.snap(d.start0 + dt, pts), d.end0 - 0.5)).toFixed(2) });
      else this.store.updateShort(d.id, { end: +Math.max(d.start0 + 0.5, this.snap(d.end0 + dt, pts)).toFixed(2) });
    }
  }

  /* --------------------------- track order: drag the name up or down --------------------------- */
  readonly rowDrag = signal<string | null>(null);
  hdDown(e: PointerEvent, id: string) {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button')) return;
    this.drag = { kind: 'row', id, y0: e.clientY, moved: false };
    this.listen();
  }
  /** the row of the same kind under the pointer (video with video, audio with audio, lyrics with lyrics) */
  private rowTarget(e: PointerEvent, id: string): string | null {
    const el = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-row]') as HTMLElement | null;
    const t = el?.dataset['row'];
    if (!t || t === id) return null;
    const d = this.store.doc();
    const kindOf = (x: string) => d.lyricTracks.some((l) => l.id === x) ? 'lyric' : d.tracks.find((k) => k.id === x)?.kind;
    return kindOf(t) === kindOf(id) ? t : null;
  }
  private markRow(t: string | null) {
    const root = this.body().nativeElement;
    root.querySelectorAll('.droprow').forEach((x) => x.classList.remove('droprow', 'below'));
    if (!t) return;
    const d = this.drag as { id: string } | null;
    const el = root.querySelector(`[data-row="${t}"]`);
    if (!el || !d) return;
    const ids = this.store.rowIds();
    el.classList.add('droprow');
    if (ids.indexOf(t) > ids.indexOf(d.id)) el.classList.add('below');
  }
  private rowDrop(e: PointerEvent, d: { id: string; moved: boolean }) {
    if (!d.moved) return;
    const t = this.rowTarget(e, d.id);
    if (t) this.store.moveTrackTo(d.id, t);
  }

  /* --------------------------- right-click menus --------------------------- */
  private menus = inject(Menus);
  private dialogs = inject(Dialogs);
  private tp = inject(Templates);
  private sep: MenuItem = { sep: true };
  viewMenu(e: MouseEvent) {
    const d = this.store.doc(), h = d.hidden ?? [];
    const items: MenuItem[] = [
      { label: 'Show all rows', act: () => this.store.setHidden([]), off: !h.length },
      { label: 'Lyrics focus (only lyrics and music)', act: () => this.store.lyricsFocus() },
      this.sep,
      ...(d.views ?? []).map((v) => ({ label: 'View: ' + v.name, act: () => this.store.setHidden(v.hidden), on: JSON.stringify([...v.hidden].sort()) === JSON.stringify([...h].sort()) })),
      { label: 'Save this view…', act: () => this.store.saveView() },
      ...((d.views ?? []).length ? [this.sep, ...(d.views ?? []).map((v) => ({ label: 'Delete view "' + v.name + '"', danger: true, act: () => this.store.removeView(v.name) }))] : []),
    ];
    this.menus.show(e, items, 'Timeline view');
  }
  private rowName(id: string): string {
    const d = this.store.doc();
    return id === 'shorts' ? 'Shorts' : id === 'text' ? 'Text' : id === 'fx' ? 'Effects' : d.lyricTracks.find((t) => t.id === id)?.name ?? d.tracks.find((t) => t.id === id)?.name ?? id;
  }
  rowMenu(e: MouseEvent, id: string) {
    const d = this.store.doc();
    const tr = d.tracks.find((t) => t.id === id), lt = d.lyricTracks.find((t) => t.id === id);
    const locked = !!(tr?.locked || lt?.locked || (id === 'text' && d.textLocked) || (id === 'fx' && d.fxLocked));
    const lockId = id === 'shorts' ? '' : id;
    const items: MenuItem[] = [
      { label: this.store.isHidden(id) ? 'Show this row' : 'Fold this row away', act: () => this.store.toggleHidden(id) },
      { label: 'Lyrics focus', act: () => this.store.lyricsFocus() },
      { label: 'Show all rows', act: () => this.store.setHidden([]), off: !(d.hidden ?? []).length },
    ];
    if (lockId) items.push(this.sep, { label: locked ? 'Unlock' : 'Lock (nothing on it can change)', act: () => this.store.toggleLock(lockId) });
    if (locked) { this.menus.show(e, items, this.rowName(id) + ' (locked)'); return; }
    if (tr || lt) items.push(this.sep, { label: 'Move up', act: () => this.store.moveTrack(id, -1) }, { label: 'Move down', act: () => this.store.moveTrack(id, 1) });
    if (tr) {
      items.push(this.sep,
        { label: 'Select all on this track', act: () => this.pickAll((x) => x.type === 'clip' && this.store.clip(x.id)?.track === id) },
        { label: tr.muted ? 'Unmute track' : 'Mute track sound', act: () => this.store.setTrack(id, { muted: !tr.muted }) },
        { label: 'Close gaps on this track', act: () => this.store.rippleTrack(id) },
        this.sep,
        { label: 'Remove track', danger: true, act: () => this.store.removeTrack(id) });
    }
    if (lt) items.push(this.sep, { label: 'Select all lines on this track', act: () => this.pickAll((x) => x.type === 'lyric' && trackOf(this.store.doc(), this.store.doc().lyrics.find((l) => l.id === x.id)).id === id) });
    this.menus.show(e, items, this.rowName(id));
  }
  laneMenu(e: MouseEvent) {
    if (!(e.target as HTMLElement).classList.contains('lane')) return;
    const t = this.snap(this.timeAt(e.clientX), this.snapPoints());
    this.menus.show(e, [
      { label: 'Paste here', key: 'paste', act: () => { if (!this.store.paste(t)) this.store.notify('Nothing copied yet.'); } },
      { label: 'Add text here', key: 'addText', act: () => { this.store.addTitle('text', 'Title', t); } },
      { label: 'Move the playhead here', act: () => this.engine.seek(t) },
      this.sep,
      { label: 'Select everything after here', key: 'selAfter', act: () => this.store.selectFrom(t) },
      { label: 'Select all', key: 'selAll', act: () => this.store.selectFrom(0) },
      this.sep,
      { label: 'Zoom to fit', key: 'zoomFit', act: () => this.fit() },
      { label: 'Show all rows', act: () => this.store.setHidden([]), off: !(this.store.doc().hidden ?? []).length },
      { label: 'Lyrics focus', act: () => this.store.lyricsFocus() },
    ], 'Timeline at ' + this.clock(t));
  }
  private pickAll(test: (x: { type: string; id: string }) => boolean) {
    const d = this.store.doc();
    const all = [...d.clips.map((c) => ({ type: 'clip' as const, id: c.id })), ...d.lyrics.filter((l) => l.start != null).map((l) => ({ type: 'lyric' as const, id: l.id }))].filter(test);
    if (!all.length) return;
    this.store.selection.set(all.pop()!); this.store.multi.set(all);
  }
  itemMenu(e: MouseEvent, type: 'clip' | 'title' | 'lyric' | 'fx', id: string) {
    if (!this.store.isPicked(id)) { this.store.clearMulti(); this.store.selection.set({ type, id }); }
    const st = this.store, d = st.doc();
    const n = st.picked().length;
    const lockName = type === 'fx' ? (d.fxLocked ? 'Effects' : null) : st.lockedName(type, id);
    const lockId = type === 'clip' ? st.clip(id)!.track : type === 'lyric' ? trackOf(d, d.lyrics.find((l) => l.id === id)).id : type === 'title' ? 'text' : 'fx';
    if (lockName) {
      this.menus.show(e, [
        { label: 'Show its settings', act: () => st.selection.set({ type, id }) },
        { label: 'Unlock ' + lockName, act: () => st.toggleLock(lockId) },
      ], lockName + ' is locked');
      return;
    }
    const start = type === 'clip' ? st.clip(id)!.start : type === 'title' ? d.titles.find((x) => x.id === id)!.start : type === 'lyric' ? d.lyrics.find((x) => x.id === id)!.start ?? 0 : (d.fx ?? []).find((x) => x.id === id)!.start;
    const common: MenuItem[] = [
      { label: 'Copy', key: 'copy', act: () => st.copyPicked() },
      { label: 'Paste at playhead', key: 'paste', act: () => { if (!st.paste(st.time())) st.notify('Nothing copied yet.'); } },
      this.sep,
      { label: 'Select everything after this', key: 'selAfter', act: () => st.selectFrom(start) },
      { label: 'Zoom to ' + (n > 1 ? 'selection' : 'this'), key: 'zoomSel', act: () => this.zoomSel() },
      this.sep,
      { label: n > 1 ? `Delete ${n} items` : 'Delete', key: 'delete', danger: true, act: () => (n > 1 ? st.deletePicked() : this.del()) },
      { label: 'Ripple delete (close the gap)', key: 'ripple', danger: true, act: () => st.rippleDelete() },
      this.sep,
      ...this.tp.canSave().map((k) => ({ label: 'Save ' + kindName(k).toLowerCase() + ' as template…', act: () => this.tp.saveFrom(k) })),
      this.sep,
      { label: 'Lock this row', act: () => st.toggleLock(lockId) },
    ];
    if (n > 1) { this.menus.show(e, [{ label: 'Drag one, or ← → to move all', off: true }, this.sep, ...common], `${n} items picked`); return; }
    let own: MenuItem[] = [];
    if (type === 'clip') {
      const c = st.clip(id)!, m = st.media(c.mediaId);
      own = [
        { label: 'Split at playhead', key: 'split', act: () => { if (!st.splitAtPlayhead()) st.notify('Move the playhead over the clip first.'); } },
        { label: 'Duplicate', key: 'duplicate', act: () => st.duplicateClip(id) },
        ...(m?.kind !== 'image' ? [{ label: c.loop ? 'Stop repeating' : 'Repeat clip', key: 'loop', act: () => st.setLoop(id, !c.loop) }] : []),
        ...(m?.kind === 'video' ? [{ label: c.audioOn ? 'Turn its sound off' : 'Turn its sound on', act: () => st.setClip(id, { audioOn: !c.audioOn }) }] : []),
        ...(m?.kind !== 'audio' ? [{ label: 'Add keyframe at playhead', key: 'key', act: () => { if (!st.addKeyHere()) st.notify('Put the playhead inside the clip first.'); } },
          { label: 'Transitions…', act: () => st.openTool.set('transitions') }] : []),
        this.sep,
      ];
    } else if (type === 'title') {
      own = [
        { label: 'Duplicate', key: 'duplicate', act: () => st.duplicateTitle(id) },
        { label: 'Add keyframe at playhead', key: 'key', act: () => { if (!st.addKeyHere()) st.notify('Put the playhead inside the text first.'); } },
        this.sep,
      ];
    } else if (type === 'fx') {
      const f = (d.fx ?? []).find((x) => x.id === id)!;
      own = [{ label: f.on === false ? 'Turn on' : 'Turn off', act: () => st.updateFx(id, { on: f.on === false }) }, this.sep];
    } else {
      own = [{ label: 'Play from this line', act: () => { this.engine.seek(start); this.engine.play(); } }, this.sep];
    }
    const name = type === 'clip' ? this.nameOf(st.clip(id)!) : type === 'title' ? d.titles.find((x) => x.id === id)!.text : type === 'lyric' ? d.lyrics.find((x) => x.id === id)!.text : this.fxName((d.fx ?? []).find((x) => x.id === id)!.kind);
    this.menus.show(e, [...own, ...common], name);
  }
  /** Zoom so the picked items fill the view. */
  zoomSel() {
    const sp = this.store.pickSpan();
    if (!sp) { this.fit(); return; }
    const el = this.body().nativeElement, len = Math.max(0.5, sp[1] - sp[0]);
    this.setPps((el.clientWidth - HD - 80) / len);
    requestAnimationFrame(() => { el.scrollLeft = Math.max(0, sp[0] * this.pps() - 40); });
  }
  private cmdFx = effect(() => {
    const c = this.store.tlCmd();
    if (!c) return;
    untracked(() => { if (c.k === 'fit') this.fit(); else if (c.k === 'sel') this.zoomSel(); });
  });

  /* --------------------------- drag from the library (pointer events) --------------------------- */
  readonly dropTrack = signal<string | null>(null);
  readonly dropAt = signal<number | null>(null);
  private laneUnder(x: number, y: number): string | null {
    const el = document.elementFromPoint(x, y)?.closest('[data-track]') as HTMLElement | null;
    return el?.dataset['track'] ?? null;
  }
  private dragFx = effect(() => {
    const d = this.store.mediaDrag();
    if (!d) { untracked(() => { this.dropTrack.set(null); this.dropAt.set(null); }); return; }
    const tr = this.laneUnder(d.x, d.y);
    const t = untracked(() => this.store.track(tr ?? ''));
    const fits = !!t && (t.kind === 'audio') === (d.kind === 'audio');
    untracked(() => {
      this.dropTrack.set(fits ? tr : null);
      this.dropAt.set(fits ? this.snap(this.timeAt(d.x), this.snapPoints()) : null);
    });
  });
  @HostListener('document:pointerup', ['$event'])
  mediaDrop(e: PointerEvent) {
    const d = this.store.mediaDrag();
    if (!d) return;
    const tr = this.dropTrack(), at = this.dropAt();
    if (tr && at !== null) {
      this.store.addToTimeline(d.id, { track: tr, start: Math.max(0, at) });
    } else if (this.laneUnder(e.clientX, e.clientY)) {
      this.store.notify(d.kind === 'audio' ? 'Music goes on an audio track.' : 'Pictures and videos go on a video track.');
    }
  }

  /* --------------------------- drop from library --------------------------- */
  drop(e: DragEvent, track: string) {
    e.preventDefault();
    const id = e.dataTransfer?.getData('application/x-vedit-media');
    if (!id) return;
    const t = this.snap(this.timeAt(e.clientX), this.snapPoints());
    this.store.addToTimeline(id, { track, start: t });
  }
}
