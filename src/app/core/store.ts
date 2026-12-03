import { Injectable, computed, signal } from '@angular/core';
import { Api } from './tauri';
import { dirname, join, relative, resolve } from './pathutil';
import {
  Branding, Clip, Lyric, MediaItem, Project, Selection, Short, Title, Track, defaultBranding, defaultEffect, defaultTitleStyle,
  migrateProject, newProject, uid,
} from './models';
import { effEnd, joinRows, makeLyrics, timed } from './lyrics';
import { wordsOf } from './overlay';

const MIN_LEN = 0.05;

@Injectable({ providedIn: 'root' })
export class Store {
  readonly doc = signal<Project>(newProject());
  readonly path = signal('');
  readonly dirty = signal(false);
  readonly selection = signal<Selection>(null);
  readonly time = signal(0);
  readonly playing = signal(false);
  readonly activeShort = signal<string | null>(null);
  readonly snapOn = signal(true);
  readonly toast = signal<{ text: string; kind: 'info' | 'error' } | null>(null);
  readonly peaksVersion = signal(0);
  readonly canUndo = signal(false);
  readonly canRedo = signal(false);
  readonly branding = signal<Branding>(this.loadBranding());
  readonly busy = signal('');
  readonly peaks = new Map<string, Uint8Array>();
  /** Set when a title is added, so the player can jump to where it is fully shown. */
  readonly showTitle = signal<string | null>(null);

  private past: string[] = [];
  private future: string[] = [];
  private gesture = false;
  private gestureStarted = false;
  private lastKey = '';
  private lastTime = 0;
  private autosaveTimer: ReturnType<typeof setTimeout> | null = null;

  readonly duration = computed(() => {
    const d = this.doc();
    let m = 0;
    for (const c of d.clips) m = Math.max(m, c.start + c.length);
    for (const l of d.lyrics) m = Math.max(m, (l.end ?? l.start ?? 0));
    for (const t of d.titles) m = Math.max(m, t.end);
    return Math.max(10, m);
  });
  readonly title = computed(() => this.doc().name + (this.dirty() ? ' •' : ''));

  /* -------------------------------- helpers -------------------------------- */
  media(id: string): MediaItem | undefined { return this.doc().media.find((m) => m.id === id); }
  clip(id: string): Clip | undefined { return this.doc().clips.find((c) => c.id === id); }
  track(id: string): Track | undefined { return this.doc().tracks.find((t) => t.id === id); }
  selectedClip = computed(() => { const s = this.selection(); return s?.type === 'clip' ? this.clip(s.id) : undefined; });
  selectedLyric = computed(() => { const s = this.selection(); return s?.type === 'lyric' ? this.doc().lyrics.find((l) => l.id === s.id) : undefined; });
  selectedShort = computed(() => { const s = this.selection(); return s?.type === 'short' ? this.doc().shorts.find((x) => x.id === s.id) : undefined; });
  selectedTitle = computed(() => { const s = this.selection(); return s?.type === 'title' ? this.doc().titles.find((x) => x.id === s.id) : undefined; });
  /** Number of video tracks below this one (0 = bottom). */
  layerOf(trackId: string): number {
    const vt = this.doc().tracks.filter((t) => t.kind === 'video');
    const i = vt.findIndex((t) => t.id === trackId);
    return i < 0 ? 0 : vt.length - 1 - i;
  }

  notify(text: string, kind: 'info' | 'error' = 'info') {
    this.toast.set({ text, kind });
    setTimeout(() => { if (this.toast()?.text === text) this.toast.set(null); }, kind === 'error' ? 7000 : 2800);
  }

  private loadBranding(): Branding {
    try { return { ...defaultBranding(), ...JSON.parse(Api.getLS('vedit.branding') || '{}') }; } catch { return defaultBranding(); }
  }
  setBranding(patch: Partial<Branding>) {
    const b = { ...this.branding(), ...patch };
    this.branding.set(b);
    Api.setLS('vedit.branding', JSON.stringify(b));
  }

  /* ----------------------------- state + history ----------------------------- */
  update(fn: (d: Project) => void, key = '') {
    const cur = this.doc();
    const now = Date.now();
    const coalesce = !!key && key === this.lastKey && now - this.lastTime < 800;
    if (this.gesture) {
      if (!this.gestureStarted) { this.pushHistory(cur); this.gestureStarted = true; }
    } else if (!coalesce) {
      this.pushHistory(cur);
    }
    const next = structuredClone(cur);
    fn(next);
    this.doc.set(next);
    this.lastKey = key;
    this.lastTime = now;
    this.markDirty();
  }
  private pushHistory(d: Project) {
    this.past.push(JSON.stringify(d));
    if (this.past.length > 120) this.past.shift();
    this.future = [];
    this.canUndo.set(true);
    this.canRedo.set(false);
  }
  beginGesture() { this.gesture = true; this.gestureStarted = false; }
  endGesture() { this.gesture = false; this.gestureStarted = false; }

  undo() {
    const prev = this.past.pop();
    if (!prev) return;
    this.future.push(JSON.stringify(this.doc()));
    this.doc.set(JSON.parse(prev));
    this.afterHistory();
  }
  redo() {
    const nxt = this.future.pop();
    if (!nxt) return;
    this.past.push(JSON.stringify(this.doc()));
    this.doc.set(JSON.parse(nxt));
    this.afterHistory();
  }
  private afterHistory() {
    this.canUndo.set(this.past.length > 0);
    this.canRedo.set(this.future.length > 0);
    const s = this.selection();
    if (s) {
      const d = this.doc();
      const ok = s.type === 'clip' ? d.clips.some((c) => c.id === s.id) : s.type === 'lyric' ? d.lyrics.some((l) => l.id === s.id)
        : s.type === 'title' ? d.titles.some((x) => x.id === s.id) : d.shorts.some((x) => x.id === s.id);
      if (!ok) this.selection.set(null);
    }
    this.lastKey = '';
    this.markDirty();
  }
  private markDirty() {
    this.dirty.set(true);
    if (this.autosaveTimer) clearTimeout(this.autosaveTimer);
    this.autosaveTimer = setTimeout(() => this.autosaveNow(), 2000);
  }
  async autosaveNow() {
    if (this.autosaveTimer) { clearTimeout(this.autosaveTimer); this.autosaveTimer = null; }
    try { await Api.autosaveWrite(this.serialize(this.path())); } catch { /* autosave must never interrupt editing */ }
  }

  /* ---------------------------------- media ---------------------------------- */
  async importPaths(paths: string[]): Promise<MediaItem[]> {
    const added: MediaItem[] = [];
    const errors: string[] = [];
    for (const p of paths) {
      const existing = this.doc().media.find((m) => m.path === p);
      if (existing) { added.push(existing); continue; }
      this.busy.set('Reading ' + p.split(/[\\/]/).pop());
      try {
        const info = await Api.probe(p);
        const item: MediaItem = { ...info, id: uid() };
        this.update((d) => { d.media.push(item); });
        added.push(item);
        this.loadThumb(item);
        this.ensurePeaks(item);
      } catch (e) {
        errors.push(p.split(/[\\/]/).pop() + ': ' + (e instanceof Error ? e.message : String(e)));
      }
    }
    this.busy.set('');
    if (errors.length) this.notify(errors.join('\n'), 'error');
    return added;
  }
  private setMeta(id: string, patch: Partial<MediaItem>) {
    const d = structuredClone(this.doc());
    const m = d.media.find((x) => x.id === id);
    if (m) { Object.assign(m, patch); this.doc.set(d); }
  }
  async loadThumb(m: MediaItem) {
    if (m.kind === 'audio') return;
    try { this.setMeta(m.id, { thumb: await Api.thumbnail(m.path, m.kind, m.duration) }); } catch { /* thumbnails are optional */ }
  }
  async ensurePeaks(m: MediaItem) {
    if (!m.hasAudio || this.peaks.has(m.id)) return;
    try { this.peaks.set(m.id, await Api.waveform(m.path)); this.peaksVersion.update((v) => v + 1); } catch { /* no audio */ }
  }
  async relink(id: string) {
    const m = this.media(id);
    if (!m) return;
    const [p] = await Api.pickMedia();
    if (!p) return;
    try {
      const info = await Api.probe(p);
      this.update((d) => { const x = d.media.find((y) => y.id === id)!; Object.assign(x, info, { id, missing: false, relPath: undefined }); });
      const nm = this.media(id)!;
      this.loadThumb(nm); this.peaks.delete(id); this.ensurePeaks(nm);
    } catch (e) { this.notify('Could not use that file: ' + (e instanceof Error ? e.message : e), 'error'); }
  }
  removeMedia(id: string) {
    const used = this.doc().clips.some((c) => c.mediaId === id);
    this.update((d) => {
      d.clips = d.clips.filter((c) => c.mediaId !== id);
      d.media = d.media.filter((m) => m.id !== id);
      d.shorts.forEach((s) => { if (s.bgMediaId === id) s.bgMediaId = null; });
    });
    if (used) this.selection.set(null);
  }

  /* ---------------------------------- clips ---------------------------------- */
  private firstTrack(kind: 'video' | 'audio'): Track | undefined {
    const ts = this.doc().tracks.filter((t) => t.kind === kind);
    return kind === 'video' ? ts[ts.length - 1] : ts[0];
  }
  trackEnd(trackId: string): number {
    return this.doc().clips.filter((c) => c.track === trackId).reduce((m, c) => Math.max(m, c.start + c.length), 0);
  }
  addToTimeline(mediaId: string, o: { track?: string; start?: number } = {}): string | null {
    const m = this.media(mediaId);
    if (!m) return null;
    if (m.missing) { this.notify('This file is missing. Use Relink first.', 'error'); return null; }
    const wantAudio = m.kind === 'audio';
    let tr = o.track ? this.track(o.track) : undefined;
    if (!tr || (tr.kind === 'audio') !== wantAudio) tr = this.firstTrack(wantAudio ? 'audio' : 'video');
    if (!tr) return null;
    const len = Math.max(MIN_LEN, m.kind === 'image' ? 5 : m.duration);
    const start = o.start ?? this.trackEnd(tr.id);
    const clip: Clip = {
      id: uid(), mediaId, track: tr.id, start: Math.max(0, start), inPoint: 0, region: len, lead: 0, length: len, loop: false,
      audioOn: m.kind === 'audio', volume: 1, fadeIn: 0, fadeOut: 0, transitionIn: null, transitionOut: null, effect: defaultEffect(), fit: 'cover',
      speed: 1, zoom: 1, panX: 0.5, panY: 0.5, darkness: 0,
    };
    this.update((d) => { d.clips.push(clip); });
    this.selection.set({ type: 'clip', id: clip.id });
    return clip.id;
  }
  setClip(id: string, patch: Partial<Clip>, key = '') {
    this.update((d) => { const c = d.clips.find((x) => x.id === id); if (c) Object.assign(c, patch); }, key ? key + id : '');
  }
  moveClip(id: string, start: number, track?: string) {
    this.update((d) => {
      const c = d.clips.find((x) => x.id === id);
      if (!c) return;
      c.start = Math.max(0, start);
      if (track) c.track = track;
    });
  }
  trimLeft(id: string, newStart: number) {
    this.update((d) => {
      const c = d.clips.find((x) => x.id === id);
      const m = c && d.media.find((x) => x.id === c.mediaId);
      if (!c || !m) return;
      const end = c.start + c.length;
      let s = Math.max(0, Math.min(newStart, end - MIN_LEN));
      const sp = m.kind === 'image' ? 1 : c.speed || 1;
      if (m.kind !== 'image') s = Math.max(s, c.start - c.inPoint / sp); // cannot reveal media before 0
      const delta = s - c.start;
      c.start = s;
      c.length = end - s;
      if (m.kind !== 'image') { c.inPoint += delta * sp; c.region = Math.max(MIN_LEN, c.region - delta * sp); if (c.loop) c.lead = 0; }
      else c.region = c.length;
      if (!c.loop && m.kind !== 'image') c.region = c.length * sp;
    });
  }
  trimRight(id: string, newEnd: number) {
    this.update((d) => {
      const c = d.clips.find((x) => x.id === id);
      const m = c && d.media.find((x) => x.id === c.mediaId);
      if (!c || !m) return;
      let len = Math.max(MIN_LEN, newEnd - c.start);
      if (m.kind === 'image') { c.length = len; c.region = len; return; }
      if (c.loop) { c.length = len; return; }
      const sp = c.speed || 1;
      len = Math.min(len, Math.max(MIN_LEN, (m.duration - c.inPoint) / sp));
      c.length = len; c.region = len * sp;
    });
  }
  setLoop(id: string, on: boolean) {
    this.update((d) => {
      const c = d.clips.find((x) => x.id === id);
      const m = c && d.media.find((x) => x.id === c.mediaId);
      if (!c || !m || m.kind === 'image') return;
      c.loop = on;
      if (!on) { c.length = Math.min(c.length, c.region / (c.speed || 1)); c.region = c.length * (c.speed || 1); c.lead = 0; }
    });
  }
  /** Extend a looped clip so it fills up to `end`. */
  fillLoopTo(id: string, end: number) {
    this.update((d) => {
      const c = d.clips.find((x) => x.id === id);
      if (!c) return;
      c.loop = true;
      c.length = Math.max(MIN_LEN, end - c.start);
    });
  }
  split(id: string, t: number): boolean {
    const c = this.clip(id);
    if (!c || t <= c.start + MIN_LEN || t >= c.start + c.length - MIN_LEN) return false;
    const second: Clip = structuredClone(c);
    second.id = uid();
    this.update((d) => {
      const a = d.clips.find((x) => x.id === id)!;
      const cut = t - a.start;
      second.start = t;
      second.length = a.length - cut;
      second.transitionIn = null; second.fadeIn = 0;
      const sp = a.speed || 1;
      if (a.loop) {
        second.lead = (a.lead + cut * sp) % a.region;
      } else {
        second.inPoint = a.inPoint + cut * sp;
        second.region = second.length * sp;
        a.region = cut * sp;
      }
      a.length = cut;
      a.transitionOut = null; a.fadeOut = 0;
      d.clips.push(second);
    });
    this.selection.set({ type: 'clip', id: second.id });
    return true;
  }
  splitAtPlayhead(): boolean {
    const t = this.time();
    const s = this.selectedClip();
    const cands = s && t > s.start && t < s.start + s.length ? [s] : this.doc().clips.filter((c) => t > c.start && t < c.start + c.length);
    let any = false;
    for (const c of cands) any = this.split(c.id, t) || any;
    return any;
  }
  removeClip(id: string) { this.update((d) => { d.clips = d.clips.filter((c) => c.id !== id); }); this.selection.set(null); }
  duplicateClip(id: string) {
    const c = this.clip(id);
    if (!c) return;
    const n: Clip = structuredClone(c);
    n.id = uid();
    n.start = c.start + c.length;
    this.update((d) => { d.clips.push(n); });
    this.selection.set({ type: 'clip', id: n.id });
  }
  /** Change playback speed. A normal clip keeps the same part of the file, so its length changes. */
  setSpeed(id: string, speed: number) {
    this.update((d) => {
      const c = d.clips.find((x) => x.id === id);
      const m = c && d.media.find((x) => x.id === c.mediaId);
      if (!c || !m || m.kind === 'image') return;
      c.speed = Math.min(4, Math.max(0.25, +speed.toFixed(2)));
      if (!c.loop) c.length = Math.max(MIN_LEN, c.region / c.speed);
    }, 'speed' + id);
  }
  /** Use only part of the source file (seconds in the file). */
  setPart(id: string, from: number, to: number) {
    this.update((d) => {
      const c = d.clips.find((x) => x.id === id);
      const m = c && d.media.find((x) => x.id === c.mediaId);
      if (!c || !m || m.kind === 'image') return;
      const a = Math.max(0, Math.min(from, m.duration - MIN_LEN)), b = Math.min(m.duration, Math.max(to, a + MIN_LEN));
      c.inPoint = a; c.region = b - a; c.lead = 0;
      if (!c.loop) c.length = c.region / (c.speed || 1);
    });
  }
  /** Seconds into the source file shown at timeline time t. */
  sourceTimeAt(c: Clip, t: number): number {
    const local = Math.max(0, Math.min(c.length, t - c.start)) * (c.speed || 1);
    return c.loop && c.region > 0 ? c.inPoint + ((local + c.lead) % c.region) : c.inPoint + local;
  }

  /** Close gaps so clips on a track play back to back, keeping their order. */
  rippleTrack(trackId: string) {
    this.update((d) => {
      let t = 0;
      for (const c of d.clips.filter((x) => x.track === trackId).sort((a, b) => a.start - b.start)) { c.start = t; t += c.length; }
    });
  }
  setMuteAllVideoAudio(on: boolean) {
    this.update((d) => { d.clips.forEach((c) => { const m = d.media.find((x) => x.id === c.mediaId); if (m?.kind === 'video') c.audioOn = !on; }); });
  }
  addTrack(kind: 'video' | 'audio') {
    this.update((d) => {
      const n = d.tracks.filter((t) => t.kind === kind).length + 1;
      let id = (kind === 'video' ? 'V' : 'A') + n;
      while (d.tracks.some((t) => t.id === id)) id += '_';
      const t: Track = { id, kind, name: (kind === 'video' ? 'Video ' : 'Audio ') + n, muted: false };
      if (kind === 'video') d.tracks.unshift(t); else d.tracks.push(t);
    });
  }
  removeTrack(id: string) {
    const d0 = this.doc();
    const t = d0.tracks.find((x) => x.id === id);
    if (!t) return;
    if (d0.clips.some((c) => c.track === id)) { this.notify('Remove or move the clips on this track first.', 'error'); return; }
    if (d0.tracks.filter((x) => x.kind === t.kind).length <= 1) { this.notify('A project needs at least one ' + t.kind + ' track.', 'error'); return; }
    this.update((d) => { d.tracks = d.tracks.filter((x) => x.id !== id); });
  }
  setTrack(id: string, patch: Partial<Track>) { this.update((d) => { const t = d.tracks.find((x) => x.id === id); if (t) Object.assign(t, patch); }); }

  /* ---------------------------------- lyrics ---------------------------------- */
  setLyricsFromText(main: string[], sub: string[]) { this.update((d) => { d.lyrics = makeLyrics(main, sub); }); this.selection.set(null); }
  setLyricsRaw(list: Lyric[]) { this.update((d) => { d.lyrics = list; }); this.selection.set(null); }
  addLyric(text = '', at?: number) {
    const l: Lyric = { id: uid(), text, sub: '', start: at ?? null, end: null, y: null, size: null, color: null, words: null };
    this.update((d) => { d.lyrics.push(l); });
    return l.id;
  }
  updateLyric(id: string, patch: Partial<Lyric>, key = '') {
    this.update((d) => { const l = d.lyrics.find((x) => x.id === id); if (l) Object.assign(l, patch); }, key ? key + id : '');
  }
  removeLyric(id: string) { this.update((d) => { d.lyrics = d.lyrics.filter((l) => l.id !== id); }); if (this.selection()?.id === id) this.selection.set(null); }
  moveLyric(id: string, dir: -1 | 1) {
    this.update((d) => {
      const i = d.lyrics.findIndex((l) => l.id === id), j = i + dir;
      if (i < 0 || j < 0 || j >= d.lyrics.length) return;
      [d.lyrics[i], d.lyrics[j]] = [d.lyrics[j], d.lyrics[i]];
    });
  }
  /** Tap sync: give the next line without a start time the current time. */
  tapStart(t: number): string | null {
    const l = this.doc().lyrics.find((x) => x.start == null);
    if (!l) return null;
    this.updateLyric(l.id, { start: +t.toFixed(2) });
    return l.id;
  }
  /** Tap sync: end the line that is on screen right now. */
  tapEnd(t: number): string | null {
    const cur = timed(this.doc().lyrics).filter((l) => l.start! <= t).pop();
    if (!cur) return null;
    this.updateLyric(cur.id, { end: +t.toFixed(2) });
    return cur.id;
  }
  /** Tap sync: the next untimed word of the line on screen gets the current time. */
  tapWord(t: number): { id: string; done: boolean } | null {
    const cur = timed(this.doc().lyrics).filter((l) => l.start! <= t && t < this.lyricEnd(l)).pop();
    if (!cur || !cur.text.trim()) return null;
    const n = wordsOf(cur.text).length;
    const w = (cur.words ?? []).slice(0, n);
    while (w.length < n) w.push(null);
    const i = w.findIndex((v) => v == null);
    if (i < 0) return { id: cur.id, done: true };
    w[i] = +t.toFixed(2);
    this.updateLyric(cur.id, { words: w });
    return { id: cur.id, done: false };
  }
  /** Join every two rows into two-line rows: 1+2, 3+4, ... */
  pairLines() {
    this.update((d) => {
      const out: Lyric[] = [];
      for (let i = 0; i < d.lyrics.length; i += 2) out.push(d.lyrics[i + 1] ? joinRows(d.lyrics[i], d.lyrics[i + 1]) : d.lyrics[i]);
      d.lyrics = out;
    });
  }
  joinWithNext(id: string) {
    this.update((d) => {
      const i = d.lyrics.findIndex((l) => l.id === id);
      if (i < 0 || i >= d.lyrics.length - 1) return;
      d.lyrics.splice(i, 2, joinRows(d.lyrics[i], d.lyrics[i + 1]));
    });
  }
  /** Makes a two-line row (with |) into two rows. */
  splitRow(id: string) {
    this.update((d) => {
      const i = d.lyrics.findIndex((l) => l.id === id);
      const l = d.lyrics[i];
      if (!l || !l.text.includes('|')) return;
      const [a, ...b] = l.text.split('|');
      const [sa, ...sb] = l.sub.split('|');
      const second: Lyric = { ...l, id: uid(), text: b.join(' ').trim(), sub: sb.join(' ').trim(), start: null, words: null };
      l.text = a.trim(); l.sub = (sa ?? '').trim(); second.end = l.end; l.end = null; l.words = null;
      d.lyrics.splice(i + 1, 0, second);
    });
  }
  insertLyricAfter(id: string): string {
    const l: Lyric = { id: uid(), text: '', sub: '', start: null, end: null, y: null, size: null, color: null, words: null };
    this.update((d) => { const i = d.lyrics.findIndex((x) => x.id === id); d.lyrics.splice(i + 1, 0, l); });
    return l.id;
  }

  /* ---------------------------------- titles ---------------------------------- */
  addTitle(kind: 'text' | 'sticker', text: string, at?: number): string {
    const s = at ?? this.time();
    const t: Title = { id: uid(), kind, text, start: +s.toFixed(2), end: +(s + 4).toFixed(2), style: defaultTitleStyle(kind) };
    this.update((d) => { d.titles.push(t); });
    this.selection.set({ type: 'title', id: t.id });
    this.showTitle.set(t.id);
    return t.id;
  }
  updateTitle(id: string, patch: Partial<Title>, key = '') {
    this.update((d) => { const t = d.titles.find((x) => x.id === id); if (t) Object.assign(t, patch); }, key ? key + id : '');
  }
  setTitleStyle(id: string, patch: Partial<Title['style']>) {
    this.update((d) => { const t = d.titles.find((x) => x.id === id); if (t) Object.assign(t.style, patch); }, 'tst' + id + Object.keys(patch).join());
  }
  removeTitle(id: string) { this.update((d) => { d.titles = d.titles.filter((t) => t.id !== id); }); if (this.selection()?.id === id) this.selection.set(null); }
  duplicateTitle(id: string) {
    const t = this.doc().titles.find((x) => x.id === id);
    if (!t) return;
    const n: Title = { ...structuredClone(t), id: uid(), start: t.end, end: t.end + (t.end - t.start) };
    this.update((d) => { d.titles.push(n); });
    this.selection.set({ type: 'title', id: n.id });
  }

  shiftLyrics(dt: number) {
    this.update((d) => d.lyrics.forEach((l) => {
      if (l.start != null) l.start = Math.max(0, +(l.start + dt).toFixed(2));
      if (l.end != null) l.end = Math.max(0, +(l.end + dt).toFixed(2));
      if (l.words) l.words = l.words.map((w) => (w == null ? null : Math.max(0, +(w + dt).toFixed(2))));
    }));
  }
  clearLyricTimes() { this.update((d) => d.lyrics.forEach((l) => { l.start = null; l.end = null; l.words = null; })); }
  /** Optional helper: spread untimed lines evenly between two timed ones. */
  spreadEvenly() {
    const ls = this.doc().lyrics;
    const times = ls.map((l, i) => ({ i, t: l.start })).filter((x) => x.t != null);
    if (times.length < 2) { this.notify('Set a start time on at least two lines first (e.g. first and last).', 'error'); return; }
    this.update((d) => {
      for (let k = 0; k < times.length - 1; k++) {
        const a = times[k], b = times[k + 1], n = b.i - a.i;
        for (let j = 1; j < n; j++) d.lyrics[a.i + j].start = +(a.t! + ((b.t! - a.t!) * j) / n).toFixed(2);
      }
    });
  }
  lyricEnd(l: Lyric): number { return effEnd(this.doc().lyrics, l, this.duration()); }

  /* ---------------------------------- shorts ---------------------------------- */
  addShort(start?: number): string {
    const d0 = this.doc();
    const s = start ?? this.time();
    const sh: Short = { id: uid(), name: 'Short ' + (d0.shorts.length + 1), start: s, end: Math.min(this.duration(), s + 30), bgMediaId: null };
    if (sh.end - sh.start < 1) sh.end = sh.start + 30;
    this.update((d) => { d.shorts.push(sh); });
    this.selection.set({ type: 'short', id: sh.id });
    return sh.id;
  }
  updateShort(id: string, patch: Partial<Short>, key = '') { this.update((d) => { const s = d.shorts.find((x) => x.id === id); if (s) Object.assign(s, patch); }, key ? key + id : ''); }
  removeShort(id: string) { this.update((d) => { d.shorts = d.shorts.filter((s) => s.id !== id); }); if (this.activeShort() === id) this.activeShort.set(null); if (this.selection()?.id === id) this.selection.set(null); }
  /** Move a short's start/end to the nearest lyric line boundaries. */
  snapShortToLines(id: string) {
    const d0 = this.doc();
    const s = d0.shorts.find((x) => x.id === id);
    if (!s) return;
    const tl = timed(d0.lyrics);
    if (!tl.length) { this.notify('Add lyric timing first.', 'error'); return; }
    const near = (t: number, pts: number[]) => pts.reduce((b, p) => (Math.abs(p - t) < Math.abs(b - t) ? p : b), pts[0]);
    const starts = tl.map((l) => l.start!), ends = tl.map((l) => this.lyricEnd(l));
    const a = near(s.start, starts);
    const b = near(s.end, ends);
    if (b - a >= 1) this.updateShort(id, { start: +a.toFixed(2), end: +b.toFixed(2) });
  }

  /* ---------------------------------- projects ---------------------------------- */
  serialize(projectPath: string): string {
    const d = structuredClone(this.doc());
    const dir = projectPath ? dirname(projectPath) : '';
    d.media.forEach((m) => { delete m.thumb; delete m.missing; m.relPath = dir ? relative(dir, m.path) || undefined : m.relPath; });
    return JSON.stringify({ app: 'V Edit', ...d }, null, 1);
  }
  newProject() {
    this.doc.set(newProject()); this.path.set(''); this.dirty.set(false); this.selection.set(null);
    this.past = []; this.future = []; this.canUndo.set(false); this.canRedo.set(false);
    this.time.set(0); this.activeShort.set(null); this.peaks.clear(); this.peaksVersion.update((v) => v + 1);
    Api.autosaveWrite(this.serialize('')).catch(() => undefined);
  }
  async load(json: string, path: string) {
    const raw = JSON.parse(json);
    const d: Project = migrateProject({ ...newProject(), ...raw });
    d.cards = { ...newProject().cards, ...raw.cards };
    const dir = path ? dirname(path) : '';
    const exists = await Api.filesExist(d.media.map((m) => m.path));
    const alt = d.media.map((m) => (dir && m.relPath ? resolve(dir, m.relPath) : ''));
    const altOk = await Api.filesExist(alt.map((a) => a || '/__none__'));
    d.media.forEach((m, i) => {
      if (exists[i]) return;
      if (alt[i] && altOk[i]) { m.path = alt[i]; return; }
      m.missing = true;
    });
    this.doc.set(d); this.path.set(path); this.dirty.set(false); this.selection.set(null);
    this.past = []; this.future = []; this.canUndo.set(false); this.canRedo.set(false);
    this.time.set(0); this.activeShort.set(null); this.peaks.clear(); this.peaksVersion.update((v) => v + 1);
    for (const m of d.media) if (!m.missing) { this.loadThumb(m); this.ensurePeaks(m); }
    const missing = d.media.filter((m) => m.missing).length;
    if (missing) this.notify(`${missing} media file(s) could not be found. Select them in the Media panel and use Relink.`, 'error');
  }
  async save(forceAs = false): Promise<boolean> {
    let p = this.path();
    if (!p || forceAs) {
      p = await Api.pickProjectSave(this.doc().name || 'project');
      if (!p) return false;
    }
    try {
      await Api.saveProject(p, this.serialize(p));
      this.path.set(p);
      const base = p.split(/[\\/]/).pop()!.replace(/\.vedit$/i, '');
      if (base) { const d = structuredClone(this.doc()); d.name = base; this.doc.set(d); }
      this.dirty.set(false);
      this.notify('Project saved');
      return true;
    } catch (e) { this.notify('Could not save: ' + (e instanceof Error ? e.message : e), 'error'); return false; }
  }
  async open() {
    const p = await Api.pickProjectOpen();
    if (!p) return;
    try { await this.load(await Api.loadProject(p), p); } catch (e) { this.notify('Could not open the project: ' + (e instanceof Error ? e.message : e), 'error'); }
  }
  joinPath = join;
}
