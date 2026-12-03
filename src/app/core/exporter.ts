import { Injectable, computed, inject, signal } from '@angular/core';
import { Api, FfStatus, JobView } from './tauri';
import { Store } from './store';
import { Clip, Short, uid } from './models';
import { brandingPng, cardPng, hasBranding, layoutLyric, lyricPng, slideDistance, ensureFonts } from './overlay';
import { contentEnd, effectiveClips, layerOf } from './timeline-util';
import { effEnd, timed, toSrt } from './lyrics';
import { join } from './pathutil';

export interface ExportSettings {
  res: 720 | 1080 | 2160;
  fps: 30 | 60;
  quality: 'fast' | 'standard' | 'high';
  encoder: 'cpu' | 'gpu';
  shape: 'project' | 'wide' | 'tall';
  outDir: string;
}

const CRF = { fast: 24, standard: 20, high: 16 };
const safeName = (s: string) => s.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim() || 'video';

@Injectable({ providedIn: 'root' })
export class Exporter {
  private store = inject(Store);
  readonly jobs = signal<JobView[]>([]);
  readonly ff = signal<FfStatus>({ ok: true, version: '', hw: [] });
  readonly prep = signal('');
  readonly settings = signal<ExportSettings>({ res: 1080, fps: 30, quality: 'standard', encoder: 'cpu', shape: 'project', outDir: '' });
  readonly can4k = computed(() => this.ff().hw.length > 0 || (navigator.hardwareConcurrency || 2) >= 8);
  readonly working = computed(() => this.jobs().some((j) => j.status === 'running' || j.status === 'queued'));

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
    if (!this.ff().ok && Api.isTauri()) throw new Error('FFmpeg was not found. Reinstall V Edit, or place ffmpeg.exe and ffprobe.exe next to V Edit.exe.');
    const [W0, H0] = this.size(o.tall);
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
      rclips.push(this.rclip(c, m.kind, m.path, m.hasAudio, !!tr?.muted, layerOf(d, c.track)));
    }
    if (missing.length) throw new Error('These files are missing: ' + [...new Set(missing)].join(', ') + '. Relink them in the Media panel.');
    if (!rclips.length && !d.lyrics.some((l) => l.start != null)) throw new Error('Nothing to export yet. Add clips to the timeline first.');

    const overlays: unknown[] = [];
    const st = d.lyricStyle;
    if (!o.still || true) {
      await ensureFonts(st, [this.store.branding().font]);
      const probe = document.createElement('canvas').getContext('2d')!;
      const lines = timed(d.lyrics).filter((l) => l.text.trim());
      let n = 0;
      for (const ly of lines) {
        const a = ly.start!, b = effEnd(d.lyrics, ly, this.store.duration());
        if (b <= o.start || a >= o.end) continue;
        this.prep.set(`Preparing lyrics ${++n}/${lines.length}`);
        const L = layoutLyric(probe, ly, st, W, H);
        const words = ly.text.split(/\s+/).filter(Boolean).length;
        if (st.enter === 'word' && words > 1 && words <= 16) {
          const step = Math.max(0.1, st.enterDur) / words;
          for (let k = 1; k <= words; k++) {
            const png = lyricPng(ly, st, W, H, k);
            const path = await Api.writeOverlay(id, `ly${n}_${k}`, png.b64);
            const s0 = a + (k - 1) * step, e0 = k < words ? a + k * step : b;
            overlays.push({ path, start: s0, end: e0, x: png.x, y: png.y, fadeIn: Math.min(0.12, step), fadeOut: k === words && st.exit === 'fade' ? st.exitDur : 0 });
          }
        } else {
          const png = lyricPng(ly, st, W, H);
          const path = await Api.writeOverlay(id, `ly${n}`, png.b64);
          const anim = st.enter === 'word' ? 'fade' : st.enter;
          const slide = ['up', 'down', 'left', 'right'].includes(anim)
            ? { dir: anim, distance: slideDistance(anim, L.fs), duration: st.enterDur } : undefined;
          overlays.push({
            path, start: a, end: b, x: png.x, y: png.y,
            fadeIn: anim === 'none' ? 0 : st.enterDur, fadeOut: st.exit === 'fade' ? st.exitDur : 0, slide,
          });
        }
      }
    }
    this.prep.set('Preparing overlays');
    const br = this.store.branding();
    if (hasBranding(br)) {
      const b64 = await brandingPng(br, W, H);
      if (b64) overlays.push({ path: await Api.writeOverlay(id, 'branding', b64), start: o.start, end: o.end, x: 0, y: 0, fadeIn: 0, fadeOut: 0 });
    }
    if (!o.short && !o.still) {
      const full = contentEnd(d);
      const { intro, outro } = d.cards;
      if (intro.enabled && (intro.title.trim() || intro.subtitle.trim()) && o.start < intro.duration)
        overlays.push({ path: await Api.writeOverlay(id, 'intro', await cardPng(intro, st, W, H)), start: 0, end: Math.min(intro.duration, full), x: 0, y: 0, fadeIn: 0.5, fadeOut: 0.5 });
      if (outro.enabled && (outro.title.trim() || outro.subtitle.trim()) && o.end > full - outro.duration)
        overlays.push({ path: await Api.writeOverlay(id, 'outro', await cardPng(outro, st, W, H)), start: Math.max(0, full - outro.duration), end: full, x: 0, y: 0, fadeIn: 0.5, fadeOut: 0.5 });
    }
    const output = await this.freeName(o.base, o.ext ?? 'mp4');
    const req = {
      id, name: o.name, output, width: W, height: H, fps: s.fps, start: o.start, end: o.end,
      encoder: this.encoderName(), crf: CRF[s.quality], audioBitrateK: 192, still: !!o.still,
      globalFade: o.short ? 0 : d.globalFade, clips: rclips, overlays,
    };
    this.prep.set('');
    await Api.queueAdd(req);
  }

  private rclip(c: Clip, kind: string, path: string, hasAudio: boolean, trackMuted: boolean, layer: number) {
    return {
      kind, path, layer, start: c.start, length: c.length, inPoint: c.inPoint, region: c.region, lead: c.lead, looped: c.loop && kind !== 'image',
      hasAudio, audioOn: c.audioOn && !trackMuted, volume: c.volume, fadeIn: c.fadeIn, fadeOut: c.fadeOut,
      transitionIn: c.transitionIn, transitionOut: c.transitionOut, effect: c.effect, fit: c.fit,
    };
  }

  private shapeTall(): boolean {
    const s = this.settings().shape;
    return s === 'tall' || (s === 'project' && this.store.doc().aspect === '9:16');
  }

  async exportFull(test = false) {
    try {
      const d = this.store.doc();
      const end = Math.max(contentEnd(d), 0);
      if (end < 0.1) throw new Error('Nothing to export yet. Add clips to the timeline first.');
      const tall = this.shapeTall();
      await this.queue({
        name: d.name + (test ? ' (test)' : ''), base: d.name + (test ? '-test' : '') + (tall ? '-tall' : ''),
        tall, start: 0, end: test ? Math.min(20, end) : end,
      });
      this.store.notify('Added to the render queue');
    } catch (e) { this.fail(e); }
  }
  async exportShorts(ids: string[]) {
    try {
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
  private fail(e: unknown) {
    this.prep.set('');
    this.store.notify(e instanceof Error ? e.message : String(e), 'error');
  }
}
