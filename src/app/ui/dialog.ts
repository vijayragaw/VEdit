/**
 * In-app warning window for actions that are hard to undo (new / open / close with unsaved work,
 * deleting a track, replacing many things at once). Esc cancels; Enter picks the safe choice.
 */
import { Component, ElementRef, HostListener, Injectable, effect, inject, signal, viewChild } from '@angular/core';

export interface AskButton { id: string; label: string; kind?: 'primary' | 'danger' | 'plain' }
export interface AskOptions {
  title: string;
  text: string;
  buttons: AskButton[];
  /** the choice Enter picks (the one that loses nothing) */
  safe: string;
  /** shows a text box with this starting text (read it from Dialogs.typed) */
  input?: string;
  /** shows "Don't ask again" (read it from Dialogs.notAgain) */
  dontAsk?: boolean;
}

@Injectable({ providedIn: 'root' })
export class Dialogs {
  readonly open = signal<(AskOptions & { done: (id: string) => void }) | null>(null);
  /** Shows the window; resolves to the id of the button pressed, or 'cancel'. */
  ask(o: AskOptions): Promise<string> {
    this.notAgain = false;
    const prev = this.open();
    if (prev) prev.done('cancel');
    return new Promise((res) => this.open.set({ ...o, done: (id) => { this.open.set(null); res(id); } }));
  }
  /** text typed in the box of the last ask with input */
  typed = '';
  /** "Don't ask again" was ticked in the last ask */
  notAgain = false;
  /** Asks for a name; null when cancelled. */
  async prompt(title: string, text: string, value: string, action = 'OK'): Promise<string | null> {
    this.typed = value;
    const r = await this.ask({ title, text, input: value, safe: 'ok', buttons: [{ id: 'cancel', label: 'Cancel', kind: 'plain' }, { id: 'ok', label: action, kind: 'primary' }] });
    const v = this.typed.trim();
    return r === 'ok' && v ? v : null;
  }
  /** A yes / cancel question; true when the action button is pressed. */
  async confirm(title: string, text: string, action: string, danger = true): Promise<boolean> {
    const r = await this.ask({ title, text, safe: 'cancel', buttons: [{ id: 'cancel', label: 'Cancel', kind: 'plain' }, { id: 'ok', label: action, kind: danger ? 'danger' : 'primary' }] });
    return r === 'ok';
  }
}

@Component({
  selector: 've-dialog-host',
  template: `
  @if (d.open(); as o) {
    <div class="mask" (pointerdown)="o.done('cancel')"></div>
    <div class="box" role="alertdialog" aria-modal="true" [attr.aria-label]="o.title" #box tabindex="-1">
      <h3>{{ o.title }}</h3>
      @if (o.text) { <p>{{ o.text }}</p> }
      @if (o.input !== undefined) { <input class="inp" #inp [value]="o.input" (input)="d.typed = $any($event.target).value" aria-label="Name" /> }
      @if (o.dontAsk) { <label class="na"><input type="checkbox" (change)="d.notAgain = $any($event.target).checked" /> Don't ask again <span>(turn it back on in Settings › Warnings)</span></label> }
      <div class="btns">
        @for (b of o.buttons; track b.id) {
          <button type="button" [class]="b.kind ?? 'plain'" [class.safe]="b.id === o.safe" (click)="o.done(b.id)">{{ b.label }}</button>
        }
      </div>
      <p class="keys">Enter = {{ safeLabel() }} · Esc = Cancel</p>
    </div>
  }`,
  styles: [`
    .mask{position:fixed;inset:0;z-index:900;background:rgba(0,0,0,.55)}
    .box{position:fixed;z-index:901;left:50%;top:38%;transform:translate(-50%,-50%);width:min(460px,calc(100vw - 32px));background:var(--bg1);border:1px solid var(--line2);border-radius:14px;padding:18px 20px 14px;box-shadow:0 18px 60px rgba(0,0,0,.6);outline:none}
    h3{margin:0 0 8px;font-size:16px}
    p{margin:0 0 16px;color:var(--ink2);font-size:13px;line-height:1.5;white-space:pre-line}
    .inp{width:100%;margin:0 0 14px;padding:7px 9px;font-size:13px}
    .btns{display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap}
    button{padding:7px 14px;border-radius:8px;font-weight:600}
    .primary{background:var(--ac);color:var(--on-ac);border-color:var(--ac)}
    .danger{background:#c0392b;color:#fff;border-color:#c0392b}
    .safe{box-shadow:0 0 0 2px var(--acbg)}
    .na{display:flex;gap:6px;align-items:center;font-size:12px;color:var(--ink2);margin:-6px 0 12px}.na span{color:var(--mute);font-size:11px}
    .keys{margin:10px 0 0;font-size:11px;color:var(--mute);text-align:right}
  `],
})
export class DialogHost {
  d = inject(Dialogs);
  private box = viewChild<ElementRef<HTMLElement>>('box');
  private inp = viewChild<ElementRef<HTMLInputElement>>('inp');
  private focus = effect(() => { if (this.d.open()) setTimeout(() => { const i = this.inp()?.nativeElement; if (i) { i.focus(); i.select(); } else this.box()?.nativeElement.focus(); }, 0); });
  safeLabel() { const o = this.d.open(); return o?.buttons.find((b) => b.id === o.safe)?.label ?? 'Cancel'; }
  @HostListener('document:keydown', ['$event'])
  key(e: KeyboardEvent) {
    const o = this.d.open();
    if (!o) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); o.done('cancel'); }
    else if (e.key === 'Enter') { e.preventDefault(); e.stopImmediatePropagation(); o.done(o.safe); }
    else e.stopImmediatePropagation(); // no editor shortcuts while it is open
  }
}
