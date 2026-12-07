import { Component, inject } from '@angular/core';
import { Store } from '../core/store';
import { Settings } from '../core/settings';
import { Api } from '../core/tauri';
import { MediaItem } from '../core/models';
import { Menus } from '../ui/menu';

@Component({
  selector: 've-library',
  template: `
  <div class="top">
    <button class="pri" (click)="importFiles()">+ Import media</button>
    <span class="mute small">{{ store.doc().media.length }} file(s)</span>
  </div>
  <label class="fill" title="When on, a picture you add lasts until the next clip on its track, or to the end of the song, instead of 5 seconds"><input type="checkbox" [checked]="settings.autoFill()" (change)="settings.setAutoFill($any($event.target).checked)" /> New pictures fill to the next clip / song end</label>
  <label class="fill" title="Big videos (above 1080p, like 4K phone videos) play from small preview copies so the player stays smooth. Export always uses the original files"><input type="checkbox" [checked]="settings.flag('proxy')" (change)="settings.setFlag('proxy', $any($event.target).checked)" /> Smooth preview for big videos (4K)</label>
  @if (missingCount()) {
    <div class="missbar">⚠ {{ missingCount() }} file(s) missing <button class="sm" (click)="store.findMissing()" title="Pick a folder: V Edit looks for the missing files by name in it and its subfolders">Find in a folder…</button></div>
  }
  <div class="list">
    @for (m of store.doc().media; track m.id) {
      <div class="item" [class.miss]="m.missing" (pointerdown)="down($event, m)" (dblclick)="add(m)" (contextmenu)="menu($event, m)" (dragstart)="$event.preventDefault()" [title]="m.path + ' — drag onto any track, or double-click to add'">
        <div class="th">
          @if (m.thumb) { <img [src]="url(m.thumb)" alt="" draggable="false" /> } @else { <span class="ic">{{ m.kind === 'audio' ? '♪' : m.kind === 'image' ? '▣' : '▶' }}</span> }
        </div>
        <div class="meta">
          <div class="nm">{{ m.name }}</div>
          <div class="sub mute">
            {{ m.kind }}@if (m.kind !== 'image') { · {{ dur(m.duration) }} }@if (m.width) { · {{ m.width }}×{{ m.height }} }@if (m.kind === 'video' && !m.hasAudio) { · no audio }
          </div>
          @if (m.missing) { <div class="warn">File not found</div> }
        </div>
        <div class="act">
          @if (m.missing) { <button class="sm" (click)="store.relink(m.id)">Relink</button> }
          @else { <button class="sm" (click)="add(m)" title="Add to timeline" [attr.aria-label]="'Add ' + m.name + ' to timeline'">+</button> }
          <button class="sm ghost danger" (click)="store.removeMedia(m.id)" title="Remove from project" [attr.aria-label]="'Remove ' + m.name">×</button>
        </div>
      </div>
    } @empty {
      <div class="empty">
        <p><b>No media yet.</b></p>
        <p class="mute">Import videos, images, MP3 or WAV files, or drag them into this window.</p>
      </div>
    }
  </div>`,
  styles: [`
    .missbar{display:flex;gap:8px;align-items:center;justify-content:space-between;background:rgba(251,191,36,.12);border:1px solid rgba(251,191,36,.5);color:#fbbf24;border-radius:7px;padding:6px 8px;margin:6px 0;font-size:12px}
    :host{display:flex;flex-direction:column;min-height:0;height:100%}
    .top{display:flex;gap:8px;align-items:center;padding:10px 12px;border-bottom:1px solid var(--line)}
    .list{flex:1;overflow:auto;padding:8px}
    .fill{display:flex;align-items:center;gap:6px;font-size:12px;color:var(--ink2);padding:0 12px 8px}
    .item{touch-action:none;user-select:none;display:grid;grid-template-columns:72px 1fr auto;gap:8px;align-items:center;padding:6px;border:1px solid transparent;border-radius:8px;cursor:grab}
    .item:hover{background:var(--bg2);border-color:var(--line)}
    .item.miss{opacity:.8}
    .th{width:72px;height:42px;border-radius:5px;background:var(--bg0);display:grid;place-items:center;overflow:hidden}
    .th img{width:100%;height:100%;object-fit:cover}
    .ic{font-size:18px;color:var(--ac2)}
    .meta{min-width:0}
    .nm{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .sub{font-size:11px}
    .warn{color:var(--warn);font-size:11px}
    .act{display:flex;gap:2px}
    .empty{padding:30px 16px;text-align:center}
  `],
})
export class Library {
  store = inject(Store);
  private menus = inject(Menus);
  missingCount = () => this.store.doc().media.filter((m) => m.missing).length;
  menu(e: MouseEvent, m: MediaItem) {
    const used = this.store.doc().clips.filter((c) => c.mediaId === m.id).length;
    this.menus.show(e, m.missing ? [
      { label: 'Relink (find this file)…', act: () => this.store.relink(m.id) },
      { label: 'Find missing files in a folder…', act: () => this.store.findMissing() },
      { sep: true }, { label: 'Remove from project', danger: true, act: () => this.store.removeMedia(m.id) },
    ] : [
      { label: 'Add to timeline at playhead', act: () => this.store.addToTimeline(m.id, { start: this.store.time() }) },
      { label: 'Add at the end', act: () => this.add(m) },
      { label: 'Show in folder', act: () => Api.reveal(m.path) },
      { label: 'Replace with another file…', act: () => this.store.relink(m.id) },
      { sep: true }, { label: used ? `Remove (and its ${used} clip${used > 1 ? 's' : ''})` : 'Remove from project', danger: true, act: () => this.store.removeMedia(m.id) },
    ], m.name);
  }
  url = (p: string) => Api.toUrl(p);
  dur(s: number) { const m = Math.floor(s / 60); return `${m}:${Math.floor(s % 60).toString().padStart(2, '0')}`; }
  async importFiles() {
    const paths = await Api.pickMedia();
    if (paths.length) await this.store.importPaths(paths);
  }
  settings = inject(Settings);
  add(m: MediaItem) { this.store.addToTimeline(m.id); }
  /**
   * Drag a file onto a track. Done with pointer events: on Windows the app's file drop from Explorer
   * blocks the browser's own drag and drop inside the window.
   */
  down(e: PointerEvent, m: MediaItem) {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button')) return;
    e.preventDefault(); // no browser drag of the thumbnail, no text selection
    const x0 = e.clientX, y0 = e.clientY;
    let on = false;
    const move = (ev: PointerEvent) => {
      if (!on && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return;
      on = true;
      ev.preventDefault();
      this.store.mediaDrag.set({ id: m.id, name: m.name, kind: m.kind, x: ev.clientX, y: ev.clientY });
    };
    const up = () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      // the timeline picks up the drop (it listens for pointerup too); clear afterwards
      setTimeout(() => this.store.mediaDrag.set(null), 0);
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
  }
}
