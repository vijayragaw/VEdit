import { Spot, defaultSpot, isSpot, spotMask } from './spot';
import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { Dialogs } from '../ui/dialog';
import { Api, FfStatus, JobView } from './tauri';
import { Store } from './store';
import { Clip, Short, uid, lineMotion, lineStyle, ratioOf } from './models';
import { brandingPng, cardDimPng, cardItems, hasBranding, lyricFrames, lyricPngAt, ensureStyles } from './overlay';
import { contentEnd, curveSpeeds, effectiveClips, layerOf, prevOf, transLen } from './timeline-util';
import { backgroundPng } from './background';
import { leakLayer, shapePath, transDef } from './transitions';
import { Movable } from './motion';
import { maskPng } from './cutout';
import { LOOP_SECONDS, fxDef, loopFrames } from './effects';
import { effEnd, timed, titleAsLyric, toLrc, toSrt } from './lyrics';
import { dirname, isSeeThrough, join } from './pathutil';
import { Lyric, LyricStyle, projectStyles, trackOf } from './models';

export interface ExportSettings {
  res: 720 | 1080 | 2160;
  fps: 30 | 60;
  quality: 'fast' | 'standard' | 'high';
  encoder: 'cpu' | 'gpu';
  shape: 'project' | 'wide' | 'tall' | 'square' | 'portrait';
  outDir: string;
  /** YouTube loudness: -14 LUFS */
  loudness: boolean;
  /** video bitrate in Mbit/s (0 = the quality setting decides) */
  bitrate: number;
  /** the ready-made setting last picked ('' = own choices) */
  preset: string;
}

/** ready-made export settings for where the video goes */
export const EXPORT_PRESETS: { id: string; l: string; d: string; s: Partial<ExportSettings> }[] = [
  { id: 'yt', l: 'YouTube 1080p', d: 'Wide, 1080p, 30 fps, high quality, YouTube loudness.', s: { shape: 'wide', res: 1080, fps: 30, quality: 'high', bitrate: 0, loudness: true } },
  { id: 'yt60', l: 'YouTube 1080p 60 fps', d: 'Smoother movement for dance and fast videos.', s: { shape: 'wide', res: 1080, fps: 60, quality: 'high', bitrate: 0, loudness: true } },
  { id: 'yt4k', l: 'YouTube 4K', d: '2160p. YouTube gives 4K videos better quality even when watched in 1080p. Slow to render.', s: { shape: 'wide', res: 2160, fps: 30, quality: 'standard', bitrate: 0, loudness: true } },
  { id: 'shorts', l: 'YouTube Shorts', d: 'Tall 9:16, 1080×1920, 30 fps.', s: { shape: 'tall', res: 1080, fps: 30, quality: 'high', bitrate: 0, loudness: true } },
  { id: 'reels', l: 'Instagram Reels', d: 'Tall 9:16, 1080×1920, 30 fps, about 8 Mbit/s (Instagram re-compresses bigger files).', s: { shape: 'tall', res: 1080, fps: 30, bitrate: 8, loudness: true } },
  { id: 'igfeed', l: 'Instagram feed 4:5', d: 'Portrait 4:5, 1080×1350.', s: { shape: 'portrait', res: 1080, fps: 30, bitrate: 8, loudness: true } },
  { id: 'fb', l: 'Facebook square', d: 'Square 1:1, 1080×1080.', s: { shape: 'square', res: 1080, fps: 30, quality: 'high', bitrate: 0, loudness: true } },
  { id: 'wa', l: 'WhatsApp', d: '720p at 2.5 Mbit/s: small files that send quickly (a 1-minute video is about 20 MB).', s: { shape: 'project', res: 720, fps: 30, bitrate: 2.5, loudness: false } },
  { id: 'wastatus', l: 'WhatsApp status', d: 'Tall 9:16, 720p, small file.', s: { shape: 'tall', res: 720, fps: 30, bitrate: 2.5, loudness: false } },
];

const CRF = { fast: 24, standard: 20, high: 16 };
const safeName = (s: string) => s.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim() || 'video';

@Injectable({ providedIn: 'root' })
export class Exporter {
  private store = inject(Store);
  readonly jobs = signal<JobView[]>([]);
  readonly ff = signal<FfStatus>({ ok: true, version: '', hw: [] });
  readonly prep = signal('');
  readonly settings = signal<ExportSettings>({ res: 1080, fps: 30, quality: 'standard', encoder: 'cpu', shape: 'project', outDir: '', loudness: false, bitrate: 0, preset: '' });
  readonly can4k = computed(() => this.ff().hw.length > 0 || (navigator.hardwareConcurrency || 2) >= 8);
  readonly working = computed(() => this.jobs().some((j) => j.status === 'running' || j.status === 'queued'));
  /** true from the click until the render is finished: export buttons stay off meanwhile */
  readonly busy = computed(() => !!this.prep() || this.working());
  readonly active = computed(() => this.jobs().find((j) => j.status === 'running') ?? this.jobs().find((j) => j.status === 'queued') ?? null);
  /** ids of the jobs started by the last export click (for the "done" card) */
  readonly batch = signal<string[]>([]);
  readonly result = computed(() => {
    if (this.busy()) return null;
    const js = this.jobs().filter((j) => this.batch().includes(j.id));
    return js.length ? js : null;
  });
  readonly now = signal(Date.now() / 1000);
  private dialogs = inject(Dialogs);
  private tick = 0;
  constructor() {
    effect(() => {
      const w = this.working();
      if (w && !this.tick) this.tick = window.setInterval(() => this.now.set(Date.now() / 1000), 1000);
      if (!w && this.tick) { clearInterval(this.tick); this.tick = 0; }
    });
  }
  /** seconds passed and (estimated) left for a running job */
  times(j: JobView): { passed: number; left: number } {
    const passed = j.startedAt ? Math.max(0, this.now() - j.startedAt) : 0;
    const p = j.progress;
    const left = p > 1 && p < 100 ? (passed * (100 - p)) / p : -1;
    return { passed, left };
  }
  async cancelAll() {
    const n = this.jobs().filter((j) => j.status === 'running' || j.status === 'queued').length;
    if (!n) return;
    if (!(await this.dialogs.confirm('Stop exporting?', n > 1 ? `${n} videos are waiting or rendering. They will all stop and the half-made file is removed.` : 'The render stops and the half-made file is removed.', 'Stop export'))) return;
    for (const j of this.jobs()) if (j.status === 'running' || j.status === 'queued') await Api.queueCancel(j.id);
  }
  /** Tests the output folder before anything is rendered. */
  private async folderOk(): Promise<void> {
    const dir = this.settings().outDir;
    if (!dir) throw new Error('Choose an output folder first.');
    const msg = await Api.checkWritable(dir);
    if (!msg) return;
    const r = await this.dialogs.ask({ title: 'Cannot save in this folder', text: msg, safe: 'ok',
      buttons: [{ id: 'ok', label: 'OK', kind: 'plain' }, { id: 'pick', label: 'Choose another folder', kind: 'primary' }, { id: 'def', label: 'Use V Edit exports folder', kind: 'plain' }] });
    if (r === 'pick') { await this.chooseFolder(); if (this.settings().outDir !== dir) return this.folderOk(); }
    if (r === 'def') { this.set({ outDir: await Api.defaultOutputDir() }); if (this.settings().outDir !== dir) return this.folderOk(); }
    throw new Error('');
  }
  private begin() { this.batch.set([]); }

  async init() {
    this.ff.set(await Api.ffmpegStatus());
    const saved = Api.getLS('vedit.export');
    let s = this.settings();
    if (saved) { try { s = { ...s, ...JSON.parse(saved) }; } catch { /* ignore */ } }
    if (!s.outDir) s.outDir = await Api.defaultOutputDir();
    if (s.res === 2160 && !this.can4k()) s.res = 1080;
    this.settings.set(s);
    this.jobs.set(await Api.queueList());
    await Api.onQueue((j) => this.jobs.set(j));
  }
  /** the ready-made setting that matches the current choices ('' = own choices) */
  readonly presetNow = computed(() => {
    const s = this.settings();
    return EXPORT_PRESETS.find((p) => Object.entries(p.s).every(([k, v]) => (s as unknown as Record<string, unknown>)[k] === v))?.id ?? '';
  });
  usePreset(id: string) {
    const p = EXPORT_PRESETS.find((x) => x.id === id); if (!p) return;
    const s = { ...p.s };
    if (s.res === 2160 && !this.can4k()) { s.res = 1080; this.store.notify('4K needs a faster PC or a GPU encoder here, so 1080p is used.'); }
    this.set({ ...s, preset: id });
  }
  set(patch: Partial<ExportSettings>) {
    const s = { ...this.settings(), ...patch };
    this.settings.set(s);
    Api.setLS('vedit.export', JSON.stringify(s));
  }
  async chooseFolder() {
    const p = await Api.pickFolder();
    if (p) this.set({ outDir: p });
  }

  size(tall: boolean): [number, number] {
    const q = this.settings().res;
    return tall ? [(q * 9) / 16, q] : [(q * 16) / 9, q];
  }
  /** picture size for a shape (width / height); the height is the chosen resolution */
  sizeR(r: number): [number, number] { const q = this.settings().res; return [Math.round((q * r) / 2) * 2, q]; }
  /** width / height the export uses */
  shapeRatio(): number {
    const s = this.settings().shape;
    return s === 'tall' ? 9 / 16 : s === 'wide' ? 16 / 9 : s === 'square' ? 1 : s === 'portrait' ? 4 / 5 : ratioOf(this.store.doc().aspect);
  }
  private shapeTag(): string { const r = this.shapeRatio(); return r === 9 / 16 ? '-tall' : r === 1 ? '-square' : r === 4 / 5 ? '-4x5' : ''; }
  private encoderName(): string {
    const s = this.settings();
    if (s.encoder === 'cpu') return 'libx264';
    const hw = this.ff().hw;
    return hw.includes('h264_nvenc') ? 'h264_nvenc' : hw.includes('h264_qsv') ? 'h264_qsv' : hw.includes('h264_amf') ? 'h264_amf' : 'libx264';
  }
  private async freeName(base: string, ext: string): Promise<string> {
    const dir = this.settings().outDir;
    if (!dir) throw new Error('Choose an output folder first.');
    for (let i = 1; i < 500; i++) {
      const p = join(dir, safeName(base) + (i > 1 ? ` (${i})` : '') + '.' + ext);
      const taken = (await Api.filesExist([p]))[0] || this.jobs().some((j) => j.output === p && (j.status === 'queued' || j.status === 'running'));
      if (!taken) return p;
    }
    throw new Error('Could not find a free file name.');
  }

  /** Builds the request (rendering lyric/branding/card images in the webview) and queues it. */
  private async queue(o: { name: string; base: string; tall: boolean; start: number; end: number; short?: Short; still?: boolean; ext?: string }): Promise<void> {
    const d = this.store.doc();
    const s = this.settings();
    if (!Api.isTauri()) throw new Error('Exporting needs the V Edit desktop app (FFmpeg runs locally there).');
    if (!this.ff().ok) throw new Error('FFmpeg was not found. Reinstall V Edit, or place ffmpeg.exe and ffprobe.exe next to V Edit.exe.');
    const [W0, H0] = o.short ? this.size(true) : this.sizeR(this.shapeRatio());
    const W = Math.round(W0), H = Math.round(H0);
    const id = uid();
    const clips = effectiveClips(d, o.short);
    const rclips = [] as unknown[];
    const missing: string[] = [];
    for (const c of clips) {
      const m = d.media.find((x) => x.id === c.mediaId);
      if (!m) continue;
      if (c.start >= o.end || c.start + c.length <= o.start) continue;
      if (m.missing) { missing.push(m.name); continue; }
      const tr = d.tracks.find((t) => t.id === c.track);
      // a video's sound moved to an audio track (Separate sound) goes to FFmpeg as sound only
      const kind = tr?.kind === 'audio' && m.kind === 'video' ? 'audio' : m.kind;
      const rc = this.rclip(c, kind, m.path, m.hasAudio, !!tr?.muted, layerOf(d, c.track), m.kind === 'video' ? m.duration : 0);
      // a shape mask goes to FFmpeg as a picture drawn here (same drawing as the player)
      if (c.mask && c.mask.on !== false && m.kind !== 'audio') {
        const cr = c.crop && c.crop.on !== false ? c.crop : { l: 0, t: 0, r: 0, b: 0 };
        let asp = ((m.width || 16) * (1 - cr.l - cr.r)) / Math.max(1, (m.height || 9) * (1 - cr.t - cr.b));
        if (c.rot === 90 || c.rot === 270) asp = 1 / asp;
        rc.maskPng = await Api.writeOverlay(id, `mask_${c.id}`, maskPng(c.mask, asp));
      }
      // shape and light-leak transitions need their moving mask / light drawn here
      const def = transDef(c.transitionIn?.kind), a = prevOf(c, clips);
      if (def?.frames && a && c.start >= o.start) {
        this.prep.set('Preparing transitions');
        rc.transitionIn = { ...c.transitionIn!, kind: def.id, frames: await this.transFrames(id, c.id, def.id, def.frames, transLen(c, a), s.fps, c.transitionIn?.spot ?? defaultSpot()) };
      } else if (c.transitionIn) rc.transitionIn = { ...c.transitionIn, kind: def?.id ?? c.transitionIn.kind };
      if (rc.transitionIn && isSpot(rc.transitionIn.kind)) rc.transitionIn.spot = c.transitionIn?.spot ?? defaultSpot();
      rclips.push(rc);
    }
    if (missing.length) throw new Error('These files are missing: ' + [...new Set(missing)].join(', ') + '. Relink them in the Media panel.');
    if (!rclips.length && !d.lyrics.some((l) => l.start != null) && !d.titles.length) throw new Error('Nothing to export yet. Add clips to the timeline first.');

    const overlays: unknown[] = [];
    await ensureStyles(projectStyles(d), [this.store.branding().font]);
    // every lyric line, title and card text becomes one overlay: a still PNG, or a short frame list while it animates
    const items: { ly: Lyric; st: LyricStyle; a: number; b: number; tag: string; mv?: Movable }[] = [];
    if (!o.short && !o.still) {
      const full = contentEnd(d);
      const { intro, outro } = d.cards;
      const cards: [typeof intro, number, number, string][] = [];
      if (intro.enabled && (intro.title.trim() || intro.subtitle.trim())) cards.push([intro, 0, Math.min(intro.duration, Math.max(full, intro.duration)), 'intro']);
      if (outro.enabled && (outro.title.trim() || outro.subtitle.trim())) cards.push([outro, Math.max(0, full - outro.duration), full, 'outro']);
      for (const [card, cs, ce, key] of cards) {
        if (ce <= o.start || cs >= o.end) continue;
        if (card.dim > 0.005) overlays.push({ path: await Api.writeOverlay(id, key + 'dim', cardDimPng(card, W, H)), start: cs, end: ce, x: 0, y: 0, fadeIn: 0.5, fadeOut: 0.5 });
        for (const it of cardItems(card, cs, ce)) items.push({ ...it, tag: key });
      }
    }
    for (const ly of timed(d.lyrics).filter((l) => l.text.trim())) {
      items.push({ ly, st: lineStyle(d, ly), a: ly.start!, b: effEnd(d.lyrics, ly, this.store.duration()), tag: 'ly', mv: lineMotion(d, ly) });
    }
    for (const ti of d.titles.filter((x) => x.text.trim())) items.push({ ly: titleAsLyric(ti), st: ti.style, a: ti.start, b: ti.end, tag: 'ti', mv: ti });
    const shown = items.filter((it) => it.b > o.start && it.a < o.end);
    let n = 0;
    for (const it of shown) {
      n++;
      this.prep.set(`Preparing text ${n}/${shown.length}`);
      await new Promise((r) => setTimeout(r)); // keep the window responsive
      if (o.still) {
        const png = lyricPngAt(it.ly, it.st, W, H, o.start, it.a, it.b, it.mv);
        overlays.push({ path: await Api.writeOverlay(id, `${it.tag}${n}`, png.b64), start: o.start, end: o.end, x: png.x, y: png.y, fadeIn: 0, fadeOut: 0 });
        continue;
      }
      const seq = lyricFrames(it.ly, it.st, W, H, it.a, it.b, s.fps, it.mv);
      if (!seq.frames.length) continue;
      if (seq.frames.length === 1) {
        const path = await Api.writeOverlay(id, `${it.tag}${n}`, seq.frames[0].b64);
        overlays.push({ path, start: it.a, end: it.b, x: seq.x, y: seq.y, fadeIn: 0, fadeOut: 0 });
        continue;
      }
      const paths: string[] = [];
      for (let k = 0; k < seq.frames.length; k++) paths.push(await Api.writeOverlay(id, `${it.tag}${n}_${k}`, seq.frames[k].b64));
      const q = (p: string) => "'" + p.replace(/\\/g, '/').replace(/'/g, "'\\''") + "'";
      let list = 'ffconcat version 1.0\n';
      seq.frames.forEach((f, k) => { list += `file ${q(paths[k])}\nduration ${Math.max(0.001, f.dur).toFixed(4)}\n`; });
      list += `file ${q(paths[paths.length - 1])}\n`;
      const listPath = join(dirname(paths[0]), `${it.tag}${n}.ffconcat`);
      await Api.writeText(listPath, list);
      overlays.push({ path: listPath, concat: true, start: it.a, end: it.b, x: seq.x, y: seq.y, fadeIn: 0, fadeOut: 0 });
    }
    this.prep.set('Preparing overlays');
    const br = this.store.branding();
    if (hasBranding(br)) {
      const b64 = await brandingPng(br, W, H);
      if (b64) overlays.push({ path: await Api.writeOverlay(id, 'branding', b64), start: o.start, end: o.end, x: 0, y: 0, fadeIn: 0, fadeOut: 0 });
    }
    const output = await this.freeName(o.base, o.ext ?? 'mp4');
    const req = {
      id, name: o.name, output, width: W, height: H, fps: s.fps, start: o.start, end: o.end,
      encoder: this.encoderName(), crf: CRF[s.quality], audioBitrateK: 192, still: !!o.still, bitrateK: Math.round((s.bitrate || 0) * 1000),
      metadata: this.metadata(d),
      backgroundPng: d.background?.on ? await Api.writeOverlay(id, 'background', backgroundPng(d.background, W, H)) : '',
      globalFade: o.short ? 0 : d.globalFade, clips: rclips, overlays, visualizer: d.visualizer ?? null,
      fx: await this.fxList(id, W, H, o.start, o.end), loudnorm: this.settings().loudness, beatPeriod: this.store.beatGrid()?.period ?? 0, beatPhase: (this.store.beatGrid()?.phase ?? 0) - o.start,
    };
    this.prep.set('');
    await Api.queueAdd(req);
    this.batch.update((b) => [...b, id]);
  }

  /** title, author and year written into the video file */
  private metadata(d: { name: string; author?: string; cards?: { intro?: { title: string; subtitle: string } } }): [string, string][] {
    const author = (d.author || this.store.settingsAuthor()).trim(), y = String(new Date().getFullYear());
    const m: [string, string][] = [['title', (d.cards?.intro?.title || d.name || '').trim()], ['date', y], ['comment', 'Made with V Edit' + (d.cards?.intro?.subtitle ? ' · ' + d.cards.intro.subtitle : '')]];
    if (author && this.store.settingsFlag('authorMeta')) m.push(['artist', author], ['album_artist', author], ['author', author], ['copyright', `© ${y} ${author}`]);
    return m.filter(([, v]) => !!v);
  }
  /** Effects in the exported part (times from its start); particle loops are drawn here as frames. */
  private async fxList(id: string, W: number, H: number, a: number, b: number) {
    const out = [];
    const q = (p: string) => "'" + p.replace(/\\/g, '/').replace(/'/g, "'\\''") + "'";
    for (const f of this.store.doc().fx ?? []) {
      if (f.on === false || f.end <= a || f.start >= b) continue;
      let frames = '';
      if (fxDef(f.kind)?.loop) {
        this.prep.set('Preparing effects');
        const pngs = loopFrames(f.kind, f.strength ?? 0.6, W, H);
        let list = 'ffconcat version 1.0\n', last = '';
        for (let i = 0; i < pngs.length; i++) { last = await Api.writeOverlay(id, `fx_${f.id}_${i}`, pngs[i]); list += `file ${q(last)}\nduration ${(LOOP_SECONDS / pngs.length).toFixed(4)}\n`; }
        frames = join(dirname(last), `fx_${f.id}.ffconcat`);
        await Api.writeText(frames, list);
      }
      out.push({ kind: f.kind, start: Math.max(0, f.start - a), end: Math.min(b, f.end) - a, strength: f.strength ?? 0.6, effect: f.effect ?? null, frames });
    }
    return out;
  }

  /** Frames for a shape (white on black) or light-leak transition, at a quarter of the size; FFmpeg scales them up. */
  private async transFrames(id: string, cid: string, kind: string, what: 'mask' | 'leak', dur: number, fps: number, spot: Spot = defaultSpot()): Promise<string> {
    const W = 480, H = 270, n = Math.max(2, Math.ceil(dur * fps));
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const x = cv.getContext('2d')!;
    const q = (p: string) => "'" + p.replace(/\\/g, '/').replace(/'/g, "'\\''") + "'";
    let list = 'ffconcat version 1.0\n', last = '';
    for (let k = 0; k < n; k++) {
      const p = (k + 0.5) / n;
      x.clearRect(0, 0, W, H);
      if (isSpot(kind)) spotMask(x, kind, spot, p, W, H);
      else if (what === 'mask') { x.fillStyle = '#000'; x.fillRect(0, 0, W, H); x.fillStyle = '#fff'; x.beginPath(); shapePath(x, kind, p, W, H); x.fill(); }
      else leakLayer(x, p, W, H, kind === 'leak-warm');
      last = await Api.writeOverlay(id, `tr_${cid}_${k}`, cv.toDataURL('image/png').split(',')[1]);
      list += `file ${q(last)}\nduration ${(dur / n).toFixed(4)}\n`;
    }
    list += `file ${q(last)}\n`;
    const lp = join(dirname(last), `tr_${cid}.ffconcat`);
    await Api.writeText(lp, list);
    return lp;
  }

  private rclip(c: Clip, kind: string, path: string, hasAudio: boolean, trackMuted: boolean, layer: number, srcDur = 0) {
    return {
      srcDur,
      alpha: (kind === 'image' && isSeeThrough(path)) || !!(c.key && c.key.on !== false) || !!(c.mask && c.mask.on !== false),
      crop: c.crop && c.crop.on !== false ? { l: c.crop.l, t: c.crop.t, r: c.crop.r, b: c.crop.b } : null,
      rot: c.rot ?? 0, flipH: !!c.flipH, flipV: !!c.flipV,
      key: c.key && c.key.on !== false ? { color: c.key.color, sim: c.key.sim, blend: c.key.blend } : null,
      maskPng: '',
      blend: c.blend && c.blend.on !== false && c.blend.mode !== 'normal' ? c.blend.mode : '',
      kind, path, layer, start: c.start, length: c.length, inPoint: c.inPoint, region: c.region, lead: c.lead, looped: c.loop && kind !== 'image',
      hasAudio, audioOn: c.audioOn && !trackMuted, volume: c.volume, fadeIn: c.fadeIn, fadeOut: c.fadeOut,
      transitionIn: c.transitionIn as ({ kind: string; duration: number; frames?: string; spot?: unknown } | null), transitionOut: c.transitionOut, effect: c.effect, fit: c.fit,
      speed: kind === 'image' ? 1 : c.speed || 1, zoom: c.zoom || 1, panX: c.panX ?? 0.5, panY: c.panY ?? 0.5, darkness: c.darkness || 0,
      pip: !!c.pip, boxX: c.boxX ?? 0.5, boxY: c.boxY ?? 0.5, boxW: c.boxW ?? 0.4, boxAr: c.pip ? c.boxAr ?? 0 : 0,
      volPts: (c.volPts ?? []).slice().sort((a, b) => a.t - b.t),
      reverse: !c.loop && !!c.reverse, freeze: !c.loop && kind === 'video' && !!c.freeze,
      curve: !c.loop && kind === 'video' && !c.freeze && !c.reverse && c.curve && c.curve.length > 1 ? curveSpeeds(c) : [],
      denoise: c.denoise ?? 0, echo: c.echo && c.echo.mix > 0 ? c.echo : null,
      ...(c.motionOff ? { keys: [], animIn: null, animOut: null, animLoop: null } : { keys: (c.keys ?? []).slice().sort((a, b) => a.t - b.t), animIn: c.animIn ?? null, animOut: c.animOut ?? null, animLoop: c.animLoop ?? null }),
    };
  }

  private shapeTall(): boolean {
    const s = this.settings().shape;
    return s === 'tall' || (s === 'project' && this.store.doc().aspect === '9:16');
  }

  async exportFull(test = false) {
    try {
      if (this.busy()) return;
      this.begin();
      if (!(await this.store.askName('export'))) return;
      this.prep.set('Preparing');
      await this.folderOk();
      const d = this.store.doc();
      const end = Math.max(contentEnd(d), 0);
      if (end < 0.1) throw new Error('Nothing to export yet. Add clips to the timeline first.');
      const tall = this.shapeTall();
      await this.queue({
        name: d.name + (test ? ' (test)' : ''), base: d.name + (test ? '-test' : '') + this.shapeTag(),
        tall, start: 0, end: test ? Math.min(20, end) : end,
      });
      this.store.notify('Added to the render queue');
    } catch (e) { this.fail(e); }
  }
  /** Export only part of the project (from/to in seconds). */
  async exportRange(from: number, to: number) {
    try {
      if (this.busy()) return;
      this.begin();
      if (!(await this.store.askName('export'))) return;
      this.prep.set('Preparing');
      await this.folderOk();
      const d = this.store.doc();
      const end = Math.min(to, contentEnd(d));
      if (!(end - from >= 0.5)) throw new Error('Choose a part that is at least half a second long.');
      const tall = this.shapeTall();
      const tag = `${Math.floor(from / 60)}m${Math.floor(from % 60)}s`;
      await this.queue({ name: `${d.name} (part)`, base: `${d.name}-part-${tag}` + this.shapeTag(), tall, start: Math.max(0, from), end });
      this.store.notify('Part added to the render queue');
    } catch (e) { this.fail(e); }
  }
  async exportShorts(ids: string[]) {
    try {
      if (this.busy()) return;
      this.begin();
      if (!(await this.store.askName('export'))) return;
      this.prep.set('Preparing');
      await this.folderOk();
      const d = this.store.doc();
      for (const id of ids) {
        const sh = d.shorts.find((x) => x.id === id);
        if (!sh) continue;
        if (sh.end - sh.start < 0.5) throw new Error(sh.name + ' is too short.');
        await this.queue({ name: `${d.name} - ${sh.name}`, base: `${d.name}-${sh.name}`, tall: true, start: sh.start, end: sh.end, short: sh });
      }
      this.store.notify(ids.length > 1 ? 'Shorts added to the render queue' : 'Short added to the render queue');
    } catch (e) { this.fail(e); }
  }
  async exportStill() {
    try {
      if (this.busy()) return;
      this.begin();
      if (!(await this.store.askName('export'))) return;
      this.prep.set('Preparing');
      await this.folderOk();
      const tall = this.shapeTall();
      const t = this.store.time();
      await this.queue({ name: this.store.doc().name + ' (thumbnail)', base: this.store.doc().name + '-thumbnail', tall, start: t, end: t + 0.1, still: true, ext: 'png' });
      this.store.notify('Thumbnail added to the render queue');
    } catch (e) { this.fail(e); }
  }
  async exportSrt() {
    try {
      const d = this.store.doc();
      if (!timed(d.lyrics).length) throw new Error('No lyric lines have a start time yet.');
      const p = await Api.pickTextSave(d.name, 'srt');
      if (!p) return;
      await Api.writeText(p, toSrt(d.lyrics, this.store.duration(), true));
      this.store.notify('Subtitle file saved');
    } catch (e) { this.fail(e); }
  }
  async exportLrc() {
    try {
      const d = this.store.doc();
      if (!timed(d.lyrics).length) throw new Error('No lyric lines have a start time yet.');
      const p = await Api.pickTextSave(d.name, 'lrc');
      if (!p) return;
      await Api.writeText(p, toLrc(d.lyrics, this.store.duration(), d.name));
      this.store.notify('Lyrics file (.lrc) saved');
    } catch (e) { this.fail(e); }
  }
  private fail(e: unknown) {
    this.prep.set('');
    const m = e instanceof Error ? e.message : String(e);
    if (m) this.store.notify(m, 'error');
  }
}
