import { Component, HostListener, OnInit, computed, inject, signal } from '@angular/core';
import { Store } from './core/store';
import { Engine } from './core/engine';
import { Exporter } from './core/exporter';
import { Api } from './core/tauri';
import { Library } from './panels/library';
import { LyricsPanel } from './panels/lyrics-panel';
import { ShortsPanel } from './panels/shorts-panel';
import { Preview } from './panels/preview';
import { Timeline } from './panels/timeline';
import { AudioInspector, ClipInspector } from './panels/inspector';
import { TextInspector } from './panels/text-inspector';
import { ExportPanel } from './panels/export-panel';

type LeftTab = 'media' | 'lyrics' | 'shorts';
type RightTab = 'clip' | 'audio' | 'text' | 'export';

@Component({
  selector: 'app-root',
  imports: [Library, LyricsPanel, ShortsPanel, Preview, Timeline, ClipInspector, AudioInspector, TextInspector, ExportPanel],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App implements OnInit {
  store = inject(Store);
  engine = inject(Engine);
  exporter = inject(Exporter);
  leftTab = signal<LeftTab>('media');
  rightTab = signal<RightTab>('clip');
  tlHeight = signal(300);
  recovery = signal<{ at: number } | null>(null);
  dropping = signal(false);
  leftTabs: { id: LeftTab; label: string }[] = [{ id: 'media', label: 'Media' }, { id: 'lyrics', label: 'Lyrics' }, { id: 'shorts', label: 'Shorts' }];
  rightTabs: { id: RightTab; label: string }[] = [{ id: 'clip', label: 'Clip' }, { id: 'audio', label: 'Audio' }, { id: 'text', label: 'Text' }, { id: 'export', label: 'Export' }];
  renderingNow = computed(() => this.exporter.working());

  async ngOnInit() {
    await this.exporter.init();
    const s = await Api.sessionStart();
    if (s.hasRecovery) this.recovery.set({ at: s.savedAt });
    await Api.onFileDrop((paths) => this.dropFiles(paths));
    await Api.onCloseRequested(() => this.confirmClose());
  }

  private async dropFiles(paths: string[]) {
    this.dropping.set(false);
    const proj = paths.find((p) => /\.vedit$/i.test(p));
    if (proj) { await this.openPath(proj); return; }
    const items = await this.store.importPaths(paths);
    for (const m of items) this.store.addToTimeline(m.id);
  }
  async openPath(p: string) {
    if (this.store.dirty() && !(await Api.ask('Discard unsaved changes and open another project?', 'Discard', 'Cancel'))) return;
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
  discardRecovery() { this.recovery.set(null); Api.sessionEnd(false).then(() => Api.sessionStart()); }

  /* ------------------------------ file menu ------------------------------ */
  rename(v: string) { this.store.update((d) => { d.name = v.trim() || 'Untitled'; }); }
  async newProject() {
    if (this.store.dirty() && !(await Api.ask('Discard unsaved changes and start a new project?', 'Discard', 'Cancel'))) return;
    this.store.newProject();
  }
  async open() {
    if (this.store.dirty() && !(await Api.ask('Discard unsaved changes and open another project?', 'Discard', 'Cancel'))) return;
    await this.store.open();
  }
  async importMedia() {
    const p = await Api.pickMedia();
    if (p.length) { await this.store.importPaths(p); this.leftTab.set('media'); }
  }
  async confirmClose(): Promise<boolean> {
    if (this.exporter.working() && !(await Api.ask('A video is still rendering. Quit and cancel it?', 'Quit', 'Keep working'))) return false;
    if (this.store.dirty()) {
      const save = await Api.ask('Save changes to "' + this.store.doc().name + '" before closing?', 'Save', "Don't save");
      if (save && !(await this.store.save())) return false;
    }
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
    const t = e.target as HTMLElement;
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) && !['range', 'checkbox', 'color'].includes((t as HTMLInputElement).type);
    const ctrl = e.ctrlKey || e.metaKey;
    if (ctrl) {
      const k = e.key.toLowerCase();
      if (k === 's') { e.preventDefault(); this.store.save(e.shiftKey); }
      else if (k === 'o') { e.preventDefault(); this.open(); }
      else if (k === 'n') { e.preventDefault(); this.newProject(); }
      else if (k === 'i') { e.preventDefault(); this.importMedia(); }
      else if (!typing && k === 'z') { e.preventDefault(); e.shiftKey ? this.store.redo() : this.store.undo(); }
      else if (!typing && k === 'y') { e.preventDefault(); this.store.redo(); }
      else if (!typing && k === 'd') { e.preventDefault(); const c = this.store.selectedClip(); if (c) this.store.duplicateClip(c.id); }
      return;
    }
    if (typing) return;
    switch (e.code) {
      case 'Space': e.preventDefault(); this.engine.toggle(); break;
      case 'Enter': if (this.leftTab() === 'lyrics') { e.preventDefault(); this.tapStart(); } break;
      case 'KeyE': if (this.leftTab() === 'lyrics') { e.preventDefault(); this.tapEnd(); } break;
      case 'KeyS': e.preventDefault(); if (!this.store.splitAtPlayhead()) this.store.notify('Move the playhead over a clip first.'); break;
      case 'KeyL': { const c = this.store.selectedClip(); if (c && this.store.media(c.mediaId)?.kind !== 'image') this.store.setLoop(c.id, !c.loop); break; }
      case 'Delete': case 'Backspace': {
        const s = this.store.selection();
        if (!s) break;
        e.preventDefault();
        if (s.type === 'clip') this.store.removeClip(s.id); else if (s.type === 'lyric') this.store.removeLyric(s.id); else this.store.removeShort(s.id);
        break;
      }
      case 'ArrowLeft': e.preventDefault(); this.engine.seek(this.store.time() - (e.shiftKey ? 5 : 1)); break;
      case 'ArrowRight': e.preventDefault(); this.engine.seek(this.store.time() + (e.shiftKey ? 5 : 1)); break;
      case 'Home': e.preventDefault(); this.engine.seek(0); break;
      case 'End': e.preventDefault(); this.engine.seek(this.store.duration()); break;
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
}
