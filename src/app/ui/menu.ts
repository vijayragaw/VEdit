import { Component, HostListener, Injectable, computed, inject, signal } from '@angular/core';
import { Settings, keyLabel } from '../core/settings';

/** One line of a right-click menu. `key` is a shortcut id (its current key is shown). */
export interface MenuItem { label?: string; act?: () => void; key?: string; hint?: string; danger?: boolean; off?: boolean; sep?: boolean; on?: boolean }

@Injectable({ providedIn: 'root' })
export class Menus {
  readonly open = signal<{ x: number; y: number; title?: string; items: MenuItem[] } | null>(null);
  show(e: MouseEvent, items: MenuItem[], title?: string) {
    e.preventDefault(); e.stopPropagation();
    const list = items.filter((x, i, a) => !(x.sep && (i === 0 || a[i - 1].sep || i === a.length - 1)));
    this.open.set({ x: e.clientX, y: e.clientY, title, items: list });
  }
  close() { this.open.set(null); }
}

@Component({
  selector: 've-menu-host',
  template: `
  @if (m.open(); as o) {
    <div class="mask" (pointerdown)="m.close()" (contextmenu)="$event.preventDefault(); m.close()"></div>
    <div class="menu" role="menu" [style.left.px]="pos().x" [style.top.px]="pos().y">
      @if (o.title) { <div class="ttl">{{ o.title }}</div> }
      @for (it of o.items; track $index) {
        @if (it.sep) { <hr /> } @else {
          <button type="button" role="menuitem" [class.danger]="it.danger" [disabled]="it.off" (click)="run(it)">
            <span class="ck">{{ it.on ? '✓' : '' }}</span><span class="lb">{{ it.label }}</span><span class="k">{{ it.hint ?? (it.key ? keyOf(it.key) : '') }}</span>
          </button>
        }
      }
    </div>
  }`,
  styles: [`
    .mask{position:fixed;inset:0;z-index:950}
    .menu{position:fixed;z-index:951;min-width:220px;max-width:320px;background:var(--bg1);border:1px solid var(--line2);border-radius:9px;padding:4px;box-shadow:0 10px 34px rgba(0,0,0,.55);font-size:12px}
    .ttl{padding:4px 10px 5px;color:var(--mute);font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    button{display:flex;width:100%;align-items:center;gap:6px;border:0;background:none;padding:5px 10px;border-radius:6px;text-align:left;color:var(--ink)}
    button:hover:not(:disabled){background:var(--acbg)}
    button:disabled{opacity:.45}
    .danger{color:var(--err)}
    .ck{width:12px;color:var(--ac2)}.lb{flex:1}.k{color:var(--mute);font-size:11px;margin-left:16px}
    hr{border:0;border-top:1px solid var(--line);margin:4px 2px}
  `],
})
export class MenuHost {
  m = inject(Menus);
  private settings = inject(Settings);
  pos = computed(() => {
    const o = this.m.open();
    if (!o) return { x: 0, y: 0 };
    const h = (o.title ? 24 : 0) + o.items.reduce((a, x) => a + (x.sep ? 9 : 26), 8);
    return { x: Math.min(o.x, innerWidth - 240), y: Math.max(4, Math.min(o.y, innerHeight - h - 6)) };
  });
  keyOf(id: string) { return keyLabel(this.settings.keyOf(id)); }
  run(it: MenuItem) { this.m.close(); it.act?.(); }
  @HostListener('document:keydown.escape') esc() { this.m.close(); }
}
