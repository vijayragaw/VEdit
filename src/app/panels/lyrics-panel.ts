import { Component, computed, effect, inject, signal } from '@angular/core';
import { Store } from '../core/store';
import { Engine } from '../core/engine';
import { Api } from '../core/tauri';
import { Exporter } from '../core/exporter';
import { lyricsFromSync, lyricsFromTagText, makeLyrics, parseLrc, parseSrt, splitLines, timed } from '../core/lyrics';
import { readId3Lyrics } from '../core/id3';
import { Lyric } from '../core/models';
import { wordsOf } from '../core/overlay';
import { Icon } from '../ui/icons';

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
  imports: [Icon],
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
      <button (click)="importSrt()" title="Subtitles (.srt) or timed lyrics (.lrc)">Import SRT / LRC</button>
      <button (click)="fromTags()" [disabled]="!hasAudio()" title="Read lyrics stored inside the song file">From song tags</button>
      <button (click)="addLine()">+ Line</button>
    </div>

    <div class="sec">Timing</div>
    <div class="row wrap">
      <button class="pri" (click)="tapStart()" title="Start of the next line (Enter)"><ve-icon name="tap" [size]="14" /> Tap start <kbd>Enter</kbd></button>
      <button (click)="tapEnd()" title="End of the current line (E)">Tap end <kbd>E</kbd></button>
      <button (click)="tapWord()" title="Press as each word is sung (W)"><ve-icon name="word" [size]="14" /> Tap word <kbd>W</kbd></button>
    </div>
    <div class="row wrap" style="margin-top:6px">
      <button class="sm" (click)="store.shiftLyrics(-0.1)">All −0.1 s</button>
      <button class="sm" (click)="store.shiftLyrics(0.1)">All +0.1 s</button>
      <button class="sm" (click)="store.spreadEvenly()" title="Fill untimed lines between timed ones">Spread evenly</button>
      <button class="sm danger" (click)="store.clearLyricTimes()">Clear times</button>
    </div>
    <p class="mute small">Play the song. Press <kbd>Enter</kbd> when a line starts and <kbd>E</kbd> when it ends. If you skip the end, the line ends when the next one starts. For Karaoke, press <kbd>W</kbd> as each word is sung. You can also drag lines on the timeline.</p>

    <div class="sec">Two lines at once</div>
    <div class="row wrap">
      <button class="sm" (click)="pair()" title="Join line 1+2, 3+4, 5+6 ... into two-line rows"><ve-icon name="pair" [size]="14" /> Pair lines</button>
    </div>
    <p class="mute small">Or type <b>|</b> between the two lines (first line | second line), or use <b>Join</b> on a row.</p>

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
        <div class="rb">
          <button class="sm ghost" (click)="addBelow(l)" title="Insert an empty line after this one">+ Below</button>
          <button class="sm ghost" (click)="store.joinWithNext(l.id)" title="Show this line and the next together (two lines at once)">Join with next</button>
          @if (l.text.includes('|')) { <button class="sm ghost" (click)="store.splitRow(l.id)" title="Make this two-line row into two rows">Split</button> }
          @if (wordInfo(l); as w) {
            <span class="wt" [class.full]="w.done === w.n" title="Word times tapped with W">{{ w.done }}/{{ w.n }} words</span>
            <button class="sm ghost" (click)="store.updateLyric(l.id, {words: null})" title="Clear word times for this line">W×</button>
          }
        </div>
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
    .r1{display:flex;gap:2px;align-items:center}
    .r1 button.sm{padding:2px 5px}
    .n{min-width:22px;color:var(--mute)}
    .t{width:58px;font-variant-numeric:tabular-nums;padding:3px 4px;font-size:12px}
    .tx{width:100%;padding:4px 7px}
    .tamil{font-family:"Noto Sans Tamil","Nirmala UI",sans-serif;font-size:14px}
    .ov{flex-wrap:wrap;padding-top:2px}
    .rb{display:flex;gap:2px;align-items:center;flex-wrap:wrap}
    .rb button{font-size:11px;color:var(--mute)}
    .wt{font-size:10px;color:var(--warn);margin-left:auto;padding:0 4px}.wt.full{color:var(--ok)}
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
    const lrc = /\.lrc$/i.test(f.name) || /^\s*\[\d+:\d+/m.test(f.text) ? parseLrc(f.text) : null;
    if (lrc?.length) {
      this.store.setLyricsRaw(lrc);
      this.store.notify(lrc.length + ' timed lines imported');
    } else if (/\.srt$/i.test(f.name)) {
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
      // 1. timed lyrics (ID3 SYLT, or LRC text inside the tag) give lines with times right away
      let tag = null;
      try {
        const buf = new Uint8Array(await (await fetch(Api.toUrl(m.path))).arrayBuffer());
        tag = readId3Lyrics(buf.subarray(0, Math.min(buf.length, 8e6)));
      } catch { /* not readable here; fall back to FFmpeg */ }
      const timedLines = tag?.sync?.length ? lyricsFromSync(tag.sync) : null;
      const txt = tag?.text || (await Api.lyricsTags(m.path));
      const lrc = timedLines?.length ? timedLines : parseLrc(txt);
      if (lrc?.length) {
        this.store.setLyricsRaw(lrc);
        this.store.notify(lrc.length + ' lines read from the song, with times. Section tags like [Intro] were skipped.');
        return;
      }
      // 2. plain text: load it in the box to check first
      const lines = lyricsFromTagText(txt, /[஀-௿]/.test(txt));
      if (!lines.length) { this.store.notify('This song file has no lyrics in its tags. Paste them in the box instead.', 'error'); return; }
      this.main.set(lines.join('\n'));
      this.store.notify(lines.length + ' lines found. Check them, then press Load lines and tap the times.');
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
  tapWord() {
    if (!this.store.playing()) { this.store.notify('Press Play first, then press W as each word is sung.'); return; }
    const r = this.store.tapWord(this.store.time());
    if (!r) this.store.notify('No line is on screen yet.');
    else if (r.done) this.store.notify('All words of this line are timed. Use W× on the row to redo.');
  }
  pair() {
    if (this.store.doc().lyrics.length < 2) { this.store.notify('Need at least two lines.'); return; }
    this.store.pairLines();
    this.store.notify('Lines paired. Each row now shows two lines at once (the | marks the break).');
  }
  addBelow(l: Lyric) {
    const id = this.store.insertLyricAfter(l.id);
    this.store.selection.set({ type: 'lyric', id });
    setTimeout(() => (document.querySelector('#ly-' + id + ' .tx') as HTMLInputElement | null)?.focus());
  }
  wordInfo(l: Lyric) {
    if (!l.words?.some((w) => w != null)) return null;
    return { n: wordsOf(l.text).length, done: l.words.filter((w) => w != null).length };
  }
  select(l: Lyric) { this.store.selection.set({ type: 'lyric', id: l.id }); }
  goto(l: Lyric) { if (l.start != null) this.engine.seek(l.start); }
  play(l: Lyric) { if (l.start != null) this.engine.seek(Math.max(0, l.start - 1)); this.engine.play(); }
  setT(l: Lyric, k: 'start' | 'end', v: string) { const t = parseT(v); this.store.updateLyric(l.id, { [k]: t == null ? null : +t.toFixed(2) } as Partial<Lyric>); }
  setNow(l: Lyric, k: 'start' | 'end') { this.store.updateLyric(l.id, { [k]: +this.store.time().toFixed(2) } as Partial<Lyric>); }
  ovr(l: Lyric, k: 'size' | 'y', v: string) { const n = v === '' ? null : +v; this.store.updateLyric(l.id, { [k]: n } as Partial<Lyric>, k); }
}
void makeLyrics;
