/**
 * Warnings before actions that are hard to undo or easy to do by mistake. Each one has a switch in
 * Settings › Warnings and a "Don't ask again" box in its window.
 */
import { Injectable, inject } from '@angular/core';
import { Dialogs } from '../ui/dialog';
import { FLAG_DEFAULTS, Settings } from './settings';

export type WarnKey = keyof typeof FLAG_DEFAULTS;

@Injectable({ providedIn: 'root' })
export class Warnings {
  private settings = inject(Settings);
  private dialogs = inject(Dialogs);

  /** this warning will be shown */
  on(k: WarnKey): boolean { return this.settings.flag(k) && !this.settings.dontAsk().includes(k); }

  /** true = go ahead (also when the warning is off) */
  async confirm(k: WarnKey, title: string, text: string, action: string, danger = true): Promise<boolean> {
    if (!this.on(k)) return true;
    const r = await this.dialogs.ask({ title, text, safe: 'cancel', dontAsk: true,
      buttons: [{ id: 'cancel', label: 'Cancel', kind: 'plain' }, { id: 'ok', label: action, kind: danger ? 'danger' : 'primary' }] });
    if (r === 'ok' && this.dialogs.notAgain) this.settings.setDontAsk(k);
    return r === 'ok';
  }
}
