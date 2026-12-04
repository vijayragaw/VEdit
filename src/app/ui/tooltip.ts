import { Component, HostListener, inject, signal } from '@angular/core';
import { Settings } from '../core/settings';

/**
 * Hover help for the whole app. Any element with a `title` shows a styled box after a short pause:
 * the text, and the shortcut in brackets shown as a key, e.g. "Split at playhead (S)".
 * The native browser tooltip is replaced so only one box shows. Can be turned off in Settings.
 */
@Component({
  selector: 've-tooltip',
  template: `
  @if (tip(); as t) {
    <div class="tip" role="tooltip" [style.left.px]="t.x" [style.top.px]="t.y" [class.up]="t.up">
      <span>{{ t.text }}</span>@if (t.key) { <kbd>{{ t.key }}</kbd> }
    </div>
  }`,
  styles: [`
    .tip{position:fixed;z-index:100;max-width:300px;padding:7px 10px;border-radius:8px;background:var(--tip-bg,#0b0c0e);color:var(--tip-ink,#f2f3f5);
      border:1px solid var(--line2);box-shadow:0 8px 24px rgba(0,0,0,.45);font-size:12px;line-height:1.4;pointer-events:none;
      transform:translate(-50%,8px);animation:in .12s ease-out}
    .tip.up{transform:translate(-50%,calc(-100% - 8px))}
    kbd{margin-left:8px}
    @keyframes in{from{opacity:0}to{opacity:1}}
    @media (prefers-reduced-motion:reduce){.tip{animation:none}}
  `],
})
export class Tooltip {
  private settings = inject(Settings);
  tip = signal<{ text: string; key: string; x: number; y: number; up: boolean } | null>(null);
  private el: HTMLElement | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  @HostListener('document:mouseover', ['$event']) over(e: MouseEvent) {
    const t = (e.target as HTMLElement | null)?.closest?.('[title],[data-tip]') as HTMLElement | null;
    if (t === this.el) return;
    this.hide();
    if (!t) return;
    // take over the native tooltip
    if (t.hasAttribute('title')) { t.dataset['tip'] = t.getAttribute('title') || ''; t.removeAttribute('title'); }
    const text = t.dataset['tip'] || '';
    if (!text || !this.settings.hoverHelp()) return;
    this.el = t;
    this.timer = setTimeout(() => {
      if (this.el !== t || !document.contains(t)) return;
      const r = t.getBoundingClientRect();
      const m = text.match(/^(.*?)\s*\(([^()]{1,24})\)\s*$/);
      const isKey = m && /^(Ctrl\+|Shift\+|Alt\+|Space|Enter|Esc|Delete|Home|End|[A-Z0-9?←→↑↓]$|[A-Z0-9]\b|Shift)/.test(m[2]);
      const up = r.bottom + 60 > innerHeight;
      const zoom = parseFloat(getComputedStyle(document.documentElement).zoom || '1') || 1;
      this.tip.set({
        text: isKey ? m![1] : text, key: isKey ? m![2] : '',
        x: Math.min(innerWidth - 160, Math.max(160, (r.left + r.width / 2))) / zoom, y: (up ? r.top : r.bottom) / zoom, up,
      });
    }, 380);
  }
  @HostListener('document:mousedown') @HostListener('document:keydown') @HostListener('document:wheel') hide() {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    this.el = null;
    if (this.tip()) this.tip.set(null);
  }
}
