import { Component, ElementRef, HostListener, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { Store } from '../core/store';
import { Engine } from '../core/engine';
import { Clip, Lyric, Short, Title } from '../core/models';
import { Api } from '../core/tauri';
import { Wave } from '../ui/ui';
import { Icon } from '../ui/icons';
import { effEnd } from '../core/lyrics';
import { TransPicker } from './transition-picker';
import { Settings } from '../core/settings';
import { Fx, fxDef } from '../core/effects';
import { transDef } from '../core/transitions';

const HD = 176; // header column width

type Drag =
  | { kind: 'clip'; mode: 'move' | 'l' | 'r'; id: string; x0: number; start0: number; len0: number; moved: boolean }
  | { kind: 'lyric'; mode: 'move' | 'l' | 'r'; id: string; x0: number; start0: number; end0: number; hadEnd: boolean; words0: (number | null)[] | null; segs0: (number | null)[] | null }
  | { kind: 'seg'; id: string; seg: number; x0: number; t0: number }
  | { kind: 'range'; id: string; t0: number }
  | { kind: 'vol'; id: string; i: number; lane: DOMRect; start: number }
  | { kind: 'multi'; x0: number; base: Map<string, number>; moved: boolean }
  | { kind: 'short'; mode: 'move' | 'l' | 'r'; id: string; x0: number; start0: number; end0: number }
  | { kind: 'fx'; mode: 'move' | 'l' | 'r'; id: string; x0: number; start0: number; end0: number }
  | { kind: 'title'; mode: 'move' | 'l' | 'r'; id: string; x0: number; start0: number; end0: number }
  | { kind: 'ruler' };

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
    <button class="sm ghost" (click)="store.addTrack('video')" title="Add a video track">+ Video track</button>
    <button class="sm ghost" (click)="store.addTrack('audio')" title="Add an audio track">+ Audio track</button>
    <span class="sp"></span>
    <span class="tc">{{ clock(store.time()) }}</span>
    <span class="div"></span>
    <button class="ib" (click)="zoomBy(1/1.4)" title="Zoom out (Ctrl+scroll)" aria-label="Zoom out"><ve-icon name="zoomOut" /></button>
    <input type="range" min="0" max="100" [value]="zoomPos()" (input)="setZoomPos(+$any($event.target).value)" aria-label="Timeline zoom" style="width:110px"/>
    <button class="ib" (click)="zoomBy(1.4)" title="Zoom in (Ctrl+scroll)" aria-label="Zoom in"><ve-icon name="zoomIn" /></button>
    <button class="ib" (click)="fit()" title="Fit the whole project" aria-label="Fit"><ve-icon name="fit" /></button>
  </div>
  <div class="body" #body (wheel)="onWheel($event)">
    <div class="inner" [style.width.px]="HD + laneW()">
      <div class="tr ruler">
        <div class="hd"></div>
        <div class="lane" (pointerdown)="rulerDown($event)">
          @for (tk of ticks(); track tk.t) { <span class="tick" [style.left.px]="tk.t*pps()"><b>{{ tk.label }}</b></span> }
          @if (settings.beatShow()) { @for (b of beatsShown(); track $index) { <i class="beat" [style.left.px]="b * pps()"></i> } }
        </div>
      </div>
      <div class="tr shorts">
        <div class="hd"><ve-icon name="shorts" [size]="13" /> Shorts</div>
        <div class="lane">
          @for (s of store.doc().shorts; track s.id) {
            <div class="blk short" [class.sel]="isSel('short', s.id)" [class.act]="store.activeShort() === s.id"
                 [style.left.px]="s.start*pps()" [style.width.px]="(s.end-s.start)*pps()" (pointerdown)="shortDown($event, s)">
              <i class="h l"></i>{{ s.name }}<i class="h r"></i>
            </div>
          }
        </div>
      </div>
      <div class="tr ttl">
        <div class="hd"><ve-icon name="text" [size]="13" /> <span class="nm">Text</span>
          <button class="ib s lk" [class.on]="store.doc().textLocked" (click)="store.toggleLock('text')" [title]="store.doc().textLocked ? 'Unlock the Text row' : 'Lock the Text row: its texts cannot be changed'" aria-label="Lock Text row"><ve-icon [name]="store.doc().textLocked ? 'lock' : 'unlock'" [size]="13" /></button></div>
        <div class="lane">
          @for (t of store.doc().titles; track t.id) {
            <div class="blk title" [class.stk]="t.kind === 'sticker'" [class.sel]="isSel('title', t.id)" [style.left.px]="t.start*pps()"
                 [style.width.px]="Math.max(8, (t.end-t.start)*pps())" (pointerdown)="titleDown($event, t)" [title]="t.text">
              <i class="h l"></i><span>{{ t.text }}</span><i class="h r"></i>
              @for (k of t.keys ?? []; track $index) { <i class="kf" [style.left.px]="k.t * pps()" (pointerdown)="keyDown($event, t.start + k.t)" title="Keyframe · click to go there"></i> }
            </div>
          }
        </div>
      </div>
      @for (lt of store.doc().lyricTracks; track lt.id; let li = $index) {
        <div class="tr lyr" [attr.data-ltrack]="lt.id" [class.cur]="lt.id === store.curTrackId()">
          <div class="hd" (click)="store.curTrack.set(lt.id)" [title]="lt.name + ': click to edit its look on the right'"><ve-icon name="lyrics" [size]="13" /> <span class="nm">{{ lt.name }}</span>
            <button class="ib s lk" [class.on]="lt.locked" (click)="$event.stopPropagation(); store.toggleLock(lt.id)" [title]="lt.locked ? 'Unlock ' + lt.name : 'Lock ' + lt.name + ': its lines and look cannot be changed'" [attr.aria-label]="'Lock ' + lt.name"><ve-icon [name]="lt.locked ? 'lock' : 'unlock'" [size]="13" /></button></div>
          <div class="lane">
            @for (l of lyricsOn(lt.id); track l.id) {
              <div class="blk lyric" [class.l2]="li % 2 === 1" [class.sel]="isSel('lyric', l.id)" [style.left.px]="l.start!*pps()"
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
      <div class="tr fxr" [class.locked]="store.doc().fxLocked">
        <div class="hd"><ve-icon name="sparkle" [size]="13" /> <span class="nm">Effects</span>
          <button class="ib s lk" [class.on]="store.doc().fxLocked" (click)="store.toggleLock('fx')" [title]="store.doc().fxLocked ? 'Unlock the Effects row' : 'Lock the Effects row'" aria-label="Lock Effects row"><ve-icon [name]="store.doc().fxLocked ? 'lock' : 'unlock'" [size]="13" /></button></div>
        <div class="lane">
          @for (f of store.doc().fx ?? []; track f.id) {
            <div class="blk fxb" [class.off]="f.on === false" [class.sel]="isSel('fx', f.id)" [style.left.px]="f.start*pps()" [style.width.px]="Math.max(8, (f.end-f.start)*pps())" (pointerdown)="fxDown($event, f)" [title]="fxName(f.kind) + (f.on === false ? ' (off)' : '')">
              <i class="h l"></i><span>✦ {{ fxName(f.kind) }}</span><i class="h r"></i>
            </div>
          }
        </div>
      </div>
      @for (t of store.doc().tracks; track t.id) {
        <div class="tr trk" [class.locked]="t.locked" [class.aud]="t.kind==='audio'" [class.big]="t.kind==='audio' && store.selectedClip()?.track === t.id" [attr.data-track]="t.id">
          <div class="hd">
            <ve-icon [name]="t.kind === 'audio' ? 'audio' : 'video'" [size]="13" />
            <span class="nm">{{ t.name }}</span>
            <button class="ib s lk" [class.on]="t.locked" (click)="store.toggleLock(t.id)" [title]="t.locked ? 'Unlock ' + t.name : 'Lock ' + t.name + ': its clips cannot be moved, trimmed, cut or deleted'" [attr.aria-label]="'Lock ' + t.name"><ve-icon [name]="t.locked ? 'lock' : 'unlock'" [size]="13" /></button>
            <button class="ib s" [class.on]="t.muted" (click)="store.setTrack(t.id, {muted: !t.muted})" [title]="t.muted ? 'Unmute track' : 'Mute track sound'" [attr.aria-label]="'Mute ' + t.name"><ve-icon [name]="t.muted ? 'mute' : 'volume'" [size]="13" /></button>
            <button class="ib s" (click)="store.rippleTrack(t.id)" title="Close gaps on this track" [attr.aria-label]="'Close gaps on ' + t.name"><ve-icon name="gap" [size]="13" /></button>
            <button class="ib s" (click)="store.removeTrack(t.id)" title="Remove this track (asks first if it has clips)" [attr.aria-label]="'Remove ' + t.name"><ve-icon name="close" [size]="13" /></button>
          </div>
          <div class="lane" [attr.data-track]="t.id" [class.dropok]="dropTrack() === t.id" (dragover)="$event.preventDefault()" (drop)="drop($event, t.id)" (pointerdown)="laneDown($event)">
            @if (dropTrack() === t.id && dropAt() !== null) { <i class="dropmark" [style.left.px]="dropAt()! * pps()"></i> }
            @for (c of clipsOf(t.id); track c.id) {
              <div class="clip" [class.sel]="isSel('clip', c.id)" [class.audio]="t.kind==='audio'"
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
                @if (c.transitionIn) { <span class="tin" [style.width.px]="Math.max(10, c.transitionIn.duration*pps())" title="Transition in: {{c.transitionIn.kind}}"></span> }
                <span class="lbl">@if (c.speed !== 1) { <b class="bdg">{{ c.speed }}×</b> }@if (c.loop) { <b class="bdg">⟳</b> }{{ nameOf(c) }}@if (missing(c)) { <b class="miss"> ⚠ missing</b> }</span>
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
    .tr:hover .hd .ib.s,.hd .ib.s.on{display:inline-grid}
    .body{flex:1;overflow:auto;position:relative;min-height:0}
    .inner{position:relative;min-width:100%}
    .tr{display:flex;align-items:stretch;border-bottom:1px solid var(--line);height:54px}
    .tr.ruler{height:26px;position:sticky;top:0;z-index:7;background:var(--bg2)}
    .tr.shorts{height:26px}.tr.lyr{height:34px}.tr.ttl{height:30px}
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
    if (s.type === 'clip') this.store.removeClip(s.id); else if (s.type === 'title') this.store.removeTitle(s.id);
    else if (s.type === 'lyric') this.store.removeLyric(s.id); else this.store.removeShort(s.id);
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
  rulerDown(e: PointerEvent) {
    e.preventDefault();
    this.drag = { kind: 'ruler' };
    this.engine.seek(this.timeAt(e.clientX));
    this.listen();
  }
  laneDown(e: PointerEvent) {
    if ((e.target as HTMLElement).classList.contains('lane')) this.store.selection.set(null);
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
    this.drag = { kind: 'clip', mode, id: c.id, x0: e.clientX, start0: c.start, len0: c.length, moved: false };
    this.store.beginGesture();
    this.listen();
  }
  lyricDown(e: PointerEvent, l: Lyric) {
    e.preventDefault(); e.stopPropagation();
    if (this.lockedPick('lyric', l.id)) return;
    const t = e.target as HTMLElement;
    const mode = t.classList.contains('l') ? 'l' : t.classList.contains('r') ? 'r' : 'move';
    if (e.ctrlKey || e.metaKey) { this.store.toggleMulti('lyric', l.id); return; }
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
    this.store.selection.set({ type: 'fx', id: f.id });
    if (this.store.doc().fxLocked) { this.store.notify('Effects is locked. Click its 🔒 to unlock it.'); return; }
    const t = e.target as HTMLElement;
    const mode = t.classList.contains('l') ? 'l' : t.classList.contains('r') ? 'r' : 'move';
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
    if (this.lockedPick('title', ti.id)) return;
    const t = e.target as HTMLElement;
    const mode = t.classList.contains('l') ? 'l' : t.classList.contains('r') ? 'r' : 'move';
    if (e.ctrlKey || e.metaKey) { this.store.toggleMulti('title', ti.id); return; }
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
    const d = this.store.doc(), base = new Map<string, number>();
    for (const p of this.store.picked()) {
      const c = d.clips.find((x) => x.id === p.id); if (c) base.set(c.id, c.start);
      const t = d.titles.find((x) => x.id === p.id); if (t) base.set(t.id, t.start);
    }
    this.drag = { kind: 'multi', x0: e.clientX, base, moved: false };
    this.store.beginGesture();
    this.listen();
    return true;
  }

  private listen() {
    const move = (e: PointerEvent) => this.onMove(e);
    const up = () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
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
      const minStart = Math.min(...d.base.values());
      this.store.movePicked(Math.max(-minStart, dt), d.base);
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
        let track = clip?.track;
        if (under) {
          const tid = under.dataset['track']!;
          const want = this.store.track(tid), kind = this.store.media(clip?.mediaId ?? '')?.kind;
          if (want && ((kind === 'audio') === (want.kind === 'audio'))) track = tid;
        }
        this.store.moveClip(d.id, Math.max(0, s), track);
      } else if (d.mode === 'l') this.store.trimLeft(d.id, this.snap(d.start0 + dt, pts));
      else this.store.trimRight(d.id, this.snap(d.start0 + d.len0 + dt, pts));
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
