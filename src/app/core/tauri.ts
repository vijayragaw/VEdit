/**
 * One place for everything that talks to the desktop side.
 * Inside the Tauri window it calls the Rust backend. In a plain browser (used for UI development
 * and automated UI tests) a small stand-in keeps the editor usable, without export.
 */
import { invoke as tInvoke, convertFileSrc } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { open as dOpen, save as dSave, ask as dAsk, message as dMessage } from '@tauri-apps/plugin-dialog';
import type { MediaItem } from './models';

export interface FfStatus { ok: boolean; version: string; hw: string[] }
export interface JobView {
  id: string; name: string; output: string; status: 'queued' | 'running' | 'done' | 'failed' | 'cancelled';
  progress: number; error: string; log: string; note: string; startedAt: number; finishedAt: number;
}
export interface SessionInfo { hasRecovery: boolean; savedAt: number }

export const isTauri = (): boolean => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/* ------------------------------ browser stand-in ------------------------------ */
const mockFiles = new Map<string, { file: File; url: string }>();
const mockOverlays = new Map<string, string>();

function pickBrowserFiles(accept: string, multiple: boolean): Promise<File[]> {
  return new Promise((res) => {
    const i = document.createElement('input');
    i.type = 'file'; i.accept = accept; i.multiple = multiple; i.style.display = 'none';
    i.onchange = () => { res(Array.from(i.files ?? [])); i.remove(); };
    i.oncancel = () => { res([]); i.remove(); };
    document.body.appendChild(i);
    i.click();
  });
}
function registerFile(f: File): string {
  const path = 'browser:/' + f.name;
  const old = mockFiles.get(path);
  if (old) URL.revokeObjectURL(old.url);
  mockFiles.set(path, { file: f, url: URL.createObjectURL(f) });
  return path;
}
const IMG = /\.(jpe?g|png|webp|bmp|gif)$/i;
const AUD = /\.(mp3|wav|m4a|aac|flac|ogg|opus)$/i;

async function mockProbe(path: string): Promise<any> {
  const m = mockFiles.get(path);
  if (!m) throw new Error('File not found: ' + path);
  const name = path.split('/').pop()!;
  const base = { path, name, size: m.file.size, codec: '' };
  if (IMG.test(name)) {
    const bmp = await createImageBitmap(m.file);
    return { ...base, kind: 'image', duration: 5, width: bmp.width, height: bmp.height, fps: 0, hasAudio: false };
  }
  const isAudio = AUD.test(name) || m.file.type.startsWith('audio');
  const el = document.createElement(isAudio ? 'audio' : 'video');
  el.preload = 'metadata'; el.src = m.url;
  await new Promise<void>((ok, bad) => { el.onloadedmetadata = () => ok(); el.onerror = () => bad(new Error('This browser cannot read ' + name)); });
  const v = el as HTMLVideoElement;
  let hasAudio = isAudio;
  if (!isAudio) {
    const a: any = el;
    hasAudio = a.mozHasAudio ?? (a.webkitAudioDecodedByteCount !== undefined ? true : true);
  }
  return { ...base, kind: isAudio ? 'audio' : 'video', duration: el.duration, width: v.videoWidth || 0, height: v.videoHeight || 0, fps: 30, hasAudio };
}

export interface SoundInfo { voice: [number, number][]; beats: number[]; bpm: number; mono: boolean }
/** Browser preview: a rough guess from the loudness (the app does the real analysis). */
async function mockSound(path: string): Promise<SoundInfo> {
  const b64 = await mockWaveform(path);
  const p = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const voice: [number, number][] = [];
  let a = -1;
  for (let i = 0; i < p.length; i += 5) {
    const loud = p[i] > 140;
    if (loud && a < 0) a = i / 100;
    if (!loud && a >= 0) { if (i / 100 - a > 0.35) voice.push([a, i / 100]); a = -1; }
  }
  const beats: number[] = [];
  for (let t = 0; t < p.length / 100; t += 0.5) beats.push(+t.toFixed(2));
  return { voice, beats, bpm: 120, mono: false };
}
async function mockWaveform(path: string): Promise<string> {
  const m = mockFiles.get(path);
  if (!m) throw new Error('missing');
  const ac = new AudioContext();
  const buf = await ac.decodeAudioData(await m.file.arrayBuffer());
  ac.close();
  const d = buf.getChannelData(0), per = Math.floor(buf.sampleRate / 100), n = Math.ceil(d.length / per);
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    let mx = 0;
    for (let j = i * per; j < Math.min(d.length, (i + 1) * per); j += 8) mx = Math.max(mx, Math.abs(d[j]));
    out[i] = Math.min(255, Math.sqrt(mx) * 255);
  }
  let s = '';
  for (let i = 0; i < out.length; i += 8192) s += String.fromCharCode(...out.subarray(i, i + 8192));
  return btoa(s);
}

async function mockThumb(path: string, kind: string): Promise<string> {
  const m = mockFiles.get(path);
  if (!m || kind === 'audio') return '';
  const c = document.createElement('canvas'); c.width = 256; c.height = 144;
  const g = c.getContext('2d')!;
  if (kind === 'image') { const b = await createImageBitmap(m.file); g.drawImage(b, 0, 0, 256, 144); }
  else {
    const v = document.createElement('video'); v.muted = true; v.src = m.url; v.preload = 'auto';
    await new Promise<void>((ok) => { v.onloadeddata = () => ok(); v.onerror = () => ok(); });
    v.currentTime = Math.min(1, (v.duration || 1) * 0.1);
    await new Promise<void>((ok) => { v.onseeked = () => ok(); setTimeout(ok, 1500); });
    try { g.drawImage(v, 0, 0, 256, 144); } catch { /* ignore */ }
  }
  return c.toDataURL('image/jpeg', 0.7);
}

/* ------------------------------------ API ------------------------------------ */
const LS = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const LSset = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } };

export const Api = {
  isTauri,
  toUrl(path: string): string {
    if (!path) return '';
    if (path.startsWith('data:') || path.startsWith('blob:')) return path;
    if (!isTauri()) return mockFiles.get(path)?.url ?? '';
    return convertFileSrc(path);
  },
  async ffmpegStatus(): Promise<FfStatus> {
    return isTauri() ? tInvoke('ffmpeg_status') : { ok: false, version: 'Browser preview (no FFmpeg)', hw: [] };
  },
  async probe(path: string): Promise<Omit<MediaItem, 'id'>> {
    return isTauri() ? tInvoke('probe_media', { path }) : mockProbe(path);
  },
  async thumbnail(path: string, kind: string, duration: number): Promise<string> {
    return isTauri() ? tInvoke('make_thumbnail', { path, kind, duration }) : mockThumb(path, kind);
  },
  /** Where someone sings and where the beats are in a song (no AI). */
  async soundInfo(path: string): Promise<SoundInfo> {
    if (isTauri()) return tInvoke('sound_info', { path });
    return mockSound(path);
  },
  async waveform(path: string): Promise<Uint8Array> {
    const b64: string = isTauri() ? await tInvoke('get_waveform', { path }) : await mockWaveform(path);
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  },
  async proxy(path: string, kind: string): Promise<string> {
    if (!isTauri()) throw new Error('Preview copies are only available in the desktop app.');
    return tInvoke('make_proxy', { path, kind });
  },
  async lyricsTags(path: string): Promise<string> {
    return isTauri() ? tInvoke('read_lyrics_tags', { path }) : '';
  },
  async writeOverlay(job: string, name: string, b64: string): Promise<string> {
    if (!isTauri()) { mockOverlays.set(job + '/' + name, b64); return job + '/' + name; }
    return tInvoke('write_overlay', { job, name, b64 });
  },
  async writeText(path: string, text: string): Promise<void> {
    if (!isTauri()) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' })); a.download = path.split(/[\\/]/).pop() || 'file.txt'; a.click(); return; }
    return tInvoke('write_text_file', { path, text });
  },
  async saveProject(path: string, json: string): Promise<void> {
    if (!isTauri()) { LSset('vedit.mock.project', json); return; }
    return tInvoke('save_project_file', { path, json });
  },
  /** keeps this project's unsaved work in its own backup (not shared with other projects) */
  async projectAutosave(path: string, json: string): Promise<void> { if (isTauri()) await tInvoke('project_autosave', { path, json }); },
  async projectVersions(path: string): Promise<{ file: string; at: number; size: number; autosave: boolean; items: number }[]> {
    return isTauri() ? tInvoke('project_versions', { path }) : [];
  },
  /** clips + lyric lines + texts in a project file (0 when empty or missing) */
  async projectItems(path: string): Promise<number> { return isTauri() ? tInvoke('project_items', { path }) : 0; },
  async loadProject(path: string): Promise<string> {
    if (!isTauri()) return LS('vedit.mock.project') ?? '';
    return tInvoke('load_project_file', { path });
  },
  async autosaveWrite(json: string): Promise<void> {
    if (!isTauri()) { LSset('vedit.autosave', json); return; }
    return tInvoke('autosave_write', { json });
  },
  async autosaveRead(): Promise<string | null> {
    return isTauri() ? tInvoke('autosave_read') : LS('vedit.autosave');
  },
  async sessionStart(): Promise<SessionInfo> {
    if (!isTauri()) {
      const crashed = LS('vedit.lock') === '1' && !!LS('vedit.autosave');
      LSset('vedit.lock', '1');
      return { hasRecovery: crashed, savedAt: Date.now() / 1000 };
    }
    return tInvoke('session_start');
  },
  async sessionEnd(keepAutosave: boolean): Promise<void> {
    if (!isTauri()) { LSset('vedit.lock', '0'); if (!keepAutosave) { try { localStorage.removeItem('vedit.autosave'); } catch { /* */ } } return; }
    return tInvoke('session_end', { keepAutosave });
  },
  async filesExist(paths: string[]): Promise<boolean[]> {
    return isTauri() ? tInvoke('files_exist', { paths }) : paths.map((p) => mockFiles.has(p));
  },
  async defaultOutputDir(): Promise<string> {
    return isTauri() ? tInvoke('default_output_dir') : '';
  },
  async templatesRead(): Promise<string> { return isTauri() ? tInvoke('templates_read') : LS('vedit.templates') ?? ''; },
  async templatesWrite(json: string): Promise<void> { if (isTauri()) await tInvoke('templates_write', { json }); else LSset('vedit.templates', json); },
  async pickTextOpen(ext: string, label: string): Promise<{ name: string; text: string } | null> {
    if (!isTauri()) { const f = await pickBrowserFiles('.' + ext + ',.json', false); return f[0] ? { name: f[0].name, text: await f[0].text() } : null; }
    const r = (await dOpen({ multiple: false, filters: [{ name: label, extensions: [ext, 'json'] }] })) as string | null;
    if (!r) return null;
    return { name: r.split(/[\\/]/).pop() || r, text: await (await fetch(convertFileSrc(r))).text() };
  },
  /** keeps a picture made in the editor (data URL) in V Edit's own folder; returns its path (browser: the data URL) */
  async writeAsset(dataUrl: string, ext = 'png'): Promise<string> { return isTauri() ? tInvoke('write_asset', { b64: dataUrl, ext }) : dataUrl; },
  async writeImage(path: string, dataUrl: string): Promise<void> {
    if (!isTauri()) { const a = document.createElement('a'); a.href = dataUrl; a.download = path.split(/[\\/]/).pop() || 'thumbnail.jpg'; a.click(); return; }
    await tInvoke('write_image', { path, b64: dataUrl });
  },
  /** Looks for files by name in a folder and its subfolders ("" where not found). */
  async findFiles(dir: string, names: string[]): Promise<string[]> {
    return isTauri() ? tInvoke('find_files', { dir, names }) : names.map(() => '');
  },
  async copyFile(from: string, to: string): Promise<void> {
    if (!isTauri()) throw new Error('Collect project needs the V Edit desktop app.');
    await tInvoke('copy_file', { from, to });
  },
  /** "" when V Edit can save in the folder, else a plain message. */
  async checkWritable(dir: string): Promise<string> {
    return isTauri() ? tInvoke('check_writable', { dir }) : '';
  },
  async openPath(path: string): Promise<void> {
    if (isTauri()) await tInvoke('open_path', { path });
  },
  async reveal(path: string): Promise<void> {
    if (isTauri()) await tInvoke('reveal_in_folder', { path });
  },
  async queueAdd(req: unknown): Promise<string> {
    if (!isTauri()) throw new Error('Exporting needs the V Edit desktop app (FFmpeg runs locally there).');
    return tInvoke('queue_add', { req });
  },
  async queueList(): Promise<JobView[]> {
    return isTauri() ? tInvoke('queue_list') : [];
  },
  async queueCancel(id: string) { if (isTauri()) await tInvoke('queue_cancel', { id }); },
  async queueRemove(id: string) { if (isTauri()) await tInvoke('queue_remove', { id }); },
  async queueClearFinished() { if (isTauri()) await tInvoke('queue_clear_finished'); },
  async onQueue(cb: (jobs: JobView[]) => void): Promise<() => void> {
    if (!isTauri()) return () => undefined;
    return listen<JobView[]>('queue-changed', (e) => cb(e.payload));
  },
  async onFileDrop(cb: (paths: string[]) => void): Promise<() => void> {
    if (!isTauri()) return () => undefined;
    const { getCurrentWebview } = await import('@tauri-apps/api/webview');
    return getCurrentWebview().onDragDropEvent((e) => {
      if (e.payload.type === 'drop') cb(e.payload.paths);
    });
  },
  async closeWindow() {
    if (!isTauri()) return;
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    await getCurrentWindow().destroy();
  },
  async onCloseRequested(cb: () => Promise<boolean>): Promise<() => void> {
    if (!isTauri()) return () => undefined;
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    return getCurrentWindow().onCloseRequested(async (ev) => { ev.preventDefault(); if (await cb()) await getCurrentWindow().destroy(); });
  },

  /* dialogs */
  async pickMedia(): Promise<string[]> {
    if (!isTauri()) return (await pickBrowserFiles('video/*,audio/*,image/*', true)).map(registerFile);
    const r = await dOpen({
      multiple: true,
      filters: [
        { name: 'Video, audio and images', extensions: ['mp4', 'mov', 'mkv', 'webm', 'avi', 'm4v', 'mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'jpg', 'jpeg', 'png', 'webp', 'bmp'] },
      ],
    });
    return Array.isArray(r) ? r : r ? [r] : [];
  },
  async pickImage(): Promise<string> {
    if (!isTauri()) { const f = await pickBrowserFiles('image/*', false); return f[0] ? registerFile(f[0]) : ''; }
    const r = await dOpen({ multiple: false, filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }] });
    return (r as string) || '';
  },
  async pickFont(): Promise<string> {
    if (!isTauri()) { const f = await pickBrowserFiles('.ttf,.otf,.woff,.woff2', false); return f[0] ? registerFile(f[0]) : ''; }
    const r = await dOpen({ multiple: false, filters: [{ name: 'Fonts', extensions: ['ttf', 'otf', 'woff', 'woff2'] }] });
    return (r as string) || '';
  },
  async pickFolder(): Promise<string> {
    if (!isTauri()) return '';
    const r = await dOpen({ directory: true, multiple: false });
    return (r as string) || '';
  },
  async pickProjectOpen(): Promise<string> {
    if (!isTauri()) return 'browser:project';
    const r = await dOpen({ multiple: false, filters: [{ name: 'V Edit project', extensions: ['vedit'] }] });
    return (r as string) || '';
  },
  async pickProjectSave(name: string): Promise<string> {
    if (!isTauri()) return 'browser:project';
    return (await dSave({ defaultPath: name + '.vedit', filters: [{ name: 'V Edit project', extensions: ['vedit'] }] })) || '';
  },
  async pickTextSave(name: string, ext: string): Promise<string> {
    if (!isTauri()) return name + '.' + ext;
    return (await dSave({ defaultPath: name + '.' + ext, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] })) || '';
  },
  async pickLyricsFile(): Promise<{ name: string; text: string } | null> {
    if (!isTauri()) { const f = await pickBrowserFiles('.srt,.lrc,.txt', false); return f[0] ? { name: f[0].name, text: await f[0].text() } : null; }
    const r = (await dOpen({ multiple: false, filters: [{ name: 'Subtitles / lyrics / text', extensions: ['srt', 'lrc', 'txt'] }] })) as string | null;
    if (!r) return null;
    const url = convertFileSrc(r);
    return { name: r.split(/[\\/]/).pop() || r, text: await (await fetch(url)).text() };
  },
  async ask(msg: string, ok: string, cancel: string): Promise<boolean> {
    if (!isTauri()) return confirm(msg);
    return dAsk(msg, { title: 'V Edit', okLabel: ok, cancelLabel: cancel });
  },
  async info(msg: string): Promise<void> {
    if (!isTauri()) { alert(msg); return; }
    await dMessage(msg, { title: 'V Edit' });
  },
  getLS: LS, setLS: LSset,
};
