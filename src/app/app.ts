import { DialogHost, Dialogs } from './ui/dialog';
import { MenuHost, Menus } from './ui/menu';
import { TemplatesPanel } from './ui/templates-ui';
import { Templates } from './core/templates';
import { Component, HostListener, OnInit, computed, effect, inject, signal, untracked } from '@angular/core';
import { Store } from './core/store';
import { Engine } from './core/engine';
import { Exporter } from './core/exporter';
import { Api } from './core/tauri';
import { Library } from './panels/library';
import { Mixer } from './panels/mixer';
import { ThumbEditor } from './thumb/thumb-editor';
import { LyricsPanel } from './panels/lyrics-panel';
import { ShortsPanel } from './panels/shorts-panel';
import { Preview } from './panels/preview';
import { Timeline } from './panels/timeline';
import { Inspector } from './panels/inspector';
import { ExportPanel } from './panels/export-panel';
import { FilterGallery, StickerGallery, TextGallery, TransitionGallery, FxGallery } from './panels/galleries';
import { Icon } from './ui/icons';
import { Tooltip } from './ui/tooltip';
import { Section, SettingsDialog } from './panels/settings-dialog';
import { Settings, keyName } from './core/settings';
import { Transform } from './core/transform';
import { Updater } from './core/updater';

type Page = 'media' | 'lyrics' | 'edit' | 'colour' | 'audio' | 'thumb' | 'export';
type LeftTab = 'media' | 'text' | 'stickers' | 'lyrics' | 'filters' | 'transitions' | 'effects' | 'shorts' | 'templates';

@Component({
  selector: 'app-root',
  imports: [Library, LyricsPanel, ShortsPanel, Preview, Timeline, Inspector, ExportPanel, TextGallery, StickerGallery, FilterGallery, TransitionGallery, FxGallery, Icon, Tooltip, SettingsDialog, DialogHost, MenuHost, TemplatesPanel, Mixer, ThumbEditor],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App implements OnInit {
  store = inject(Store);
  engine = inject(Engine);
  exporter = inject(Exporter);
  dialogs = inject(Dialogs);
  leftTab = signal<LeftTab>('media');
  private toolReq = effect(() => {
    const t = this.store.openTool();
    if (t) { this.leftTab.set(t as LeftTab); untracked(() => this.store.openTool.set(null)); }
  });
  exportOpen = signal(false);
  settingsOpen = signal<'' | Section>('');
  settings = inject(Settings);
  tf = inject(Transform);
  openSettings(t: Section) { this.settingsOpen.set(t); }
  tlHeight = signal(300);
  /* ------------------------------ pages (like DaVinci Resolve) ------------------------------ */
  readonly pages: { id: Page; label: string; icon: string; tip: string }[] = [
    { id: 'media', label: 'Media', icon: 'media', tip: 'Import and sort your files' },
    { id: 'lyrics', label: 'Lyrics', icon: 'lyrics', tip: 'Type and time the lyrics' },
    { id: 'edit', label: 'Edit', icon: 'split', tip: 'Clips, text, transitions, motion and effects' },
    { id: 'colour', label: 'Colour', icon: 'filter', tip: 'Colour grade the clips' },
    { id: 'audio', label: 'Audio', icon: 'audio', tip: 'Music, volumes and fades' },
    { id: 'thumb', label: 'Thumbnail', icon: 'image', tip: 'Make the thumbnail' },
    { id: 'export', label: 'Export', icon: 'export', tip: 'Save the video, Shorts, thumbnail and subtitles' },
  ];
  page = signal<Page>('edit');
  private pageState: Record<string, { tab: LeftTab; tl: number }> = (() => {
    const def: Record<string, { tab: LeftTab; tl: number }> = {
      media: { tab: 'media', tl: 170 }, lyrics: { tab: 'lyrics', tl: 250 }, edit: { tab: 'media', tl: 300 },
      colour: { tab: 'filters', tl: 160 }, audio: { tab: 'media', tl: 420 }, thumb: { tab: 'media', tl: 0 }, export: { tab: 'media', tl: 0 },
    };
    try { return { ...def, ...JSON.parse(localStorage.getItem('vedit.pages') || '{}') }; } catch { return def; }
  })();
  pagesOn = computed(() => this.settings.flag('pages'));
  /** the page on screen (always Edit when pages are off) */
  view = computed<Page>(() => (this.pagesOn() ? this.page() : 'edit'));
  /** Simple = one page (today's layout); Pages = one page per job */
  toggleSimple() {
    const on = !this.pagesOn();
    if (!on) this.goPage('edit');
    this.settings.setFlag('pages', on);
    if (!on) this.store.pageRows.set(null);
  }
  goPage(p: Page) {
    if (!this.pagesOn()) { this.settings.setFlag('pages', true); }
    const cur = this.page();
    if (cur !== 'thumb' && cur !== 'export') this.pageState[cur] = { tab: this.leftTab(), tl: this.tlHeight() };
    try { localStorage.setItem('vedit.pages', JSON.stringify(this.pageState)); } catch { /* fine */ }
    this.page.set(p);
    const st = this.pageState[p];
    if (st && p !== 'thumb' && p !== 'export') { this.leftTab.set(st.tab); this.tlHeight.set(st.tl); }
    this.store.pageRows.set(p === 'lyrics' ? 'lyrics' : p === 'audio' ? 'audio' : null);
    this.store.noGrade.set(false);
  }
  recovery = signal<{ at: number } | null>(null);
  dropping = signal(false);
  leftTabs: { id: LeftTab; label: string; icon: string; key: string }[] = [
    { id: 'media', label: 'Media', icon: 'media', key: '1' }, { id: 'lyrics', label: 'Lyrics', icon: 'lyrics', key: '2' },
    { id: 'text', label: 'Text', icon: 'text', key: '3' }, { id: 'stickers', label: 'Stickers', icon: 'sticker', key: '4' },
    { id: 'filters', label: 'Filters', icon: 'filter', key: '5' }, { id: 'transitions', label: 'Transitions', icon: 'transition', key: '6' },
    { id: 'shorts', label: 'Shorts', icon: 'shorts', key: '7' }, { id: 'effects', label: 'Effects', icon: 'sparkle', key: '8' },
    { id: 'templates', label: 'Templates', icon: 'tpl', key: '9' },
  ];
  renderingNow = computed(() => this.exporter.working());
  pct = computed(() => this.exporter.active()?.progress ?? 0);
  progress = computed(() => { const j = this.exporter.jobs().find((x) => x.status === 'running'); return j ? Math.round(j.progress) + '%' : ''; });
  tabLabel = computed(() => this.leftTabs.find((t) => t.id === this.leftTab())!.label);

  async ngOnInit() {
    const sp = (window as unknown as { veditSplash?: { step(s: string): void; version(v: string): void; done(): void; error(m: string): void } }).veditSplash;
    try {
      sp?.step('Checking FFmpeg…');
      await this.exporter.init();
      sp?.step('Looking for unsaved work…');
      const s = await Api.sessionStart();
      if (s.hasRecovery) this.recovery.set({ at: s.savedAt });
      await Api.onFileDrop((paths) => this.dropFiles(paths));
      await Api.onCloseRequested(() => this.confirmClose());
      sp?.step('Loading fonts…');
      await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 2500))]);
      await this.updater.init();
      sp?.version(this.updater.version());
      if (Api.isTauri() && !this.exporter.ff().ok) { sp?.error('FFmpeg was not found, so videos cannot be exported. Reinstall V Edit, or put ffmpeg.exe and ffprobe.exe next to V Edit.exe. You can still edit.'); return; }
    } catch (e) {
      sp?.error('Something went wrong while starting: ' + (e instanceof Error ? e.message : e) + '. You can still try to work.');
      return;
    }
    sp?.done();
  }
  updater = inject(Updater);

  private async dropFiles(paths: string[]) {
    this.dropping.set(false);
    const proj = paths.find((p) => /\.vedit$/i.test(p));
    if (proj) { await this.openPath(proj); return; }
    const items = await this.store.importPaths(paths);
    for (const m of items) this.store.addToTimeline(m.id);
  }
  /** Before replacing the project: Save / Don't save / Cancel when there is unsaved work. */
  private async leaveProject(what: string): Promise<boolean> {
    const d = this.store.doc();
    const empty = !d.clips.length && !d.lyrics.length && !d.titles.length && !d.media.length;
    if (!this.store.dirty()) {
      if (empty || what === 'close') return true;
      return what === 'new'
        ? this.store.warn.confirm('warnOpen', 'Start a new project?', `"${d.name}" is saved. It closes and an empty project opens.`, 'New project', false)
        : this.store.warn.confirm('warnOpen', 'Open another project?', `"${d.name}" is saved. It closes and the other project opens.`, 'Open', false);
    }
    const r = await this.dialogs.ask({
      title: `Save changes to "${d.name}"?`,
      text: `You have changes that are not saved. If you don't save, they are lost when you ${what === 'close' ? 'close V Edit' : what === 'new' ? 'start a new project' : 'open another project'}.`,
      safe: 'save',
      buttons: [{ id: 'cancel', label: 'Cancel', kind: 'plain' }, { id: 'discard', label: "Don't save", kind: 'danger' }, { id: 'save', label: 'Save', kind: 'primary' }],
    });
    if (r === 'cancel') return false;
    if (r === 'save') return await this.store.save();
    return true;
  }
  async openPath(p: string) {
    if (!(await this.leaveProject('open'))) return;
    try { await this.store.load(await Api.loadProject(p), p); } catch (e) { this.store.notify('Could not open the project: ' + (e instanceof Error ? e.message : e), 'error'); }
  }

  /* ------------------------------ recovery ------------------------------ */
  async recover() {
    const json = await Api.autosaveRead();
    this.recovery.set(null);
    if (!json) { this.store.notify('Nothing to recover.', 'error'); return; }
    try { await this.store.load(json, ''); this.store.dirty.set(true); this.store.notify('Recovered your last autosave. Use Save to keep it.'); }
    catch (e) { this.store.notify('The autosave could not be read: ' + (e instanceof Error ? e.message : e), 'error'); }
  }
  async discardRecovery() {
    if (!(await this.store.warn.confirm('warnRecovery', 'Throw away the recovered work?', 'The backup of your last unsaved work is deleted for good. Recover keeps it.', 'Throw it away'))) return;
    this.recovery.set(null); Api.sessionEnd(false).then(() => Api.sessionStart());
  }
  /* ---- deleting with warnings */
  private async deleteMany() {
    const all = this.store.picked(), n = new Set(all.map((x) => x.id)).size;
    if (n === 1) { void this.deleteOne(all[0]); return; }
    if (!(await this.store.warn.confirm('warnDeleteMany', `Delete ${n} items?`, 'The clips, texts, lyric lines or effects you picked are removed. Ctrl+Z brings them back.', `Delete ${n}`))) return;
    this.store.deletePicked();
  }
  private async deleteOne(s: { type: string; id: string }) {
    const name = s.type === 'clip' ? 'this clip' : s.type === 'lyric' ? 'this lyric line' : s.type === 'title' ? 'this text' : 'this effect';
    const ly = s.type === 'lyric' ? this.store.doc().lyrics.find((l) => l.id === s.id) : null;
    const words = !!ly?.words?.some((w) => w != null);
    if (words && !(await this.store.warn.confirm('warnLyrics', 'Delete this lyric line?', 'Its word times (tapped with W) go too. Ctrl+Z brings it back.', 'Delete line'))) return;
    if (!words && !(await this.store.warn.confirm('warnDeleteEvery', `Delete ${name}?`, 'Ctrl+Z brings it back.', 'Delete'))) return;
    if (s.type === 'clip') this.store.removeClip(s.id); else if (s.type === 'lyric') this.store.removeLyric(s.id);
    else if (s.type === 'title') this.store.removeTitle(s.id); else if (s.type === 'fx') this.store.removeFx(s.id);
  }
  private async ripple() {
    if (!this.store.picked().length) { this.store.rippleDelete(); return; }
    if (!(await this.store.warn.confirm('warnRipple', 'Ripple delete?', 'The picked clips are removed and everything after them on their tracks moves left to close the gap. Ctrl+Z brings it back.', 'Ripple delete'))) return;
    this.store.rippleDelete();
  }

  /* ------------------------------ file menu ------------------------------ */
  private menus = inject(Menus);
  tp = inject(Templates);
  fileMenu(e: MouseEvent) {
    this.menus.show(e, [
      { label: 'Save as…', key: 'saveAs', act: () => this.store.save(true) },
      { label: 'Older versions… (last 20 saves)', act: () => this.versionsMenu(e) },
      { label: 'Collect project (copy it with all its files into one folder)…', act: () => this.store.collect() },
      { label: 'Find missing files in a folder…', act: () => this.store.findMissing(), off: !this.store.doc().media.some((m) => m.missing) },
      { sep: true },
      { label: 'Save lyrics as subtitles (.srt)…', act: () => this.exporter.exportSrt() },
      { label: 'Save lyrics as .lrc…', act: () => this.exporter.exportLrc() },
      { label: 'Import subtitles (.srt / .lrc): Lyrics tab', act: () => this.leftTab.set('lyrics') },
    ], 'Project');
  }
  async versionsMenu(e: MouseEvent) {
    const v = await this.store.olderVersions();
    if (!v.length) return;
    const fmt = (ms: number) => new Date(ms).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    this.menus.show(e, v.map((x) => ({ label: (x.autosave ? 'Unsaved work · ' : '') + fmt(x.at), hint: x.items + ' items', act: () => this.store.openVersion(x.file, fmt(x.at)) })), 'Older versions of this project');
  }
  historyMenu(e: MouseEvent) {
    const h = this.store.history();
    this.menus.show(e, [{ label: 'Now', on: true, off: true }, ...h.map((l, i) => ({ label: l, hint: i === 0 ? 'Ctrl+Z' : '', act: () => this.store.undoTo(i) }))], 'Undo list: click to go back to before it');
  }
  rename(v: string) { this.store.update((d) => { d.name = v.trim() || 'Untitled'; }); }
  async newProject() {
    if (!(await this.leaveProject('new'))) return;
    this.store.newProject();
  }
  async open() {
    if (!(await this.leaveProject('open'))) return;
    await this.store.open();
  }
  async importMedia() {
    const p = await Api.pickMedia();
    if (p.length) { await this.store.importPaths(p); this.leftTab.set('media'); }
  }
  async confirmClose(): Promise<boolean> {
    if (this.exporter.working() && !(await this.dialogs.confirm('Quit V Edit?', 'A video is still rendering. Quitting cancels it.', 'Quit and cancel render'))) return false;
    const wasDirty = this.store.dirty();
    if (!(await this.leaveProject('close'))) return false;
    if (!wasDirty && !(await this.store.warn.confirm('warnClose', 'Close V Edit?', 'Everything is saved.', 'Close V Edit', false))) return false;
    await Api.sessionEnd(false);
    return true;
  }

  /* ------------------------------ layout ------------------------------ */
  startResize(e: PointerEvent) {
    e.preventDefault();
    const y0 = e.clientY, h0 = this.tlHeight();
    const move = (ev: PointerEvent) => this.tlHeight.set(Math.min(window.innerHeight - 330, Math.max(170, h0 + (y0 - ev.clientY))));
    const up = () => { document.removeEventListener('pointermove', move); document.removeEventListener('pointerup', up); };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
  }
  @HostListener('window:dragover', ['$event']) onDragOver(e: DragEvent) { if (e.dataTransfer?.types.includes('Files')) { e.preventDefault(); this.dropping.set(true); } }
  @HostListener('window:dragleave', ['$event']) onDragLeave(e: DragEvent) { if (!e.relatedTarget) this.dropping.set(false); }
  @HostListener('window:drop', ['$event']) onDrop(e: DragEvent) { e.preventDefault(); this.dropping.set(false); }

  /* ------------------------------ shortcuts ------------------------------ */
  @HostListener('window:keydown', ['$event'])
  onKey(e: KeyboardEvent) {
    if (this.settingsOpen()) return; // the settings dialog takes keys while it is open
    const t = e.target as HTMLElement;
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) && !['range', 'checkbox', 'color'].includes((t as HTMLInputElement).type);
    const k = keyName(e);
    const act = this.settings.actionFor(k);
    const ctrl = e.ctrlKey || e.metaKey;
    // while typing, only file shortcuts work (and the text box keeps its own copy, paste and undo)
    if (typing && !(ctrl && ['new', 'open', 'save', 'saveAs', 'import', 'export'].includes(act))) return;
    if (e.code === 'Escape') {
      if (this.store.transMenu()) this.store.transMenu.set(null);
      else if (this.store.fullView()) this.store.fullView.set(false);
      else if (this.exportOpen()) this.exportOpen.set(false);
      else if (this.store.range()) this.store.range.set(null);
      else { this.store.selection.set(null); this.store.clearMulti(); }
      return;
    }
    if (e.shiftKey && !ctrl && !e.altKey && /^Digit[1-7]$/.test(e.code) && !act && this.pagesOn()) { this.goPage(this.pages[+e.code.slice(5) - 1].id); return; }
    if (!ctrl && !e.altKey && !e.shiftKey && /^Digit[1-9]$/.test(e.code) && !act) { this.leftTab.set(this.leftTabs[+e.code.slice(5) - 1].id); return; }
    // ← → on the timeline move the picked clips in time: one frame, or one second with Shift
    if ((e.code === 'ArrowLeft' || e.code === 'ArrowRight') && !ctrl && !e.altKey && this.store.focusArea() === 'timeline' && this.store.picked().some((x) => ['clip', 'title', 'lyric', 'fx'].includes(x.type))) {
      e.preventDefault();
      const st = e.shiftKey ? 1 : 1 / 30;
      this.store.nudgePicked(e.code === 'ArrowLeft' ? -st : st);
      return;
    }
    // arrow keys move the selected text, logo or picture on the player
    if (/^Arrow(Left|Right|Up|Down)$/.test(e.code) && !ctrl && this.tf.movable() && !this.store.fullView()) {
      e.preventDefault();
      const st = e.shiftKey ? 5 : 0.5;
      this.tf.nudge(e.code === 'ArrowLeft' ? -st : e.code === 'ArrowRight' ? st : 0, e.code === 'ArrowUp' ? -st : e.code === 'ArrowDown' ? st : 0);
      return;
    }
    if (!act) return;
    const lyricsTab = this.leftTab() === 'lyrics';
    if (['tapStart', 'tapEnd', 'tapWord'].includes(act) && !lyricsTab) return;
    e.preventDefault();
    switch (act) {
      case 'play': this.engine.toggle(); break;
      case 'back1': this.engine.seek(this.store.time() - 1); break;
      case 'fwd1': this.engine.seek(this.store.time() + 1); break;
      case 'back5': this.engine.seek(this.store.time() - 5); break;
      case 'fwd5': this.engine.seek(this.store.time() + 5); break;
      case 'home': this.engine.seek(0); break;
      case 'full': this.store.fullView.update((v) => !v); break;
      case 'nextVoice': case 'prevVoice': {
        const t = this.store.voiceStartFrom(this.store.time(), act === 'nextVoice' ? 1 : -1);
        if (t == null) this.store.notify(this.store.voiceStarts().length ? 'No more singing that way.' : 'Add a song first: singing is found in music clips.');
        else this.engine.seek(t);
        break;
      }
      case 'end': this.engine.seek(this.store.duration()); break;
      case 'jklJ': this.engine.jkl('j'); break;
      case 'jklK': this.engine.jkl('k'); break;
      case 'jklL': this.engine.jkl('l'); break;
      case 'selAfter': this.store.selectFrom(this.store.time()); break;
      case 'selAll': this.store.selectFrom(0); break;
      case 'ripple': void this.ripple(); break;
      case 'zoomFit': this.store.tlCmd.set({ k: 'fit', n: Date.now() }); break;
      case 'zoomSel': this.store.tlCmd.set({ k: 'sel', n: Date.now() }); break;
      case 'marker': this.store.addMarker(); this.store.notify('Marker added. Double-click it on the ruler to write a note.'); break;
      case 'split': if (!this.store.splitAtPlayhead()) this.store.notify('Move the playhead over a clip first.'); break;
      case 'loop': { const c = this.store.selectedClip(); if (c && this.store.media(c.mediaId)?.kind !== 'image') this.store.setLoop(c.id, !c.loop); break; }
      case 'delete': {
        if (this.store.range()) { this.store.cutRange(); break; }
        const s = this.store.selection();
        if (this.store.multi().length) { void this.deleteMany(); break; }
        if (!s) break;
        if (s.type !== 'short' && s.type !== 'brand') { void this.deleteOne(s); break; }
        if (s.type === 'short') this.store.removeShort(s.id);
        else if (s.type === 'brand') this.store.notify('Turn the logo off with its Show boxes on the right.');
        break;
      }
      case 'duplicate': { const c = this.store.selectedClip(); if (c) this.store.duplicateClip(c.id); const ti = this.store.selectedTitle(); if (ti) this.store.duplicateTitle(ti.id); break; }
      case 'copy': if (!this.store.copyPicked()) this.store.notify('Select clips, text or lyric lines first (Ctrl+click picks several).'); break;
      case 'paste': if (!this.store.paste(this.store.time())) this.store.notify('Nothing copied yet.'); break;
      case 'undo': this.store.undo(); break;
      case 'redo': this.store.redo(); break;
      case 'addText': this.store.addTitle('text', 'Title'); break;
      case 'key': if (!this.store.addKeyHere()) this.store.notify('Select a picture, clip or text and put the playhead inside it.'); else this.store.notify('Keyframe added. Change size, position, turn or opacity in Motion on the right.'); break;
      case 'tapStart': this.tapStart(); break;
      case 'tapEnd': this.tapEnd(); break;
      case 'tapWord': this.tapWord(); break;
      case 'new': this.newProject(); break;
      case 'open': this.open(); break;
      case 'save': this.store.save(); break;
      case 'saveAs': this.store.save(true); break;
      case 'import': this.importMedia(); break;
      case 'export': if (this.pagesOn()) this.goPage('export'); else this.exportOpen.set(true); break;
      case 'help': this.openSettings('keys'); break;
      case 'settings': this.openSettings('look'); break;
    }
  }
  @HostListener('window:keyup', ['$event']) onKeyUp(e: KeyboardEvent) {
    if (e.code === 'Space' && !/^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement).tagName)) e.preventDefault();
  }
  private tapStart() {
    if (!this.store.playing()) { this.store.notify('Press Play first, then tap when the line starts.'); return; }
    if (!this.store.tapStart(this.store.time())) this.store.notify('Every line already has a start time.');
  }
  private tapEnd() {
    if (!this.store.playing()) return;
    this.store.tapEnd(this.store.time());
  }
  private tapWord() {
    if (!this.store.playing()) { this.store.notify('Press Play first, then press W as each word is sung.'); return; }
    const r = this.store.tapWord(this.store.time());
    if (r?.done) this.store.notify('All words of this line are timed. Use W× on the row to redo.');
  }
}
