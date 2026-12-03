import { Component, ElementRef, computed, effect, inject, signal, viewChild } from '@angular/core';
import { Store } from '../core/store';
import { Engine } from '../core/engine';
import { Clip, Lyric, Short } from '../core/models';
import { Api } from '../core/tauri';
import { Wave } from '../ui/ui';
import { effEnd } from '../core/lyrics';

const HD = 150; // header column width

type Drag =
  | { kind: 'clip'; mode: 'move' | 'l' | 'r'; id: string; x0: number; start0: number; len0: number; moved: boolean }
  | { kind: 'lyric'; mode: 'move' | 'l' | 'r'; id: string; x0: number; start0: number; end0: number; hadEnd: boolean }
  | { kind: 'short'; mode: 'move' | 'l' | 'r'; id: string; x0: number; start0: number; end0: number }
  | { kind: 'ruler' };

@Component({
  selector: 've-timeline',
  imports: [Wave],
  template: `
  <div class="bar">
    <button class="sm" (click)="store.splitAtPlayhead() || store.notify('Move the playhead over a clip first.')" title="Split at playhead (S)">✂ Split</button>
    <button class="sm danger" [disabled]="!store.selectedClip()" (click)="del()" title="Delete (Del)">🗑 Delete</button>
    <button class="sm" [disabled]="!store.selectedClip()" (click)="dup()">⧉ Duplicate</button>
    <button class="sm" [class.on]="store.selectedClip()?.loop" [disabled]="!canLoop()" (click)="toggleLoop()" title="Loop clip (L)">⟳ Loop</button>
    <span class="gap"></span>
    <button class="sm" [class.on]="store.snapOn()" (click)="store.snapOn.set(!store.snapOn())" title="Snap to edges and playhead">🧲 Snap</button>
    <button class="sm" (click)="store.addTrack('video')">+ Video track</button>
    <button class="sm" (click)="store.addTrack('audio')">+ Audio track</button>
    <span class="sp"></span>
    <button class="sm ghost" (click)="zoomBy(1/1.4)" aria-label="Zoom out">−</button>
    <input type="range" min="0" max="100" [value]="zoomPos()" (input)="setZoomPos(+$any($event.target).value)" aria-label="Timeline zoom" style="width:130px"/>
    <button class="sm ghost" (click)="zoomBy(1.4)" aria-label="Zoom in">+</button>
    <button class="sm" (click)="fit()">Fit</button>
  </div>
  <div class="body" #body (wheel)="onWheel($event)">
    <div class="inner" [style.width.px]="HD + laneW()">
      <div class="tr ruler">
        <div class="hd"></div>
        <div class="lane" (pointerdown)="rulerDown($event)">
          @for (tk of ticks(); track tk.t) { <span class="tick" [style.left.px]="tk.t*pps()"><b>{{ tk.label }}</b></span> }
        </div>
      </div>
      <div class="tr shorts">
        <div class="hd">Shorts</div>
        <div class="lane">
          @for (s of store.doc().shorts; track s.id) {
            <div class="blk short" [class.sel]="isSel('short', s.id)" [class.act]="store.activeShort() === s.id"
                 [style.left.px]="s.start*pps()" [style.width.px]="(s.end-s.start)*pps()" (pointerdown)="shortDown($event, s)">
              <i class="h l"></i>{{ s.name }}<i class="h r"></i>
            </div>
          }
        </div>
      </div>
      <div class="tr lyr">
        <div class="hd">Lyrics</div>
        <div class="lane">
          @for (l of timedLyrics(); track l.id) {
            <div class="blk lyric" [class.sel]="isSel('lyric', l.id)" [style.left.px]="l.start!*pps()"
                 [style.width.px]="Math.max(8, (lEnd(l)-l.start!)*pps())" (pointerdown)="lyricDown($event, l)" [title]="l.text">
              <i class="h l"></i><span>{{ l.text }}</span><i class="h r"></i>
            </div>
          }
        </div>
      </div>
      @for (t of store.doc().tracks; track t.id) {
        <div class="tr trk" [class.aud]="t.kind==='audio'" [attr.data-track]="t.id">
          <div class="hd">
            <span class="nm">{{ t.name }}</span>
            <button class="sm ghost" [class.on]="t.muted" (click)="store.setTrack(t.id, {muted: !t.muted})" [title]="t.muted ? 'Unmute track' : 'Mute track audio'" [attr.aria-label]="'Mute ' + t.name">{{ t.muted ? '🔇' : '🔊' }}</button>
            <button class="sm ghost" (click)="store.rippleTrack(t.id)" title="Close gaps on this track" [attr.aria-label]="'Close gaps on ' + t.name">⇥</button>
            <button class="sm ghost" (click)="store.removeTrack(t.id)" title="Remove empty track" [attr.aria-label]="'Remove ' + t.name">×</button>
          </div>
          <div class="lane" (dragover)="$event.preventDefault()" (drop)="drop($event, t.id)" (pointerdown)="laneDown($event)">
            @for (c of clipsOf(t.id); track c.id) {
              <div class="clip" [class.sel]="isSel('clip', c.id)" [class.audio]="t.kind==='audio'"
                   [style.left.px]="c.start*pps()" [style.width.px]="c.length*pps()"
                   [style.background-image]="thumbOf(c)" (pointerdown)="clipDown($event, c)" [title]="nameOf(c)">
                @if (t.kind==='audio' || c.audioOn) {
                  <canvas class="wv" [wave]="peaksOf(c)" [inPoint]="c.inPoint" [region]="c.region" [lead]="c.lead" [length]="c.length" [pps]="pps()" [version]="store.peaksVersion()"></canvas>
                }
                @if (c.transitionIn) { <span class="tin" [style.width.px]="Math.max(10, c.transitionIn.duration*pps())" title="Transition in: {{c.transitionIn.kind}}"></span> }
                <span class="lbl">{{ nameOf(c) }}@if (c.loop) { <b> ⟳</b> }@if (missing(c)) { <b class="miss"> ⚠ missing</b> }</span>
                <i class="h l"></i><i class="h r"></i>
              </div>
            }
          </div>
        </div>
      }
      <div class="ph" [style.left.px]="HD + store.time()*pps()"><i></i></div>
    </div>
  </div>`,
  styles: [`
    :host{display:flex;flex-direction:column;min-height:0;height:100%;background:var(--bg1);border-top:1px solid var(--line)}
    .bar{display:flex;gap:6px;align-items:center;padding:5px 10px;border-bottom:1px solid var(--line);flex-wrap:nowrap;overflow:hidden}
    .gap{width:10px}
    .body{flex:1;overflow:auto;position:relative;min-height:0}
    .inner{position:relative;min-width:100%}
    .tr{display:flex;align-items:stretch;border-bottom:1px solid var(--line);height:54px}
    .tr.ruler{height:26px;position:sticky;top:0;z-index:7;background:var(--bg2)}
    .tr.shorts{height:26px}.tr.lyr{height:38px}
    .hd{position:sticky;left:0;z-index:6;flex:0 0 ${HD}px;width:${HD}px;background:var(--bg2);border-right:1px solid var(--line);display:flex;align-items:center;gap:2px;padding:0 6px;font-size:12px;color:var(--ink2)}
    .tr.ruler .hd{z-index:8}
    .nm{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .lane{position:relative;flex:1}
    .tr.trk .lane{background:repeating-linear-gradient(90deg,transparent 0 99px,rgba(255,255,255,.025) 99px 100px)}
    .tr.aud .lane{background-color:rgba(139,92,246,.04)}
    .tick{position:absolute;top:0;bottom:0;border-left:1px solid var(--line2);padding-left:4px;font-size:10px;color:var(--mute)}
    .tick b{font-weight:500;position:relative;top:6px}
    .ruler .lane{cursor:pointer}
    .clip{position:absolute;top:4px;height:44px;border-radius:6px;background:#3b2f78 center/auto 100% repeat-x;border:1px solid #6d5bd0;overflow:hidden;cursor:grab;touch-action:none}
    .clip.audio{background:#1f3b4d;border-color:#3d7a9c}
    .clip.sel{border-color:#fff;box-shadow:0 0 0 1px var(--ac2),0 0 12px rgba(167,139,250,.5)}
    .clip .lbl{position:absolute;left:6px;top:3px;right:6px;font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-shadow:0 1px 3px #000;pointer-events:none}
    .clip .wv{position:absolute;left:0;bottom:2px;width:100%;height:26px;pointer-events:none}
    .clip .miss{color:#fbbf24}
    .tin{position:absolute;left:0;top:0;bottom:0;background:linear-gradient(90deg,rgba(255,255,255,.55),rgba(255,255,255,0));pointer-events:none}
    .h{position:absolute;top:0;bottom:0;width:7px;cursor:ew-resize;z-index:2}
    .h.l{left:0}.h.r{right:0}
    .h:hover{background:rgba(255,255,255,.35)}
    .blk{position:absolute;top:3px;bottom:3px;border-radius:5px;font-size:11px;padding:2px 8px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;touch-action:none;cursor:grab}
    .blk.short{background:#5b3b8f;border:1px solid #a77be6}
    .blk.short.act{background:#7c3aed}
    .blk.lyric{background:#17483f;border:1px solid #2fa58b;top:4px;bottom:4px}
    .blk.sel{border-color:#fff;box-shadow:0 0 0 1px var(--ac2)}
    .blk span{pointer-events:none}
    .ph{position:absolute;top:0;bottom:0;width:0;z-index:9;pointer-events:none;border-left:2px solid #f43f5e}
    .ph i{position:absolute;top:0;left:-7px;border:6px solid transparent;border-top:9px solid #f43f5e}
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

  /* ------------------------------ helpers ------------------------------ */
  clipsOf(track: string): Clip[] { return this.store.doc().clips.filter((c) => c.track === track); }
  nameOf(c: Clip) { return this.store.media(c.mediaId)?.name ?? '(missing media)'; }
  missing(c: Clip) { return !!this.store.media(c.mediaId)?.missing; }
  thumbOf(c: Clip) { const m = this.store.media(c.mediaId); return m?.thumb && m.kind !== 'audio' ? `url("${Api.toUrl(m.thumb)}")` : 'none'; }
  peaksOf(c: Clip) { return this.store.peaks.get(c.mediaId); }
  lEnd(l: Lyric) { return effEnd(this.store.doc().lyrics, l, this.store.duration()); }
  isSel(type: string, id: string) { const s = this.store.selection(); return s?.type === type && s.id === id; }
  canLoop() { const c = this.store.selectedClip(); return !!c && this.store.media(c.mediaId)?.kind !== 'image'; }
  toggleLoop() { const c = this.store.selectedClip(); if (c) this.store.setLoop(c.id, !c.loop); }
  del() { const c = this.store.selectedClip(); if (c) this.store.removeClip(c.id); }
  dup() { const c = this.store.selectedClip(); if (c) this.store.duplicateClip(c.id); }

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
  clipDown(e: PointerEvent, c: Clip) {
    e.preventDefault(); e.stopPropagation();
    const t = e.target as HTMLElement;
    const mode = t.classList.contains('l') ? 'l' : t.classList.contains('r') ? 'r' : 'move';
    this.store.selection.set({ type: 'clip', id: c.id });
    this.drag = { kind: 'clip', mode, id: c.id, x0: e.clientX, start0: c.start, len0: c.length, moved: false };
    this.store.beginGesture();
    this.listen();
  }
  lyricDown(e: PointerEvent, l: Lyric) {
    e.preventDefault(); e.stopPropagation();
    const t = e.target as HTMLElement;
    const mode = t.classList.contains('l') ? 'l' : t.classList.contains('r') ? 'r' : 'move';
    this.store.selection.set({ type: 'lyric', id: l.id });
    this.drag = { kind: 'lyric', mode, id: l.id, x0: e.clientX, start0: l.start!, end0: this.lEnd(l), hadEnd: l.end != null };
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
    const dt = (e.clientX - d.x0) / this.pps();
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
        this.store.updateLyric(d.id, { start: +s.toFixed(2), end: d.hadEnd ? +(d.end0 + delta).toFixed(2) : null });
      } else if (d.mode === 'l') {
        this.store.updateLyric(d.id, { start: +Math.max(0, Math.min(this.snap(d.start0 + dt, pts), d.end0 - 0.1)).toFixed(2) });
      } else {
        this.store.updateLyric(d.id, { end: +Math.max(d.start0 + 0.1, this.snap(d.end0 + dt, pts)).toFixed(2) });
      }
    } else if (d.kind === 'short') {
      const pts = this.snapPoints();
      if (d.mode === 'move') {
        const s = Math.max(0, this.snap(d.start0 + dt, pts)), len = d.end0 - d.start0;
        this.store.updateShort(d.id, { start: +s.toFixed(2), end: +(s + len).toFixed(2) });
      } else if (d.mode === 'l') this.store.updateShort(d.id, { start: +Math.max(0, Math.min(this.snap(d.start0 + dt, pts), d.end0 - 0.5)).toFixed(2) });
      else this.store.updateShort(d.id, { end: +Math.max(d.start0 + 0.5, this.snap(d.end0 + dt, pts)).toFixed(2) });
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
