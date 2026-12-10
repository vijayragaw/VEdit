/**
 * Self-update from the GitHub Release (signed with Vijay's key, checked by Tauri before installing).
 * Checks once when V Edit starts (switch in Settings › Look › Updates) or when asked. Never forced.
 */
import { Injectable, inject, signal } from '@angular/core';
import { isTauri, Api } from './tauri';
import { Settings } from './settings';
import { Store } from './store';
import { Exporter } from './exporter';
import { Dialogs } from '../ui/dialog';

const SKIP = 'vedit.skipVersion';

@Injectable({ providedIn: 'root' })
export class Updater {
  private settings = inject(Settings);
  private store = inject(Store);
  private exporter = inject(Exporter);
  private dialogs = inject(Dialogs);
  /** installed version ('' in the browser) */
  readonly version = signal('');
  /** 'checking' | 'downloading 42%' | '' */
  readonly busy = signal('');

  async init() {
    if (!isTauri()) return;
    try { const { getVersion } = await import('@tauri-apps/api/app'); this.version.set((await getVersion()) || ''); } catch { /* ignore */ }
    if (this.settings.flag('autoUpdate')) setTimeout(() => this.check(false), 4000);
  }

  /** manual = from the Settings button: also says "you have the latest" and ignores "Skip this version". */
  async check(manual: boolean) {
    if (!isTauri()) { if (manual) this.store.notify('Updates work in the installed V Edit app.'); return; }
    if (this.busy()) return;
    this.busy.set('checking');
    let up: Awaited<ReturnType<typeof import('@tauri-apps/plugin-updater').check>> = null;
    try {
      const { check } = await import('@tauri-apps/plugin-updater');
      up = await check();
    } catch (e) {
      this.busy.set('');
      if (manual) this.store.notify('Could not check for updates. Is the internet on? (' + (e instanceof Error ? e.message : e) + ')', 'error');
      return;
    }
    this.busy.set('');
    if (!up) { if (manual) this.store.notify(this.version() ? `You have the latest V Edit (${this.version()}).` : 'You have the latest V Edit.'); return; }
    if (!manual && Api.getLS(SKIP) === up.version) return;
    const notes = (up.body || '').split('\n').slice(0, 6).join('\n');
    const r = await this.dialogs.ask({
      title: `V Edit ${up.version} is available`,
      text: `You have ${up.currentVersion}. ${notes ? "What's new: " + notes.replace(/[.\s]*$/, '.') + ' ' : ''}Updating closes V Edit, installs the new version and opens it again. Your projects are not changed.`,
      safe: 'later',
      buttons: [{ id: 'skip', label: 'Skip this version', kind: 'plain' }, { id: 'later', label: 'Later', kind: 'plain' }, { id: 'now', label: 'Update now', kind: 'primary' }],
    });
    if (r === 'skip') { Api.setLS(SKIP, up.version); this.store.notify('Skipped. Settings › Updates › Check now still finds it.'); return; }
    if (r !== 'now') return;
    if (this.exporter.working()) { this.store.notify('A video is still rendering. Update after it finishes (Settings › Check now).', 'error'); return; }
    if (this.store.dirty()) {
      const s = await this.dialogs.ask({
        title: 'Save your project first?', text: 'V Edit closes to update. Unsaved changes would be lost.', safe: 'save',
        buttons: [{ id: 'cancel', label: 'Cancel', kind: 'plain' }, { id: 'discard', label: "Don't save", kind: 'danger' }, { id: 'save', label: 'Save', kind: 'primary' }],
      });
      if (s === 'cancel') return;
      if (s === 'save' && !(await this.store.save())) return;
    }
    try {
      let total = 0, got = 0;
      this.busy.set('downloading 0%');
      await up.downloadAndInstall((ev) => {
        if (ev.event === 'Started') total = ev.data.contentLength ?? 0;
        else if (ev.event === 'Progress') { got += ev.data.chunkLength; if (total) this.busy.set(`downloading ${Math.round((got / total) * 100)}%`); }
        else if (ev.event === 'Finished') this.busy.set('installing');
      });
      await Api.sessionEnd(false);
      const { relaunch } = await import('@tauri-apps/plugin-process');
      await relaunch();
    } catch (e) {
      this.busy.set('');
      this.store.notify('The update did not install: ' + (e instanceof Error ? e.message : e) + '. You can download it from github.com/vijayragaw/VEdit/releases.', 'error');
    }
  }
}
