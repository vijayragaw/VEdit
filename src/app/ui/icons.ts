import { Component, computed, input } from '@angular/core';

/** One consistent line-icon set (24x24, 1.8 stroke) used across the app. */
const P: Record<string, string> = {
  gear: 'M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM19.4 13a7.6 7.6 0 0 0 0-2l2.1-1.6-2-3.5-2.5 1a7.5 7.5 0 0 0-1.7-1L15 3.3h-4l-.4 2.6a7.5 7.5 0 0 0-1.7 1l-2.5-1-2 3.5L6.6 11a7.6 7.6 0 0 0 0 2l-2.1 1.6 2 3.5 2.5-1a7.5 7.5 0 0 0 1.7 1l.4 2.6h4l.4-2.6a7.5 7.5 0 0 0 1.7-1l2.5 1 2-3.5z',
  media: 'M3 5h18v14H3zM3 9h18M8 5v4M16 5v4M10 12.5l4 2.5-4 2.5z',
  audio: 'M9 18V5l11-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM20 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
  text: 'M4 6V4h16v2M12 4v16M8 20h8',
  sticker: 'M14 3H7a4 4 0 0 0-4 4v10a4 4 0 0 0 4 4h7l7-7V7M14 21v-4a3 3 0 0 1 3-3h4M8.5 10h.01M15.5 10h.01M8.5 14.5c1.8 1.6 4.2 1.6 6 0',
  lyrics: 'M4 6h11M4 10h8M4 14h11M4 18h6M18 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0zM18 17V7l3-1',
  filter: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 3v18M12 3a9 9 0 0 1 0 18',
  transition: 'M3 5h7v14H3zM14 5h7v14h-7zM10 12h4M12.5 10.5 14 12l-1.5 1.5',
  shorts: 'M7 2h10a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zM10 9l5 3-5 3z',
  plus: 'M12 5v14M5 12h14',
  new: 'M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8zM14 3v5h5M12 12v6M9 15h6',
  open: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  save: 'M5 3h11l5 5v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM7 3v5h8M7 21v-7h10v7',
  undo: 'M9 14 4 9l5-5M4 9h11a5 5 0 0 1 0 10h-4',
  redo: 'm15 14 5-5-5-5M20 9H9a5 5 0 0 0 0 10h4',
  export: 'M12 15V3M7 8l5-5 5 5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4',
  split: 'M6 4v16M18 4v16M6 12h12M10 8l-4 4 4 4M14 8l4 4-4 4',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  loop: 'M17 2l4 4-4 4M3 12V10a4 4 0 0 1 4-4h14M7 22l-4-4 4-4M21 12v2a4 4 0 0 1-4 4H3',
  magnet: 'M6 3v8a6 6 0 0 0 12 0V3h-4v8a2 2 0 0 1-4 0V3zM6 7h4M14 7h4',
  zoomIn: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4M11 8v6M8 11h6',
  zoomOut: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4M8 11h6',
  fit: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
  play: 'M7 4v16l13-8z',
  pause: 'M7 4h4v16H7zM13 4h4v16h-4z',
  start: 'M6 5v14M19 5 9 12l10 7z',
  back: 'M11 5 4 12l7 7M20 5l-7 7 7 7',
  fwd: 'M13 5l7 7-7 7M4 5l7 7-7 7',
  volume: 'M11 5 6 9H3v6h3l5 4zM15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13',
  mute: 'M11 5 6 9H3v6h3l5 4zM22 9l-6 6M16 9l6 6',
  move: 'M12 2v20M2 12h20M12 2l-3 3M12 2l3 3M12 22l-3-3M12 22l3-3M2 12l3-3M2 12l3 3M22 12l-3-3M22 12l-3 3',
  star: 'M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4',
  close: 'M6 6l12 12M18 6 6 18',
  tpl: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  sparkle: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z',
  crop: 'M6 2v16h16M2 6h16v16',
  mic: 'M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3zM6 11a6 6 0 0 0 12 0M12 17v4',
  beat: 'M3 12h3l2-6 3 12 3-9 2 3h5',
  lock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3',
  unlock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 6.8-1.2',
  full: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
  unfull: 'M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5',
  gap: 'M4 6v12M20 6v12M8 12h8M11 9l-3 3 3 3M13 9l3 3-3 3',
  speed: 'M12 14l4-6M4 18a8 8 0 1 1 16 0',
  adjust: 'M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0M14 4v4M8 10v4M16 16v4',
  anim: 'M5 19c3-1 4-6 7-6s4 5 7 6M5 5h.01M9 5h.01M13 5h.01',
  details: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 8h.01M11 12h1v5h1',
  video: 'M3 6h13v12H3zM16 10l5-3v10l-5-3z',
  layers: 'M12 3 2 8l10 5 10-5zM2 13l10 5 10-5',
  key: 'M7 14a4 4 0 1 1 3.5-6H21v4h-2v3h-3v-3h-5.5A4 4 0 0 1 7 14z',
  check: 'M4 12l5 5L20 6',
  word: 'M4 7h6M4 12h4M4 17h6M14 7h6v10h-6zM17 7v10',
  pair: 'M4 7h10M4 11h7M4 15h10M4 19h7M18 8v10M16 16l2 2 2-2',
  tap: 'M9 11V5a2 2 0 0 1 4 0v6M13 11V9a2 2 0 0 1 4 0v3M17 12a2 2 0 0 1 4 0v3a6 6 0 0 1-6 6h-2a6 6 0 0 1-5-3l-3-5a2 2 0 0 1 3-2l2 2',
  folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  image: 'M3 5h18v14H3zM8 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM21 15l-5-5L5 19',
};

@Component({
  selector: 've-icon',
  host: { class: 've-icon', 'aria-hidden': 'true' },
  template: `<svg [attr.width]="size()" [attr.height]="size()" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    [attr.stroke-width]="stroke()" stroke-linecap="round" stroke-linejoin="round"><path [attr.d]="d()" [attr.fill]="fill() ? 'currentColor' : 'none'" /></svg>`,
  styles: [`:host{display:inline-flex;line-height:0;flex:none}`],
})
export class Icon {
  name = input.required<string>();
  size = input(16);
  stroke = input(1.8);
  fill = input(false);
  d = computed(() => P[this.name()] ?? P['details']);
}
