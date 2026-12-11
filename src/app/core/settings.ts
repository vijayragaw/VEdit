/** App settings kept on this computer: colour theme, interface size, hover help and keyboard shortcuts. */
import { Injectable, signal } from '@angular/core';
import { Api } from './tauri';

export type ThemeId = 'karaoke' | 'teal' | 'midnight' | 'rose' | 'light' | 'contrast';
export const THEMES: { id: ThemeId; name: string; bg: string; ac: string; ink: string }[] = [
  { id: 'karaoke', name: 'Karaoke', bg: '#14121f', ac: '#ffd54a', ink: '#f1eefb' },
  { id: 'teal', name: 'Teal', bg: '#17181b', ac: '#20c5d0', ink: '#ecedf0' },
  { id: 'midnight', name: 'Midnight blue', bg: '#0f1626', ac: '#5b9cff', ink: '#e8eefb' },
  { id: 'rose', name: 'Rose', bg: '#1b1418', ac: '#f472b6', ink: '#f6ecf1' },
  { id: 'light', name: 'Light', bg: '#f4f5f7', ac: '#0e8f98', ink: '#17181b' },
  { id: 'contrast', name: 'High contrast', bg: '#000000', ac: '#ffe500', ink: '#ffffff' },
];

export interface Shortcut { id: string; label: string; keys: string; group: string }
/** Every keyboard shortcut. `keys` is the default; people can change any of them. */
/** default state of each 2.2.0 switch */
export const FLAG_DEFAULTS = {
  clipsStop: true, // clips stop at their neighbours instead of sliding over them
  guideCenter: true, // centre lines + snap on the player
  guideSmart: true, // lines to other items' edges and centres
  guideReadout: true, // X / Y % while dragging
  guideGrid: false, // rule-of-thirds grid
  guideSafe: false, // Shorts / Reels safe area
  proxy: false, // smooth preview copies for big videos
  pages: true, // pages like DaVinci Resolve (off = Simple: one page)
  autoUpdate: true, // check GitHub for a new version when V Edit starts
  splash: true, // loading card while V Edit opens
  nameAsk: true, // ask for a name before export and close when the project is Untitled
  authorMeta: true, // write the author's name into exported videos
  // warnings (2.4.1)
  warnClose: true, warnOpen: true, warnRecovery: true, warnDeleteMany: true, warnDeleteEvery: false, warnRipple: true,
  warnShort: true, warnLyrics: true, warnMarkers: true, warnLayer: true, warnCancelJob: true, warnDiscard: true, warnAspect: true,
};
/** the warnings shown in Settings › Warnings */
export const WARNINGS: { k: keyof typeof FLAG_DEFAULTS; l: string; d: string }[] = [
  { k: 'warnClose', l: 'Closing V Edit', d: 'Asks every time, even when everything is saved.' },
  { k: 'warnOpen', l: 'Opening another project or starting a new one', d: 'Asks even when the current project is saved.' },
  { k: 'warnRecovery', l: 'Throwing away recovered work', d: '"Start fresh" on the recovery message deletes the backup for good.' },
  { k: 'warnDeleteMany', l: 'Deleting several things at once', d: 'Clips, texts, lyric lines or effects picked together.' },
  { k: 'warnDeleteEvery', l: 'Every delete, even one thing', d: 'Off: one thing goes at once (Ctrl+Z brings it back).' },
  { k: 'warnRipple', l: 'Ripple delete', d: 'Everything after the deleted part moves left.' },
  { k: 'warnShort', l: 'Removing a Short', d: '' },
  { k: 'warnLyrics', l: 'Clearing lyrics or a lyric line with word timings', d: '' },
  { k: 'warnMarkers', l: 'Deleting all markers', d: '' },
  { k: 'warnLayer', l: 'Deleting a thumbnail layer', d: '' },
  { k: 'warnCancelJob', l: 'Cancelling one render', d: 'The half-made file is removed.' },
  { k: 'warnDiscard', l: 'Closing a window with typed changes', d: 'For example the "one design for many songs" list.' },
  { k: 'warnAspect', l: 'Changing the project shape', d: 'Text and pictures move to fit the new shape.' },
];

export const SHORTCUTS: Shortcut[] = [
  { id: 'play', label: 'Play or pause', keys: 'Space', group: 'Play' },
  { id: 'back1', label: 'Back 1 second', keys: 'ArrowLeft', group: 'Play' },
  { id: 'fwd1', label: 'Forward 1 second', keys: 'ArrowRight', group: 'Play' },
  { id: 'back5', label: 'Back 5 seconds', keys: 'Shift+ArrowLeft', group: 'Play' },
  { id: 'fwd5', label: 'Forward 5 seconds', keys: 'Shift+ArrowRight', group: 'Play' },
  { id: 'home', label: 'Go to start', keys: 'Home', group: 'Play' },
  { id: 'nextVoice', label: 'Go to where singing starts next', keys: ']', group: 'Play' },
  { id: 'prevVoice', label: 'Go back to where singing started', keys: '[', group: 'Play' },
  { id: 'full', label: 'Full-screen preview on or off', keys: 'F', group: 'Play' },
  { id: 'end', label: 'Go to end', keys: 'End', group: 'Play' },
  { id: 'split', label: 'Split at playhead', keys: 'S', group: 'Edit' },
  { id: 'loop', label: 'Repeat clip on or off', keys: 'Shift+L', group: 'Edit' },
  { id: 'delete', label: 'Delete selected (or the picked part of the music)', keys: 'Delete', group: 'Edit' },
  { id: 'duplicate', label: 'Duplicate', keys: 'Ctrl+D', group: 'Edit' },
  { id: 'copy', label: 'Copy', keys: 'Ctrl+C', group: 'Edit' },
  { id: 'paste', label: 'Paste at playhead', keys: 'Ctrl+V', group: 'Edit' },
  { id: 'undo', label: 'Undo', keys: 'Ctrl+Z', group: 'Edit' },
  { id: 'redo', label: 'Redo', keys: 'Ctrl+Y', group: 'Edit' },
  { id: 'addText', label: 'Add text at playhead', keys: 'T', group: 'Edit' },
  { id: 'key', label: 'Add a keyframe at the playhead (selected picture or text)', keys: 'Shift+K', group: 'Edit' },
  { id: 'marker', label: 'Add a marker at the playhead', keys: 'M', group: 'Edit' },
  { id: 'jklJ', label: 'J: step back', keys: 'J', group: 'Play' },
  { id: 'jklK', label: 'K: stop', keys: 'K', group: 'Play' },
  { id: 'jklL', label: 'L: play (press again for 2×, 4×)', keys: 'L', group: 'Play' },
  { id: 'selAfter', label: 'Select everything after the playhead', keys: 'Ctrl+ArrowRight', group: 'Edit' },
  { id: 'selAll', label: 'Select all on the timeline', keys: 'Ctrl+A', group: 'Edit' },
  { id: 'ripple', label: 'Ripple delete (delete and close the gap)', keys: 'Shift+Delete', group: 'Edit' },
  { id: 'zoomFit', label: 'Zoom to fit the project', keys: 'Shift+Z', group: 'Edit' },
  { id: 'zoomSel', label: 'Zoom to the selection', keys: 'Z', group: 'Edit' },
  { id: 'tapStart', label: 'Lyrics: tap line start', keys: 'Enter', group: 'Lyrics' },
  { id: 'tapEnd', label: 'Lyrics: tap line end', keys: 'E', group: 'Lyrics' },
  { id: 'tapWord', label: 'Lyrics: tap word', keys: 'W', group: 'Lyrics' },
  { id: 'new', label: 'New project', keys: 'Ctrl+N', group: 'File' },
  { id: 'open', label: 'Open project', keys: 'Ctrl+O', group: 'File' },
  { id: 'save', label: 'Save', keys: 'Ctrl+S', group: 'File' },
  { id: 'saveAs', label: 'Save as', keys: 'Ctrl+Shift+S', group: 'File' },
  { id: 'import', label: 'Import media', keys: 'Ctrl+I', group: 'File' },
  { id: 'export', label: 'Export', keys: 'Ctrl+E', group: 'File' },
  { id: 'help', label: 'Show shortcuts', keys: 'Shift+/', group: 'App' },
  { id: 'settings', label: 'Open Settings', keys: 'Ctrl+,', group: 'App' },
];
/** Shortcuts that cannot be changed (shown in the list for reference). */
export const FIXED_KEYS: { label: string; keys: string }[] = [
  { label: 'Switch tools (Media, Lyrics, Text, Stickers, Filters, Transitions, Shorts)', keys: '1 … 7' },
  { label: 'Move the selected text, logo or picture', keys: 'Arrow keys (Shift = bigger step)' },
  { label: 'Pick several items on the timeline', keys: 'Ctrl+click' },
  { label: 'Zoom the timeline', keys: 'Ctrl+mouse wheel' },
  { label: 'Close a dialog, clear the picked part', keys: 'Esc' },
];

/** "Ctrl+Shift+S" style name of a key press (by physical key, so it works with any keyboard layout). */
export function keyName(e: KeyboardEvent): string {
  const c = e.code;
  let k = c.startsWith('Key') ? c.slice(3) : c.startsWith('Digit') ? c.slice(5) : c.startsWith('Numpad') ? 'Num' + c.slice(6) : c;
  const map: Record<string, string> = { Slash: '/', Period: '.', Comma: ',', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'", Backquote: '`', Backslash: '\\' };
  k = map[k] ?? k;
  if (k === 'Backspace') k = 'Delete';
  return (e.ctrlKey || e.metaKey ? 'Ctrl+' : '') + (e.altKey ? 'Alt+' : '') + (e.shiftKey ? 'Shift+' : '') + k;
}
/** Friendly label: "Shift+/" shows as "?", "ArrowLeft" as "←". */
export function keyLabel(k: string): string {
  return k.replace('Shift+/', '?').replace('ArrowLeft', '←').replace('ArrowRight', '→').replace('ArrowUp', '↑').replace('ArrowDown', '↓');
}

const LS = 'vedit.settings';

@Injectable({ providedIn: 'root' })
export class Settings {
  readonly theme = signal<ThemeId>('karaoke');
  readonly large = signal(false);
  readonly hoverHelp = signal(true);
  /** new pictures fill the gap to the next clip (or to the end of the song) */
  readonly autoFill = signal(false);
  /** voice shading on songs (and snapping to where singing starts) */
  readonly voiceShow = signal(true);
  /** beat marks (and snapping to beats) */
  readonly beatShow = signal(true);
  readonly keys = signal<Record<string, string>>({});
  /** on/off switches added in 2.2.0 (missing = default) */
  readonly flags = signal<Record<string, boolean>>({});
  /** warnings where "Don't ask again" was ticked */
  readonly dontAsk = signal<string[]>([]);
  /** your name: written into exported videos and new projects */
  readonly author = signal('');
  setDontAsk(k: string) { if (!this.dontAsk().includes(k)) { this.dontAsk.set([...this.dontAsk(), k]); this.save(); } }
  resetDontAsk() { this.dontAsk.set([]); this.save(); }
  setAuthor(v: string) { this.author.set(v.trim()); this.save(); }
  flag(name: keyof typeof FLAG_DEFAULTS): boolean { return this.flags()[name] ?? FLAG_DEFAULTS[name]; }
  setFlag(name: keyof typeof FLAG_DEFAULTS, v: boolean) { this.flags.set({ ...this.flags(), [name]: v }); this.save(); }

  constructor() {
    try {
      const s = JSON.parse(Api.getLS(LS) || '{}');
      if (THEMES.some((t) => t.id === s.theme)) this.theme.set(s.theme);
      this.large.set(!!s.large);
      this.hoverHelp.set(s.hoverHelp !== false);
      this.autoFill.set(!!s.autoFill);
      this.voiceShow.set(s.voiceShow !== false);
      this.beatShow.set(s.beatShow !== false);
      if (s.keys && typeof s.keys === 'object') this.keys.set(s.keys);
      if (s.flags && typeof s.flags === 'object') this.flags.set(s.flags);
      if (Array.isArray(s.dontAsk)) this.dontAsk.set(s.dontAsk);
      if (typeof s.author === 'string') this.author.set(s.author);
    } catch { /* first run */ }
    this.apply();
  }
  private save() {
    Api.setLS(LS, JSON.stringify({ theme: this.theme(), large: this.large(), hoverHelp: this.hoverHelp(), autoFill: this.autoFill(), voiceShow: this.voiceShow(), beatShow: this.beatShow(), keys: this.keys(), flags: this.flags(), dontAsk: this.dontAsk(), author: this.author() }));
    // the loading card reads this before V Edit starts
    try { localStorage.setItem('vedit.splash', this.flag('splash') ? '1' : '0'); } catch { /* ignore */ }
    this.apply();
  }
  apply() {
    const r = document.documentElement;
    r.dataset['theme'] = this.theme();
    r.style.setProperty('zoom', this.large() ? '1.15' : '1');
  }
  setTheme(t: ThemeId) { this.theme.set(t); this.save(); }
  setLarge(v: boolean) { this.large.set(v); this.save(); }
  setHoverHelp(v: boolean) { this.hoverHelp.set(v); this.save(); }
  setAutoFill(v: boolean) { this.autoFill.set(v); this.save(); }
  setVoiceShow(v: boolean) { this.voiceShow.set(v); this.save(); }
  setBeatShow(v: boolean) { this.beatShow.set(v); this.save(); }

  keyOf(id: string): string { return this.keys()[id] ?? SHORTCUTS.find((s) => s.id === id)?.keys ?? ''; }
  /** The action bound to a key press, or ''. */
  actionFor(k: string): string {
    for (const s of SHORTCUTS) if (this.keyOf(s.id) === k) return s.id;
    return '';
  }
  /** Gives an action a new key. Another action using that key loses it. Returns the action that lost it. */
  setKey(id: string, k: string): string {
    const taken = SHORTCUTS.find((s) => s.id !== id && this.keyOf(s.id) === k);
    const next = { ...this.keys(), [id]: k };
    if (taken) next[taken.id] = '';
    this.keys.set(next);
    this.save();
    return taken?.label ?? '';
  }
  resetKeys() { this.keys.set({}); this.save(); }
}
