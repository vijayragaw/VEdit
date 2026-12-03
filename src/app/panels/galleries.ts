import { Component, computed, inject, signal } from '@angular/core';
import { Store } from '../core/store';
import { Api } from '../core/tauri';
import { Effect, LyricStyle, TransKind, defaultEffect } from '../core/models';
import { Icon } from '../ui/icons';
import { TRANSITIONS } from './inspector';

/* ------------------------------------------------------------------ Text */
interface TextPreset { name: string; text: string; st: Partial<LyricStyle> }
const TEXT_PRESETS: TextPreset[] = [
  { name: 'Simple', text: 'Title', st: { font: 'Poppins', bold: true, color: '#ffffff', shadow: 40 } },
  { name: 'Bold outline', text: 'BIG TITLE', st: { font: 'Anton', bold: false, color: '#ffffff', outlineColor: '#000000', outlineWidth: 4, shadow: 20, letterSpacing: 2 } },
  { name: 'Neon', text: 'Neon', st: { font: 'Righteous', bold: false, color: '#e0fdff', shadowColor: '#22d3ee', shadow: 100, enter: 'blur' } },
  { name: 'Box', text: 'Caption', st: { font: 'Montserrat', bold: true, color: '#ffffff', box: '#000000aa', shadow: 0, size: 70 } },
  { name: 'Tamil title', text: 'பாடல் தலைப்பு', st: { font: 'Baloo Thambi 2', bold: true, color: '#ffd54a', outlineColor: '#3b1d00', outlineWidth: 3, shadow: 40, enter: 'zin' } },
  { name: 'Tamil classic', text: 'இனிய பாடல்', st: { font: 'Arima', bold: true, color: '#ffffff', shadowColor: '#7c2d12', shadow: 70, enter: 'fade' } },
  { name: 'Script', text: 'With love', st: { font: 'Great Vibes', bold: false, color: '#ffffff', shadow: 50, size: 120, enter: 'fade' } },
  { name: 'Cinematic', text: 'CINEMATIC', st: { font: 'Cinzel', bold: true, color: '#f5e6c8', letterSpacing: 10, shadow: 60, enter: 'zout', enterDur: 1.2 } },
  { name: 'Retro', text: 'Retro', st: { font: 'Monoton', bold: false, color: '#ff6ec7', shadowColor: '#ff2d95', shadow: 80, enter: 'bounce' } },
  { name: 'Handwritten', text: 'Note', st: { font: 'Caveat', bold: true, color: '#ffffff', shadow: 30, size: 110, enter: 'wordup' } },
  { name: 'Lower third', text: 'Singer name', st: { font: 'Lato', bold: true, color: '#ffffff', box: '#d1495bdd', shadow: 0, size: 55, x: 22, y: 86, enter: 'left' } },
  { name: 'Credits', text: 'Music | Lyrics | Singer', st: { font: 'Raleway', bold: false, color: '#ffffff', size: 55, lineSpacing: 170, shadow: 40, enter: 'up', enterDur: 0.8 } },
];

@Component({
  selector: 've-text-gallery',
  template: `
  <div class="scroll">
    <p class="mute small" style="margin-top:0">Click a style to add text at the playhead. Change the words, font and colours on the right.</p>
    <div class="grid">
      @for (p of presets; track p.name) {
        <button type="button" class="tile" (click)="add(p)" [title]="'Add ' + p.name">
          <span class="pv" [style]="css(p)">{{ p.text.split('|')[0] }}</span>
          <span class="nm">{{ p.name }}</span>
        </button>
      }
    </div>
  </div>`,
  styles: [`
    :host{display:block;height:100%}.scroll{height:100%;overflow:auto;padding:12px}
    .grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}
    .tile{display:flex;flex-direction:column;gap:6px;align-items:stretch;justify-content:flex-start;padding:0;overflow:hidden;background:var(--bg2);border-radius:9px}
    .pv{height:64px;display:grid;place-items:center;background:linear-gradient(135deg,#2b2d42,#1a1b26);font-size:18px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding:0 6px}
    .nm{font-size:11px;color:var(--ink2);padding:0 8px 7px}
    .tile:hover .pv{filter:brightness(1.2)}
  `],
})
export class TextGallery {
  store = inject(Store);
  presets = TEXT_PRESETS;
  css(p: TextPreset) {
    const s = p.st;
    const shadow = (s.shadow ?? 30) > 0 ? `text-shadow:0 0 ${Math.round(((s.shadow ?? 30) / 100) * 12)}px ${s.shadowColor ?? '#000'};` : '';
    const stroke = s.outlineWidth ? `-webkit-text-stroke:${Math.min(2, s.outlineWidth / 2)}px ${s.outlineColor};paint-order:stroke fill;` : '';
    const box = s.box ? `background:${s.box};padding:2px 8px;border-radius:5px;` : '';
    return `font-family:"${s.font}","Nirmala UI";font-weight:${s.bold ? 700 : 400};color:${s.color};letter-spacing:${(s.letterSpacing ?? 0) / 3}px;${shadow}${stroke}${box}`;
  }
  add(p: TextPreset) {
    const id = this.store.addTitle('text', p.text);
    this.store.setTitleStyle(id, p.st);
    this.store.showTitle.set(id);
  }
}

/* ------------------------------------------------------------------ Stickers */
const STICKERS: { group: string; items: string[] }[] = [
  { group: 'Music', items: ['🎵', '🎶', '🎤', '🎧', '🎸', '🎹', '🥁', '🎻', '🎺', '🪕', '📻', '🎼'] },
  { group: 'Love', items: ['❤️', '💖', '💕', '💘', '💔', '😍', '🥰', '💌', '🌹', '💐', '💞', '😘'] },
  { group: 'Nature', items: ['🌙', '⭐', '✨', '☀️', '🌧️', '🌈', '🌊', '🌸', '🌺', '🍃', '🦋', '🕊️'] },
  { group: 'Feelings', items: ['😊', '😂', '😢', '😭', '😎', '🙏', '👏', '🔥', '💯', '🎉', '👍', '🤩'] },
  { group: 'Tamil and festival', items: ['🪔', '🌾', '🛕', '🐘', '🥥', '🍚', '🎊', '🪷', '🌼', '🎆', '🏵️', '🙌'] },
  { group: 'Symbols', items: ['♪', '♫', '★', '♥', '→', '✔', '◆', '●', '✦', '❝', '❞', '∞'] },
];

@Component({
  selector: 've-sticker-gallery',
  template: `
  <div class="scroll">
    <p class="mute small" style="margin-top:0">Click a sticker to put it on the video at the playhead. Drag it on the preview to move it.</p>
    @for (g of groups; track g.group) {
      <div class="sec">{{ g.group }}</div>
      <div class="grid">
        @for (s of g.items; track s) { <button type="button" class="st" (click)="add(s)" [attr.aria-label]="'Add sticker ' + s">{{ s }}</button> }
      </div>
    }
  </div>`,
  styles: [`
    :host{display:block;height:100%}.scroll{height:100%;overflow:auto;padding:12px}
    .grid{display:grid;grid-template-columns:repeat(6,1fr);gap:4px}
    .st{font-size:22px;padding:6px 0;background:var(--bg2);border-radius:8px;font-family:"Segoe UI Emoji","Noto Color Emoji",sans-serif}
    .st:hover{transform:scale(1.08)}
  `],
})
export class StickerGallery {
  store = inject(Store);
  groups = STICKERS;
  add(s: string) { this.store.addTitle('sticker', s); }
}

/* ------------------------------------------------------------------ Filters */
const FILTERS: { name: string; fx: Partial<Effect> }[] = [
  { name: 'Original', fx: {} },
  { name: 'Warm', fx: { saturation: 1.2, hue: -10, brightness: 0.03 } },
  { name: 'Cool', fx: { saturation: 0.95, hue: 14 } },
  { name: 'Vivid', fx: { saturation: 1.6, contrast: 1.15 } },
  { name: 'Faded', fx: { contrast: 0.8, saturation: 0.7, brightness: 0.06 } },
  { name: 'Sunset', fx: { hue: -22, saturation: 1.35, contrast: 1.05 } },
  { name: 'Teal', fx: { hue: 28, saturation: 1.2, contrast: 1.1 } },
  { name: 'Dreamy', fx: { blur: 1.5, brightness: 0.08, saturation: 1.15 } },
  { name: 'Moody', fx: { brightness: -0.1, contrast: 1.2, saturation: 0.8, vignette: true } },
  { name: 'Black & white', fx: { grayscale: true } },
  { name: 'Noir', fx: { grayscale: true, contrast: 1.45, vignette: true } },
  { name: 'Sepia', fx: { sepia: true } },
  { name: 'Vintage', fx: { sepia: true, contrast: 0.9, saturation: 0.8, vignette: true } },
];

@Component({
  selector: 've-filter-gallery',
  template: `
  <div class="scroll">
    @if (!clip()) { <p class="note">Select a video or picture on the timeline, then click a filter.</p> }
    <div class="grid">
      @for (f of filters; track f.name) {
        <button type="button" class="tile" [class.on]="isOn(f.fx)" [disabled]="!clip()" (click)="apply(f.fx)">
          <span class="pv" [style.backgroundImage]="thumb()" [style.filter]="css(f.fx)">@if (f.fx.vignette) { <i class="vg"></i> }</span>
          <span class="nm">{{ f.name }}</span>
        </button>
      }
    </div>
    <div class="row"><button type="button" class="sm" [disabled]="!clip()" (click)="applyAll()">Use this look on every video clip</button></div>
    <p class="mute small">Fine-tune it in Adjust on the right.</p>
  </div>`,
  styles: [`
    :host{display:block;height:100%}.scroll{height:100%;overflow:auto;padding:12px}
    .note{background:var(--bg2);border:1px dashed var(--line2);border-radius:8px;padding:8px;margin-top:0;color:var(--ink2);font-size:12px}
    .grid{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:10px}
    .tile{display:flex;flex-direction:column;align-items:stretch;justify-content:flex-start;gap:4px;padding:0;background:transparent;border:0}
    .pv{position:relative;display:block;aspect-ratio:16/10;border-radius:7px;background:linear-gradient(135deg,#f59e0b,#ef4444 40%,#3b82f6) center/cover;border:2px solid transparent;overflow:hidden}
    .tile.on .pv{border-color:var(--ac)}
    .tile:hover:not(:disabled) .pv{border-color:var(--line2)}
    .vg{position:absolute;inset:0;background:radial-gradient(circle,transparent 40%,rgba(0,0,0,.7))}
    .nm{font-size:11px;color:var(--ink2);text-align:center}
    .row{display:flex;gap:6px}
  `],
})
export class FilterGallery {
  store = inject(Store);
  filters = FILTERS;
  clip = computed(() => { const c = this.store.selectedClip(); return c && this.store.media(c.mediaId)?.kind !== 'audio' ? c : undefined; });
  thumb = computed(() => { const c = this.clip(); const m = c && this.store.media(c.mediaId); return m?.thumb ? `url("${Api.toUrl(m.thumb)}")` : ''; });
  full(fx: Partial<Effect>): Effect { return { ...defaultEffect(), ...fx }; }
  css(fx: Partial<Effect>) {
    const e = this.full(fx), f: string[] = [];
    if (e.brightness) f.push(`brightness(${1 + e.brightness})`);
    if (e.contrast !== 1) f.push(`contrast(${e.contrast})`);
    if (e.saturation !== 1) f.push(`saturate(${e.saturation})`);
    if (e.hue) f.push(`hue-rotate(${e.hue}deg)`);
    if (e.blur) f.push(`blur(${e.blur / 2}px)`);
    if (e.grayscale) f.push('grayscale(1)');
    if (e.sepia) f.push('sepia(1)');
    return f.join(' ') || 'none';
  }
  isOn(fx: Partial<Effect>) { const c = this.clip(); return !!c && JSON.stringify(c.effect) === JSON.stringify(this.full(fx)); }
  apply(fx: Partial<Effect>) { const c = this.clip(); if (c) this.store.setClip(c.id, { effect: this.full(fx) }); }
  applyAll() {
    const c = this.clip(); if (!c) return;
    const fx = c.effect;
    this.store.update((d) => d.clips.forEach((x) => { if (d.media.find((m) => m.id === x.mediaId)?.kind !== 'audio') x.effect = structuredClone(fx); }));
    this.store.notify('Look applied to every video clip');
  }
}

/* ------------------------------------------------------------------ Transitions */
@Component({
  selector: 've-transition-gallery',
  imports: [Icon],
  template: `
  <div class="scroll">
    @if (!clip()) { <p class="note">Select a clip on the timeline. The transition plays at its start.</p> }
    <div class="len"><span class="mute small">Length</span>
      <input type="range" min="0.2" max="3" step="0.1" [value]="dur()" (input)="dur.set(+$any($event.target).value)" aria-label="Transition length" />
      <span class="small">{{ dur().toFixed(1) }} s</span></div>
    <div class="grid">
      <button type="button" class="tile" [class.on]="!clip()?.transitionIn" [disabled]="!clip()" (click)="apply(null)">
        <span class="pv none"><ve-icon name="close" [size]="20" /></span><span class="nm">None</span></button>
      @for (t of trans; track t.v) {
        <button type="button" class="tile" [class.on]="clip()?.transitionIn?.kind === t.v" [disabled]="!clip()" (click)="apply(t.v)">
          <span class="pv" [class]="'pv ' + t.v"><i></i></span><span class="nm">{{ t.l }}</span></button>
      }
    </div>
    <div class="row"><button type="button" class="sm" [disabled]="!clip()?.transitionIn" (click)="applyAll()">Use between every clip</button></div>
    <p class="mute small">Dissolve and slide work best when the clip starts exactly where the previous clip on the same track ends.</p>
  </div>`,
  styles: [`
    :host{display:block;height:100%}.scroll{height:100%;overflow:auto;padding:12px}
    .note{background:var(--bg2);border:1px dashed var(--line2);border-radius:8px;padding:8px;margin-top:0;color:var(--ink2);font-size:12px}
    .len{display:grid;grid-template-columns:auto 1fr auto;gap:8px;align-items:center;margin-bottom:10px}
    .grid{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:10px}
    .tile{display:flex;flex-direction:column;align-items:stretch;justify-content:flex-start;gap:4px;padding:0;background:transparent;border:0}
    .pv{position:relative;display:grid;place-items:center;aspect-ratio:16/10;border-radius:7px;background:#3b82f6;border:2px solid transparent;overflow:hidden;color:var(--mute)}
    .pv.none{background:var(--bg2)}
    .pv i{position:absolute;inset:0;background:#f59e0b}
    .tile:hover .pv i{animation:var(--a) 1.2s ease-in-out infinite alternate}
    .pv.fade i{--a:fd}.pv.flash i{--a:fl}.pv.dissolve i{--a:ds}
    .pv.slide-left i{--a:sl}.pv.slide-right i{--a:sr}.pv.slide-up i{--a:su}.pv.slide-down i{--a:sd}
    .pv.fade{background:#000}.pv.flash{background:#fff}
    .tile.on .pv{border-color:var(--ac)}
    .nm{font-size:11px;color:var(--ink2);text-align:center}
    .row{display:flex;gap:6px}
    @keyframes fd{from{opacity:0}to{opacity:1}}@keyframes fl{from{opacity:0}to{opacity:1}}@keyframes ds{from{opacity:0}to{opacity:1}}
    @keyframes sl{from{transform:translateX(100%)}to{transform:none}}@keyframes sr{from{transform:translateX(-100%)}to{transform:none}}
    @keyframes su{from{transform:translateY(100%)}to{transform:none}}@keyframes sd{from{transform:translateY(-100%)}to{transform:none}}
  `],
})
export class TransitionGallery {
  store = inject(Store);
  trans = TRANSITIONS;
  dur = signal(1);
  clip = computed(() => this.store.selectedClip());
  apply(kind: TransKind | null) {
    const c = this.clip(); if (!c) return;
    this.store.setClip(c.id, { transitionIn: kind ? { kind, duration: this.dur() } : null });
  }
  applyAll() {
    const t = this.clip()?.transitionIn; if (!t) return;
    this.store.update((d) => {
      for (const tr of d.tracks.filter((x) => x.kind === 'video')) {
        const cs = d.clips.filter((c) => c.track === tr.id).sort((a, b) => a.start - b.start);
        cs.forEach((c, i) => { if (i > 0) c.transitionIn = { ...t }; });
      }
    });
    this.store.notify('Transition added between clips');
  }
}
