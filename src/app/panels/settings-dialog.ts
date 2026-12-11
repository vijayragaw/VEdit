import { Dialogs } from '../ui/dialog';
import { Component, HostListener, inject, input, output, signal } from '@angular/core';
import { FIXED_KEYS, FLAG_DEFAULTS, SHORTCUTS, Settings, THEMES, WARNINGS, keyLabel, keyName } from '../core/settings';
import { EXPORT_PRESETS, Exporter } from '../core/exporter';
import { Icon } from '../ui/icons';
import { Updater } from '../core/updater';

export type Section = 'look' | 'edit' | 'warn' | 'keys' | 'export' | 'updates' | 'about';

/** Settings: colour theme, interface size, hover help, and the keyboard shortcuts (change any of them). */
@Component({
  selector: 've-settings',
  imports: [Icon],
  template: `
  <div class="modal" (pointerdown)="$event.target === $event.currentTarget && closed.emit()">
    <div class="dlg" role="dialog" aria-modal="true" aria-label="Settings">
      <div class="dh"><ve-icon name="gear" [size]="16" /><b>Settings</b><span class="mute small">Ctrl+,</span><span class="sp"></span>
        <button class="ib" (click)="closed.emit()" aria-label="Close" title="Close (Esc)"><ve-icon name="close" /></button></div>
      <div class="body">
        <nav class="side" aria-label="Settings sections">
          @for (t of tabs; track t.id) { <button type="button" [class.on]="tab() === t.id" (click)="tab.set(t.id)">{{ t.l }}</button> }
        </nav>
        <div class="db">
        @switch (tab()) {
        @case ('look') {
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
          <div class="sec">Help and start</div>
          <label class="inl"><input type="checkbox" [checked]="s.hoverHelp()" (change)="s.setHoverHelp($any($event.target).checked)" /> Show an explanation when the mouse rests on a button or setting</label>
          <label class="inl"><input type="checkbox" [checked]="s.flag('splash')" (change)="s.setFlag('splash', $any($event.target).checked)" /> Show the loading card while V Edit opens</label>
          <label class="inl"><input type="checkbox" [checked]="s.flag('pages')" (change)="s.setFlag('pages', $any($event.target).checked)" /> Pages like DaVinci Resolve (off = Simple, one page)</label>
        }
        @case ('edit') {
          <div class="sec">Timeline</div>
          <label class="inl"><input type="checkbox" [checked]="s.autoFill()" (change)="s.setAutoFill($any($event.target).checked)" /> New pictures fill the gap to the next clip, or to the end of the song</label>
          <label class="inl"><input type="checkbox" [checked]="s.flag('clipsStop')" (change)="s.setFlag('clipsStop', $any($event.target).checked)" /> Clips stop at their neighbours instead of sliding over them</label>
          <label class="inl"><input type="checkbox" [checked]="s.voiceShow()" (change)="s.setVoiceShow($any($event.target).checked)" /> Show where singing is (yellow shading) and snap to it</label>
          <label class="inl"><input type="checkbox" [checked]="s.beatShow()" (change)="s.setBeatShow($any($event.target).checked)" /> Show beats on the ruler and snap to them</label>
          <div class="sec">Player guides</div>
          <label class="inl"><input type="checkbox" [checked]="s.flag('guideCenter')" (change)="s.setFlag('guideCenter', $any($event.target).checked)" /> Centre lines and snapping</label>
          <label class="inl"><input type="checkbox" [checked]="s.flag('guideSmart')" (change)="s.setFlag('guideSmart', $any($event.target).checked)" /> Lines to other items' edges and centres</label>
          <label class="inl"><input type="checkbox" [checked]="s.flag('guideReadout')" (change)="s.setFlag('guideReadout', $any($event.target).checked)" /> X / Y % while dragging</label>
          <label class="inl"><input type="checkbox" [checked]="s.flag('guideGrid')" (change)="s.setFlag('guideGrid', $any($event.target).checked)" /> Thirds grid</label>
          <label class="inl"><input type="checkbox" [checked]="s.flag('guideSafe')" (change)="s.setFlag('guideSafe', $any($event.target).checked)" /> Shorts / Reels safe area</label>
          <div class="sec">Media</div>
          <label class="inl"><input type="checkbox" [checked]="s.flag('proxy')" (change)="s.setFlag('proxy', $any($event.target).checked)" /> Smooth preview copies for big (4K) videos</label>
        }
        @case ('warn') {
          <p class="mute small" style="margin-top:0">V Edit asks before these. Untick one to stop the question.</p>
          @for (w of warnings; track w.k) {
            <label class="inl wl"><input type="checkbox" [checked]="s.flag(w.k) && !s.dontAsk().includes(w.k)" (change)="setWarn(w.k, $any($event.target).checked)" />
              <span><b>{{ w.l }}</b>@if (w.d) { <span class="mute small"> · {{ w.d }}</span> }</span></label>
          }
          <label class="inl wl"><input type="checkbox" [checked]="s.flag('nameAsk')" (change)="s.setFlag('nameAsk', $any($event.target).checked)" />
            <span><b>Ask for a name before export and close</b><span class="mute small"> · when the project is still called Untitled</span></span></label>
          <div class="row" style="margin-top:10px"><button type="button" class="sm" (click)="s.resetDontAsk()" [disabled]="!s.dontAsk().length">Ask again for everything I said "Don't ask again" to ({{ s.dontAsk().length }})</button></div>
        }
        @case ('keys') {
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
        @case ('export') {
          <div class="sec">Where videos are saved</div>
          <div class="row"><input readonly [value]="ex.settings().outDir" aria-label="Output folder" style="flex:1" /><button type="button" class="sm" (click)="ex.chooseFolder()">Browse…</button></div>
          <div class="sec">Made for</div>
          <select (change)="ex.usePreset($any($event.target).value)" aria-label="Ready-made export settings">
            <option value="" [selected]="!ex.presetNow()">My own settings</option>
            @for (p of presets; track p.id) { <option [value]="p.id" [selected]="ex.presetNow() === p.id">{{ p.l }}</option> }</select>
          <div class="sec">Encoder</div>
          <div class="seg">
            <button type="button" [class.on]="ex.settings().encoder === 'cpu'" (click)="ex.set({encoder: 'cpu'})">CPU (works everywhere)</button>
            <button type="button" [class.on]="ex.settings().encoder === 'gpu'" [disabled]="!ex.ff().hw.length" (click)="ex.set({encoder: 'gpu'})">GPU {{ ex.ff().hw.length ? '' : '(not found)' }}</button></div>
          <p class="mute small">All other export choices are on the Export page.</p>
        }
        @case ('updates') {
          <label class="inl" title="V Edit asks before updating. Nothing is installed without your click."><input type="checkbox" [checked]="s.flag('autoUpdate')" (change)="s.setFlag('autoUpdate', $any($event.target).checked)" /> Check for a new version when V Edit starts</label>
          <div class="row" style="margin-top:8px;gap:8px;align-items:center">
            <button type="button" class="sm" (click)="up.check(true)" [disabled]="!!up.busy()">Check now</button>
            <span class="mute small">@if (up.busy()) { {{ up.busy() }}… } @else if (up.version()) { You have V Edit {{ up.version() }} }</span>
          </div>
          <p class="mute small">Updates come from github.com/vijayragaw/VEdit/releases and are signed, so only real V Edit updates install.</p>
        }
        @case ('about') {
          <div class="sec">About you</div>
          <div class="row"><input [value]="s.author()" (change)="s.setAuthor($any($event.target).value)" placeholder="Your name, e.g. Vijay Ravi" aria-label="Your name" style="flex:1" /></div>
          <label class="inl"><input type="checkbox" [checked]="s.flag('authorMeta')" (change)="s.setFlag('authorMeta', $any($event.target).checked)" /> Write my name into exported videos (title, author, year)</label>
          <p class="mute small">A project can have its own author in its Project tab (for a collab).</p>
          <div class="sec">V Edit</div>
          <p class="about"><b>V Edit {{ up.version() || '' }}</b><br />Video editor for lyric videos, made by Vijay Ravi.<br />
            FFmpeg: {{ ex.ff().version || 'not found' }}<br />
            Your projects stay where you save them. V Edit keeps the last 20 saves of each project and its unsaved backup in its own folder (⋯ › Older versions).<br />
            Updates and installers: github.com/vijayragaw/VEdit/releases</p>
        }
        }
        </div>
      </div>
    </div>
  </div>`,
  styles: [`
    .modal{position:fixed;inset:0;background:rgba(0,0,0,.55);display:grid;place-items:center;z-index:46}
    .dlg{width:min(820px,94vw);height:min(640px,90vh);max-height:90vh;display:flex;flex-direction:column;background:var(--bg1);border:1px solid var(--line2);border-radius:12px;box-shadow:0 24px 60px rgba(0,0,0,.6)}
    .dh{display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid var(--line)}
    .ib{display:inline-grid;place-items:center;width:30px;height:30px;padding:0;background:transparent;border-color:transparent}
    .tabs{display:flex;gap:2px;padding:0 10px;border-bottom:1px solid var(--line)}
    .tabs button{border:0;border-radius:0;background:transparent;padding:9px 10px;color:var(--mute);border-bottom:2px solid transparent}
    .tabs button.on{color:var(--ink);border-bottom-color:var(--ac)}
    .body{flex:1;min-height:0;display:flex}
    .side{width:170px;flex:none;border-right:1px solid var(--line);padding:8px;display:flex;flex-direction:column;gap:2px}
    .side button{text-align:left;justify-content:flex-start;border:0;background:transparent;padding:8px 10px;border-radius:7px;color:var(--ink2)}
    .side button.on{background:var(--acbg);color:var(--ac2)}
    .db{flex:1;overflow:auto;padding:14px 18px}
    .inl{margin:6px 0}.wl{align-items:flex-start}.wl input{margin-top:3px}
    .about{line-height:1.7;font-size:13px;color:var(--ink2)}
    .sec{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--mute);margin:16px 0 6px}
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
  start = input<Section>('look');
  closed = output<void>();
  tab = signal<Section>('look');
  tabs: { id: Section; l: string }[] = [
    { id: 'look', l: 'Look' }, { id: 'edit', l: 'Editing' }, { id: 'warn', l: 'Warnings' }, { id: 'keys', l: 'Shortcuts' },
    { id: 'export', l: 'Export' }, { id: 'updates', l: 'Updates' }, { id: 'about', l: 'About' },
  ];
  warnings = WARNINGS;
  ex = inject(Exporter);
  presets = EXPORT_PRESETS;
  setWarn(k: keyof typeof FLAG_DEFAULTS, on: boolean) {
    this.s.setFlag(k, on);
    if (on && this.s.dontAsk().includes(k)) this.s.dontAsk.set(this.s.dontAsk().filter((x) => x !== k));
    this.s.setFlag(k, on);
  }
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
