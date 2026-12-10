import { Dialogs } from '../ui/dialog';
import { Component, HostListener, inject, input, output, signal } from '@angular/core';
import { FIXED_KEYS, SHORTCUTS, Settings, THEMES, keyLabel, keyName } from '../core/settings';
import { Icon } from '../ui/icons';
import { Updater } from '../core/updater';

/** Settings: colour theme, interface size, hover help, and the keyboard shortcuts (change any of them). */
@Component({
  selector: 've-settings',
  imports: [Icon],
  template: `
  <div class="modal" (pointerdown)="$event.target === $event.currentTarget && closed.emit()">
    <div class="dlg" role="dialog" aria-modal="true" aria-label="Settings">
      <div class="dh"><ve-icon name="adjust" [size]="16" /><b>Settings</b><span class="sp"></span>
        <button class="ib" (click)="closed.emit()" aria-label="Close" title="Close (Esc)"><ve-icon name="close" /></button></div>
      <nav class="tabs">
        <button type="button" [class.on]="tab() === 'look'" (click)="tab.set('look')">Look</button>
        <button type="button" [class.on]="tab() === 'keys'" (click)="tab.set('keys')">Shortcuts</button>
      </nav>
      <div class="db">
        @if (tab() === 'look') {
          <div class="sec">Colour theme</div>
          <div class="themes">
            @for (t of themes; track t.id) {
              <button type="button" class="th" [class.on]="s.theme() === t.id" (click)="s.setTheme(t.id)" [title]="t.name + ' theme'">
                <span class="sw" [style.background]="t.bg"><i [style.background]="t.ac"></i><b [style.color]="t.ink">Aa</b></span>
                <span class="nm">{{ t.name }}</span>
              </button>
            }
          </div>
          <div class="sec">Interface size</div>
          <div class="seg">
            <button type="button" [class.on]="!s.large()" (click)="s.setLarge(false)">Normal</button>
            <button type="button" [class.on]="s.large()" (click)="s.setLarge(true)" title="Bigger buttons and text, easier to read">Large</button>
          </div>
          <div class="sec">Help</div>
          <label class="inl"><input type="checkbox" [checked]="s.hoverHelp()" (change)="s.setHoverHelp($any($event.target).checked)" /> Show an explanation when the mouse rests on a button or setting</label>
          <label class="inl"><input type="checkbox" [checked]="s.autoFill()" (change)="s.setAutoFill($any($event.target).checked)" /> New pictures fill the gap to the next clip, or to the end of the song</label>
          <div class="sec">Updates</div>
          <label class="inl" title="V Edit asks before updating. Nothing is installed without your click."><input type="checkbox" [checked]="s.flag('autoUpdate')" (change)="s.setFlag('autoUpdate', $any($event.target).checked)" /> Check for a new version when V Edit starts</label>
          <div class="row" style="margin-top:8px;gap:8px;align-items:center">
            <button type="button" class="sm" (click)="up.check(true)" [disabled]="!!up.busy()">Check now</button>
            <span class="mute small">@if (up.busy()) { {{ up.busy() }}… } @else if (up.version()) { You have V Edit {{ up.version() }} }</span>
          </div>
        } @else {
          <p class="mute small" style="margin-top:0">Click a shortcut, then press the new key. <b>Esc</b> cancels.</p>
          @for (g of groups; track g) {
            <div class="sec">{{ g }}</div>
            @for (k of byGroup(g); track k.id) {
              <div class="kr">
                <span class="kl">{{ k.label }}</span>
                <button type="button" class="kb" [class.wait]="waiting() === k.id" (click)="waiting.set(k.id)" [title]="'Change the key for: ' + k.label">
                  @if (waiting() === k.id) { Press a key… } @else if (s.keyOf(k.id)) { <kbd>{{ label(s.keyOf(k.id)) }}</kbd> } @else { <span class="mute">none</span> }
                </button>
              </div>
            }
          }
          <div class="sec">Fixed</div>
          @for (k of fixed; track k.label) { <div class="kr"><span class="kl">{{ k.label }}</span><span class="mute small">{{ k.keys }}</span></div> }
          @if (note()) { <p class="note">{{ note() }}</p> }
          <div class="row" style="margin-top:12px"><button type="button" class="sm" (click)="resetKeys()">Reset all shortcuts</button></div>
        }
      </div>
    </div>
  </div>`,
  styles: [`
    .modal{position:fixed;inset:0;background:rgba(0,0,0,.55);display:grid;place-items:center;z-index:46}
    .dlg{width:min(560px,92vw);max-height:88vh;display:flex;flex-direction:column;background:var(--bg1);border:1px solid var(--line2);border-radius:12px;box-shadow:0 24px 60px rgba(0,0,0,.6)}
    .dh{display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid var(--line)}
    .ib{display:inline-grid;place-items:center;width:30px;height:30px;padding:0;background:transparent;border-color:transparent}
    .tabs{display:flex;gap:2px;padding:0 10px;border-bottom:1px solid var(--line)}
    .tabs button{border:0;border-radius:0;background:transparent;padding:9px 10px;color:var(--mute);border-bottom:2px solid transparent}
    .tabs button.on{color:var(--ink);border-bottom-color:var(--ac)}
    .db{overflow:auto;padding:14px}
    .themes{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
    .th{display:flex;flex-direction:column;align-items:stretch;gap:6px;padding:6px;background:var(--bg2)}
    .th.on{border-color:var(--ac);box-shadow:0 0 0 1px var(--ac)}
    .sw{position:relative;height:54px;border-radius:6px;display:flex;align-items:center;justify-content:center;border:1px solid rgba(128,128,128,.3)}
    .sw i{position:absolute;left:8px;bottom:8px;width:26px;height:8px;border-radius:4px}
    .sw b{font-size:18px}
    .nm{font-size:12px}
    .seg{display:inline-flex;border:1px solid var(--line);border-radius:8px;overflow:hidden}
    .seg button{border:0;border-radius:0;background:var(--bg2);padding:6px 16px}
    .seg button.on{background:var(--acbg);color:var(--ac2)}
    .inl{display:flex;gap:8px;align-items:center}
    .kr{display:flex;align-items:center;gap:8px;padding:3px 0}
    .kl{flex:1}
    .kb{min-width:120px;justify-content:center;background:var(--bg2)}
    .kb.wait{border-color:var(--ac);color:var(--ac2)}
    .note{background:var(--bg2);border-radius:8px;padding:8px;font-size:12px;color:var(--ink2)}
  `],
})
export class SettingsDialog {
  private dialogs = inject(Dialogs);
  up = inject(Updater);
  async resetKeys() {
    if (!(await this.dialogs.confirm('Reset all shortcuts?', 'Every shortcut you changed goes back to its default key.', 'Reset all'))) return;
    this.s.resetKeys(); this.note.set('All shortcuts are back to their defaults.');
  }
  s = inject(Settings);
  start = input<'look' | 'keys'>('look');
  closed = output<void>();
  tab = signal<'look' | 'keys'>('look');
  waiting = signal('');
  note = signal('');
  themes = THEMES;
  fixed = FIXED_KEYS;
  groups = [...new Set(SHORTCUTS.map((s) => s.group))];
  label = keyLabel;
  ngOnInit() { this.tab.set(this.start()); }
  byGroup(g: string) { return SHORTCUTS.filter((s) => s.group === g); }

  /** While waiting for a new key, the next key press is taken here (before the app's shortcuts). */
  @HostListener('window:keydown', ['$event']) key(e: KeyboardEvent) {
    const id = this.waiting();
    if (!id) { if (e.key === 'Escape') { e.stopImmediatePropagation(); this.closed.emit(); } return; }
    e.preventDefault(); e.stopImmediatePropagation();
    if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;
    if (e.key === 'Escape') { this.waiting.set(''); return; }
    const k = keyName(e);
    const lost = this.s.setKey(id, k);
    this.note.set(lost ? `${keyLabel(k)} was used by "${lost}"; that action now has no key.` : '');
    this.waiting.set('');
  }
}
