import { Component, computed, inject, signal } from '@angular/core';
import { Store } from '../core/store';
import { Exporter } from '../core/exporter';
import { Api, JobView } from '../core/tauri';

@Component({
  selector: 've-export',
  template: `
  <div class="status" [class.bad]="!ex.ff().ok && api.isTauri()">
    <span class="dot"></span>
    @if (!api.isTauri()) { Browser preview: exporting needs the desktop app. }
    @else if (ex.ff().ok) { {{ ex.ff().version }} }
    @else { FFmpeg not found. Reinstall V Edit or put ffmpeg.exe and ffprobe.exe next to V Edit.exe. }
  </div>

  <div class="sec">Video</div>
  <div class="field"><label>Shape</label>
    <select [value]="s().shape" (change)="ex.set({shape: $any($event.target).value})" aria-label="Shape">
      <option value="project" [selected]="s().shape === 'project'">Same as project ({{ store.doc().aspect }})</option>
      <option value="wide" [selected]="s().shape === 'wide'">Wide 16:9 (YouTube, TV, computer)</option>
      <option value="tall" [selected]="s().shape === 'tall'">Tall 9:16 (phone)</option>
      <option value="square" [selected]="s().shape === 'square'">Square 1:1 (Instagram, Facebook)</option>
      <option value="portrait" [selected]="s().shape === 'portrait'">Portrait 4:5 (Instagram feed)</option></select></div>
  <div class="field"><label>Resolution</label>
    <select [value]="s().res" (change)="ex.set({res: $any(+$any($event.target).value)})" aria-label="Resolution">
      <option value="720" [selected]="s().res === 720">720p</option><option value="1080" [selected]="s().res === 1080">1080p</option>
      <option value="2160" [disabled]="!ex.can4k()" [selected]="s().res === 2160">4K {{ ex.can4k() ? '' : '(needs a faster PC or GPU)' }}</option></select></div>
  <div class="field"><label>Frame rate</label>
    <select [value]="s().fps" (change)="ex.set({fps: $any(+$any($event.target).value)})" aria-label="Frame rate">
      <option value="30" [selected]="s().fps === 30">30 fps</option><option value="60" [selected]="s().fps === 60">60 fps</option></select></div>
  <div class="field"><label>Quality</label>
    <select [value]="s().quality" (change)="ex.set({quality: $any($event.target).value})" aria-label="Quality">
      <option value="fast" [selected]="s().quality === 'fast'">Small file</option><option value="standard" [selected]="s().quality === 'standard'">Standard</option><option value="high" [selected]="s().quality === 'high'">High</option></select></div>
  <div class="field"><label>Encoder</label>
    <select [value]="s().encoder" (change)="ex.set({encoder: $any($event.target).value})" aria-label="Encoder">
      <option value="cpu" [selected]="s().encoder === 'cpu'">CPU (works everywhere)</option>
      <option value="gpu" [disabled]="!ex.ff().hw.length" [selected]="s().encoder === 'gpu'">GPU {{ ex.ff().hw.length ? '(' + ex.ff().hw[0].replace('h264_','') + ', falls back to CPU)' : '(not available)' }}</option></select></div>
  @if (s().res === 2160) { <p class="mute small">4K renders slowly and uses a lot of memory. A GPU encoder helps.</p> }

  <div class="sec">Output folder</div>
  <div class="row"><input readonly [value]="s().outDir" placeholder="Choose a folder" aria-label="Output folder" style="flex:1" /><button (click)="ex.chooseFolder()">Browse…</button></div>

  <div class="sec">Export</div>
  <div class="row col">
    <button class="pri big" (click)="ex.exportFull(false)" [disabled]="busy()">Export full video (MP4)</button>
    <button (click)="ex.exportFull(true)" [disabled]="busy()" title="Renders only the first 20 seconds so you can check fonts, logo and quality quickly">Test export (first 20 s)</button>
  </div>
  <div class="part">
    <span class="mute small">Only a part: from</span>
    <input class="t" [value]="from()" (change)="from.set($any($event.target).value)" placeholder="0:00" aria-label="Export from" />
    <span class="mute small">to</span>
    <input class="t" [value]="to()" (change)="to.set($any($event.target).value)" placeholder="end" aria-label="Export to" />
    <button class="sm" (click)="part()" [disabled]="busy()">Export part</button>
  </div>
  @if (ex.prep()) { <p class="mute small">{{ ex.prep() }}…</p> }

  <div class="sec">Shorts ({{ store.doc().shorts.length }})</div>
  @if (store.doc().shorts.length) {
    @for (sh of store.doc().shorts; track sh.id) {
      <label class="chk"><input type="checkbox" [checked]="picked().has(sh.id)" (change)="toggle(sh.id)" /> {{ sh.name }} <span class="mute small">{{ (sh.end - sh.start).toFixed(1) }} s</span></label>
    }
    <div class="row" style="margin-top:6px">
      <button class="pri" [disabled]="busy() || !picked().size" (click)="ex.exportShorts(pickedList())">Export {{ picked().size }} Short(s)</button>
      <button class="sm" (click)="all()">Select all</button>
    </div>
  } @else { <p class="mute small">Add Shorts in the Shorts tab on the left.</p> }

  <div class="sec">Extras</div>
  <div class="row">
    <button (click)="ex.exportStill()" [disabled]="busy()" title="Saves the frame at the playhead as a PNG, with lyrics and logo">Save thumbnail (PNG)</button>
    <button (click)="ex.exportSrt()" title="Subtitle file for YouTube captions">Subtitles (.srt)</button>
  </div>

  <div class="sec">Render queue
    @if (ex.jobs().length) { <button class="sm ghost" style="float:right" (click)="clear()">Clear finished</button> }</div>
  @for (j of ex.jobs(); track j.id) {
    <div class="job" [class]="j.status">
      <div class="r1"><span class="nm" [title]="j.output">{{ j.name }}</span><span class="chip">{{ label(j) }}</span></div>
      @if (j.status === 'running' || j.status === 'queued') {
        <div class="bar"><i [style.width.%]="j.progress"></i></div>
        <div class="r2"><span class="mute small">{{ j.status === 'queued' ? 'Waiting…' : j.progress.toFixed(0) + '%' }}</span>
          <button class="sm danger" (click)="api.queueCancel(j.id)">Cancel</button></div>
      }
      @if (j.status === 'done') {
        <div class="r2"><span class="mute small nm" [title]="j.output">{{ j.output }}</span><button class="sm" (click)="api.reveal(j.output)">Show in folder</button><button class="sm ghost" (click)="api.queueRemove(j.id)" aria-label="Remove from list">×</button></div>
      }
      @if (j.note) { <div class="warn small">{{ j.note }}</div> }
      @if (j.status === 'failed') {
        <div class="err small">{{ j.error }}</div>
        <div class="r2"><button class="sm" (click)="logOf.set(logOf() === j.id ? '' : j.id)">{{ logOf() === j.id ? 'Hide' : 'Show' }} details</button><button class="sm ghost" (click)="api.queueRemove(j.id)">Remove</button></div>
        @if (logOf() === j.id) { <pre>{{ j.log }}</pre> }
      }
      @if (j.status === 'cancelled') { <div class="r2"><span class="mute small">Cancelled</span><button class="sm ghost" (click)="api.queueRemove(j.id)">Remove</button></div> }
    </div>
  } @empty { <p class="mute small">Nothing is rendering. Exports you start appear here, one after another.</p> }`,
  styles: [`
    .status{display:flex;gap:8px;align-items:center;font-size:11px;color:var(--mute);background:var(--bg2);padding:6px 8px;border-radius:7px;margin-bottom:8px}
    .dot{width:8px;height:8px;border-radius:50%;background:var(--ok);flex:none}
    .status.bad{color:var(--err)}.status.bad .dot{background:var(--err)}
    .row{display:flex;gap:6px;align-items:center;flex-wrap:wrap}.col{flex-direction:column;align-items:stretch}
    .big{padding:9px}
    .part{display:flex;gap:6px;align-items:center;margin-top:8px}.part .t{width:72px}
    .chk{display:flex;gap:6px;align-items:center;padding:2px 0}
    .job{border:1px solid var(--line);background:var(--bg2);border-radius:8px;padding:8px;margin-bottom:6px;display:grid;gap:5px}
    .job.failed{border-color:var(--err)}.job.done{border-color:#2c6b52}
    .r1,.r2{display:flex;gap:6px;align-items:center}.nm{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .bar{height:6px;background:var(--bg0);border-radius:4px;overflow:hidden}.bar i{display:block;height:100%;background:var(--ac)}
    .err{color:var(--err);white-space:pre-wrap;user-select:text}.warn{color:var(--warn)}
    pre{margin:0;max-height:180px;overflow:auto;background:var(--bg0);padding:6px;border-radius:6px;font-size:10px;white-space:pre-wrap;user-select:text}
  `],
})
export class ExportPanel {
  store = inject(Store);
  ex = inject(Exporter);
  api = Api;
  picked = signal(new Set<string>());
  from = signal('');
  to = signal('');
  logOf = signal('');
  s = computed(() => this.ex.settings());
  busy = computed(() => !!this.ex.prep());
  pickedList = () => this.store.doc().shorts.filter((x) => this.picked().has(x.id)).map((x) => x.id);
  toggle(id: string) { const n = new Set(this.picked()); n.has(id) ? n.delete(id) : n.add(id); this.picked.set(n); }
  all() { this.picked.set(new Set(this.store.doc().shorts.map((x) => x.id))); }
  clear() { Api.queueClearFinished(); }
  part() {
    const p = (v: string, def: number) => { const x = v.trim().split(':').map(Number); if (!v.trim() || x.some(isNaN)) return def; return x.length === 2 ? x[0] * 60 + x[1] : x[0]; };
    this.ex.exportRange(p(this.from(), 0), p(this.to(), this.store.duration()));
  }
  label(j: JobView) { return { queued: 'Queued', running: 'Rendering', done: 'Done', failed: 'Failed', cancelled: 'Cancelled' }[j.status]; }
}
