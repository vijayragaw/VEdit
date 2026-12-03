import { Component, inject } from '@angular/core';
import { Store } from '../core/store';
import { Api } from '../core/tauri';
import { MediaItem } from '../core/models';

@Component({
  selector: 've-library',
  template: `
  <div class="top">
    <button class="pri" (click)="importFiles()">+ Import media</button>
    <span class="mute small">{{ store.doc().media.length }} file(s)</span>
  </div>
  <div class="list">
    @for (m of store.doc().media; track m.id) {
      <div class="item" [class.miss]="m.missing" draggable="true" (dragstart)="drag($event, m)" (dblclick)="add(m)" [title]="m.path">
        <div class="th">
          @if (m.thumb) { <img [src]="url(m.thumb)" alt="" /> } @else { <span class="ic">{{ m.kind === 'audio' ? '♪' : m.kind === 'image' ? '▣' : '▶' }}</span> }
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
    :host{display:flex;flex-direction:column;min-height:0;height:100%}
    .top{display:flex;gap:8px;align-items:center;padding:10px 12px;border-bottom:1px solid var(--line)}
    .list{flex:1;overflow:auto;padding:8px}
    .item{display:grid;grid-template-columns:72px 1fr auto;gap:8px;align-items:center;padding:6px;border:1px solid transparent;border-radius:8px;cursor:grab}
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
  url = (p: string) => Api.toUrl(p);
  dur(s: number) { const m = Math.floor(s / 60); return `${m}:${Math.floor(s % 60).toString().padStart(2, '0')}`; }
  async importFiles() {
    const paths = await Api.pickMedia();
    if (paths.length) await this.store.importPaths(paths);
  }
  add(m: MediaItem) { this.store.addToTimeline(m.id); }
  drag(e: DragEvent, m: MediaItem) { e.dataTransfer?.setData('application/x-vedit-media', m.id); if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy'; }
}
