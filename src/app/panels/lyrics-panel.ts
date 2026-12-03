import { Component, computed, effect, inject, signal } from '@angular/core';
import { Store } from '../core/store';
import { Engine } from '../core/engine';
import { Api } from '../core/tauri';
import { Exporter } from '../core/exporter';
import { lyricsFromTagText, makeLyrics, parseSrt, splitLines, timed } from '../core/lyrics';
import { Lyric } from '../core/models';

const fmt = (t: number | null) => (t == null ? '' : `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`);
const parseT = (v: string): number | null => {
  v = v.trim();
  if (!v) return null;
  const p = v.split(':').map(Number);
  if (p.some(isNaN)) return null;
  return p.length === 2 ? p[0] * 60 + p[1] : p[0];
};

@Component({
  selector: 've-lyrics',
  template: `
  <div class="scroll">
    <div class="sec">Add lyrics</div>
    <textarea rows="4" [value]="main()" (input)="main.set($any($event.target).value)" placeholder="Paste lyrics here, one line per row (Tamil or English)" aria-label="Lyrics, one line per row"></textarea>
    <details [open]="showSub()" (toggle)="showSub.set($any($event.target).open)">
      <summary class="mute small">English line below each Tamil line (optional)</summary>
      <textarea rows="3" [value]="sub()" (input)="sub.set($any($event.target).value)" placeholder="English words or transliteration, same order" aria-label="English lines"></textarea>
    </details>
    <div class="row wrap">
      <button class="pri" (click)="load()" [disabled]="!main().trim()">Load lines</button>
      <button (click)="importSrt()">Import SRT</button>
      <button (click)="fromTags()" [disabled]="!hasAudio()" title="Read lyrics stored inside the song file">From song tags</button>
      <button (click)="addLine()">+ Line</button>
    </div>

    <div class="sec">Timing</div>
    <div class="row wrap">
      <button class="pri" (click)="tapStart()" title="Enter">Tap start</button>
      <button (click)="tapEnd()" title="E">Tap end</button>
      <button (click)="store.shiftLyrics(-0.1)">All −0.1 s</button>
      <button (click)="store.shiftLyrics(0.1)">All +0.1 s</button>
    </div>
    <div class="row wrap" style="margin-top:6px">
      <button (click)="store.spreadEvenly()" title="Optional helper: fill untimed lines between timed ones">Spread evenly</button>
      <button class="danger" (click)="store.clearLyricTimes()">Clear times</button>
    </div>
    <p class="mute small">Play the song. Press <b>Enter</b> when a line starts and <b>E</b> when it ends. If you skip the end, the line ends when the next one starts. You can also drag lines on the timeline.</p>

    <div class="sec">{{ store.doc().lyrics.length }} lines · {{ timedCount() }} timed</div>
    @for (l of store.doc().lyrics; track l.id; let i = $index) {
      <div class="ly" [class.cur]="curId() === l.id" [class.sel]="selId() === l.id" [id]="'ly-' + l.id" (pointerdown)="select(l)">
        <div class="r1">
          <button class="n sm ghost" (click)="goto(l)" title="Jump to this line">{{ i + 1 }}</button>
          <input class="t" [value]="f(l.start)" (change)="setT(l, 'start', $any($event.target).value)" placeholder="start" aria-label="Start time" />
          <button class="sm" (click)="setNow(l, 'start')" title="Set start to playhead">S</button>
          <input class="t" [value]="f(l.end)" (change)="setT(l, 'end', $any($event.target).value)" placeholder="end" aria-label="End time" />
          <button class="sm" (click)="setNow(l, 'end')" title="Set end to playhead">E</button>
          <span class="sp"></span>
          <button class="sm ghost" (click)="play(l)" title="Play from here" aria-label="Play from this line">▶</button>
          <button class="sm ghost" (click)="store.moveLyric(l.id, -1)" aria-label="Move up">▲</button>
          <button class="sm ghost" (click)="store.moveLyric(l.id, 1)" aria-label="Move down">▼</button>
          <button class="sm ghost danger" (click)="store.removeLyric(l.id)" aria-label="Delete line">×</button>
        </div>
        <input class="tx tamil" [value]="l.text" (input)="store.updateLyric(l.id, {text: $any($event.target).value}, 'tx')" aria-label="Lyric text" placeholder="Lyric text" />
        @if (store.doc().lyricStyle.showSub) {
          <input class="tx" [value]="l.sub" (input)="store.updateLyric(l.id, {sub: $any($event.target).value}, 'sub')" aria-label="English line" placeholder="English line (optional)" />
        }
        @if (selId() === l.id) {
          <div class="row ov">
            <span class="mute small">This line only:</span>
            <label class="small">Size <input type="number" min="30" max="250" [value]="l.size ?? ''" placeholder="auto" (change)="ovr(l, 'size', $any($event.target).value)"></label>
            <label class="small">Height % <input type="number" min="5" max="95" [value]="l.y ?? ''" placeholder="auto" (change)="ovr(l, 'y', $any($event.target).value)"></label>
            <input type="color" [value]="l.color ?? store.doc().lyricStyle.color" (input)="store.updateLyric(l.id, {color: $any($event.target).value}, 'col')" aria-label="Line colour" />
            <button class="sm" (click)="store.updateLyric(l.id, {size: null, y: null, color: null})">Reset</button>
          </div>
        }
      </div>
    } @empty {
      <p class="mute">No lyrics yet. Paste them above and press <b>Load lines</b>.</p>
    }
  </div>`,
  styles: [`
    :host{display:block;height:100%;min-height:0}
    .scroll{height:100%;overflow:auto;padding:12px}
    .row{display:flex;gap:6px;align-items:center}.wrap{flex-wrap:wrap}
    textarea{margin-bottom:6px;font-family:inherit}
    details{margin:2px 0 8px}
    summary{cursor:pointer;margin-bottom:4px}
    .ly{border:1px solid var(--line);background:var(--bg2);border-radius:8px;padding:6px;margin-bottom:6px;display:grid;gap:4px}
    .ly.cur{border-color:var(--ok)}
    .ly.sel{border-color:var(--ac);background:var(--acbg)}
    .r1{display:flex;gap:4px;align-items:center}
    .n{min-width:26px;color:var(--mute)}
    .t{width:62px;font-variant-numeric:tabular-nums;padding:3px 5px;font-size:12px}
    .tx{width:100%;padding:4px 7px}
    .tamil{font-family:"Noto Sans Tamil","Nirmala UI",sans-serif;font-size:14px}
    .ov{flex-wrap:wrap;padding-top:2px}
    .ov input[type=number]{width:62px;padding:3px 5px}
  `],
})
export class LyricsPanel {
  store = inject(Store);
  engine = inject(Engine);
  exporter = inject(Exporter);
  main = signal('');
  sub = signal('');
  showSub = signal(false);
  f = fmt;
  timedCount = computed(() => timed(this.store.doc().lyrics).length);
  selId = computed(() => { const s = this.store.selection(); return s?.type === 'lyric' ? s.id : ''; });
  hasAudio = computed(() => this.store.doc().media.some((m) => m.kind === 'audio' && m.hasAudio && !m.missing));
  curId = computed(() => {
    const t = this.store.time(), d = this.store.doc();
    const l = timed(d.lyrics).filter((x) => x.start! <= t && t < this.store.lyricEnd(x)).pop();
    return l?.id ?? '';
  });

  constructor() {
    effect(() => {
      const id = this.curId();
      if (id && this.store.playing()) document.getElementById('ly-' + id)?.scrollIntoView({ block: 'nearest' });
    });
  }

  load() {
    const m = splitLines(this.main());
    if (!m.length) return;
    this.store.setLyricsFromText(m, splitLines(this.sub()));
    this.store.notify(m.length + ' lines loaded');
  }
  async importSrt() {
    const f = await Api.pickLyricsFile();
    if (!f) return;
    if (/\.srt$/i.test(f.name)) {
      const l = parseSrt(f.text);
      if (!l.length) { this.store.notify('No subtitles found in that file.', 'error'); return; }
      this.store.setLyricsRaw(l);
      this.store.notify(l.length + ' subtitle lines imported');
    } else {
      this.main.set(f.text);
      this.store.notify('Text loaded. Press Load lines.');
    }
  }
  async fromTags() {
    const m = this.store.doc().media.find((x) => x.kind === 'audio' && !x.missing);
    if (!m) return;
    try {
      const txt = await Api.lyricsTags(m.path);
      const lines = lyricsFromTagText(txt, /[஀-௿]/.test(txt));
      if (!lines.length) { this.store.notify('This song file has no lyrics in its tags.', 'error'); return; }
      this.main.set(lines.join('\n'));
      this.store.notify(lines.length + ' lines found. Check them, then press Load lines.');
    } catch (e) { this.store.notify(String(e), 'error'); }
  }
  addLine() { const id = this.store.addLyric(''); this.store.selection.set({ type: 'lyric', id }); }
  tapStart() {
    if (!this.store.playing()) { this.store.notify('Press Play first, then tap when the line starts.'); return; }
    if (!this.store.tapStart(this.store.time())) this.store.notify('Every line already has a start time.');
  }
  tapEnd() {
    if (!this.store.playing()) { this.store.notify('Press Play first.'); return; }
    if (!this.store.tapEnd(this.store.time())) this.store.notify('No line has started yet.');
  }
  select(l: Lyric) { this.store.selection.set({ type: 'lyric', id: l.id }); }
  goto(l: Lyric) { if (l.start != null) this.engine.seek(l.start); }
  play(l: Lyric) { if (l.start != null) this.engine.seek(Math.max(0, l.start - 1)); this.engine.play(); }
  setT(l: Lyric, k: 'start' | 'end', v: string) { const t = parseT(v); this.store.updateLyric(l.id, { [k]: t == null ? null : +t.toFixed(2) } as Partial<Lyric>); }
  setNow(l: Lyric, k: 'start' | 'end') { this.store.updateLyric(l.id, { [k]: +this.store.time().toFixed(2) } as Partial<Lyric>); }
  ovr(l: Lyric, k: 'size' | 'y', v: string) { const n = v === '' ? null : +v; this.store.updateLyric(l.id, { [k]: n } as Partial<Lyric>, k); }
}
void makeLyrics;
