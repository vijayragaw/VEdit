import { AfterViewInit, Component, ElementRef, OnDestroy, computed, inject, input, signal, viewChild } from '@angular/core';
import { Store } from '../core/store';
import { Api } from '../core/tauri';
import { Effect, LyricStyle, defaultEffect } from '../core/models';
import { TPL_KINDS, Template, TplKind, Templates, kindName } from '../core/templates';
import { Menus } from './menu';
import { motionAt } from '../core/motion';
import { applyFx } from '../core/effects';
import { transDef } from '../core/transitions';
import { TransTile } from '../panels/transition-picker';

/** CSS for a text sample in a tile */
export function textCss(s: Partial<LyricStyle>): string {
  const shadow = (s.shadow ?? 30) > 0 ? `text-shadow:0 0 ${Math.round(((s.shadow ?? 30) / 100) * 12)}px ${s.shadowColor ?? '#000'};` : '';
  const stroke = s.outlineWidth ? `-webkit-text-stroke:${Math.min(2, s.outlineWidth / 2)}px ${s.outlineColor};paint-order:stroke fill;` : '';
  const box = s.box ? `background:${s.box};padding:2px 8px;border-radius:5px;` : '';
  return `font-family:"${s.font}","Nirmala UI";font-weight:${s.bold ? 700 : 400};font-style:${s.italic ? 'italic' : 'normal'};color:${s.color};letter-spacing:${(s.letterSpacing ?? 0) / 3}px;${shadow}${stroke}${box}`;
}
function effectCss(e: Effect): string {
  const f: string[] = [];
  if (e.brightness) f.push(`brightness(${1 + e.brightness})`);
  if (e.contrast !== 1) f.push(`contrast(${e.contrast})`);
  if (e.saturation !== 1) f.push(`saturate(${e.saturation})`);
  if (e.hue) f.push(`hue-rotate(${e.hue}deg)`);
  if (e.blur) f.push(`blur(${e.blur / 2}px)`);
  if (e.grayscale) f.push('grayscale(1)');
  if (e.sepia) f.push('sepia(1)');
  return f.join(' ') || 'none';
}
/** frames for a hover animation of a text's way in */
function enterFrames(k: string | undefined): Keyframe[] {
  switch (k) {
    case 'up': case 'wordup': return [{ transform: 'translateY(14px)', opacity: 0 }, { transform: 'none', opacity: 1 }];
    case 'down': return [{ transform: 'translateY(-14px)', opacity: 0 }, { transform: 'none', opacity: 1 }];
    case 'left': return [{ transform: 'translateX(-20px)', opacity: 0 }, { transform: 'none', opacity: 1 }];
    case 'right': return [{ transform: 'translateX(20px)', opacity: 0 }, { transform: 'none', opacity: 1 }];
    case 'zin': return [{ transform: 'scale(.4)', opacity: 0 }, { transform: 'none', opacity: 1 }];
    case 'zout': return [{ transform: 'scale(1.8)', opacity: 0 }, { transform: 'none', opacity: 1 }];
    case 'blur': return [{ filter: 'blur(8px)', opacity: 0 }, { filter: 'none', opacity: 1 }];
    case 'bounce': return [{ transform: 'translateY(-18px)', opacity: 0 }, { transform: 'translateY(4px)', opacity: 1, offset: 0.6 }, { transform: 'none', opacity: 1 }];
    case 'pop': case 'elastic': return [{ transform: 'scale(.3)', opacity: 0 }, { transform: 'scale(1.15)', opacity: 1, offset: 0.6 }, { transform: 'none', opacity: 1 }];
    case 'drop': return [{ transform: 'translateY(-30px)', opacity: 0 }, { transform: 'none', opacity: 1, offset: 0.5 }, { transform: 'translateY(-8px)', offset: 0.7 }, { transform: 'none', opacity: 1 }];
    case 'slam': return [{ transform: 'scale(3)', opacity: 0 }, { transform: 'scale(1)', opacity: 1, offset: 0.45 }, { transform: 'translateX(3px)', offset: 0.6 }, { transform: 'none', opacity: 1 }];
    case 'spin': return [{ transform: 'rotate(-110deg) scale(.4)', opacity: 0 }, { transform: 'none', opacity: 1 }];
    case 'flip': return [{ transform: 'scaleY(0)', opacity: 0 }, { transform: 'none', opacity: 1 }];
    case 'stretch': return [{ transform: 'scale(2.6,.6)', opacity: 0 }, { transform: 'none', opacity: 1 }];
    case 'wave': return [{ transform: 'translateY(16px)', opacity: 0 }, { transform: 'translateY(-4px)', opacity: 1, offset: 0.7 }, { transform: 'none', opacity: 1 }];
    case 'scatter': return [{ transform: 'translate(-30px,20px) rotate(-40deg)', opacity: 0 }, { transform: 'none', opacity: 1 }];
    case 'split': return [{ transform: 'translateX(-30px)', opacity: 0 }, { transform: 'none', opacity: 1 }];
    case 'wipe': return [{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0 0 0)' }];
    case 'shake': return [{ transform: 'translateX(-6px)', opacity: 0 }, { transform: 'translateX(5px)', opacity: 1, offset: 0.3 }, { transform: 'translateX(-3px)', offset: 0.6 }, { transform: 'none', opacity: 1 }];
    case 'glow': return [{ filter: 'brightness(3) blur(2px)', opacity: 0 }, { filter: 'none', opacity: 1 }];
    case 'flicker': return [{ opacity: 0 }, { opacity: 1, offset: 0.2 }, { opacity: 0.2, offset: 0.35 }, { opacity: 1, offset: 0.5 }, { opacity: 0.2, offset: 0.65 }, { opacity: 1 }];
    case 'none': return [{ opacity: 1 }, { opacity: 1 }];
    default: return [{ opacity: 0 }, { opacity: 1 }];
  }
}

/** One template as a tile card: a live preview (hover plays it), its name and ★. Click uses it, drag it onto an item, right-click for more. */
@Component({
  selector: 've-tpl-tile',
  imports: [TransTile],
  template: `
  <div class="tile" [class.wide]="wide()" (pointerdown)="down($event)" (contextmenu)="menu($event)" (pointerenter)="play()" (pointerleave)="stop()"
       [title]="t().name + ' · ' + kindName(t().kind) + ' — click to use, drag onto an item, right-click for more'" role="button" tabindex="0" (keydown.enter)="use()">
    <div class="pv" #pv>
      @switch (t().kind) {
        @case ('text') { <span class="txt" #anim [style]="css()">{{ sample() }}</span> }
        @case ('title') { <span class="txt" #anim [style]="css()">{{ sample() }}</span> }
        @case ('grade') {
          <span class="pic" [style.background-image]="thumb()"></span>
          <span class="pic after" [style.background-image]="thumb()" [style.filter]="gradeCss()"><i class="dk" [style.opacity]="t().data.grade?.darkness ?? 0"></i></span>
        }
        @case ('fx') { <canvas #cv width="160" height="90"></canvas> }
        @case ('motion') { <span class="card" #anim>A</span> }
        @case ('cutout') {
          <span class="pic cut" [style.background-image]="thumb()" [style.clip-path]="cutClip()" [style.transform]="cutTransform()" [style.border-radius]="t().data.cut?.mask?.shape === 'circle' && t().data.cut?.mask?.on !== false ? '50%' : null"></span>
          <span class="bdg">{{ cutBadges() }}</span>
        }
        @case ('transition') { @if (tdef(); as d) { <ve-trans-tile [def]="d" [dur]="t().data.trans?.duration ?? 1" /> } }
      }
      @if (t().fav) { <b class="fv">★</b> }
    </div>
    <span class="nm">{{ t().name }}</span>
  </div>`,
  styles: [`
    .tile{display:flex;flex-direction:column;gap:4px;cursor:pointer;user-select:none;touch-action:none;outline:none}
    .pv{position:relative;aspect-ratio:16/9;border-radius:7px;overflow:hidden;background:linear-gradient(135deg,#2b2d42,#1a1b26);border:2px solid transparent;display:grid;place-items:center}
    .tile:hover .pv,.tile:focus .pv{border-color:var(--ac)}
    .txt{font-size:15px;white-space:nowrap;overflow:hidden;max-width:92%;text-overflow:ellipsis;padding:0 4px}
    .pic{position:absolute;inset:0;background:linear-gradient(135deg,#f59e0b,#ef4444 40%,#3b82f6) center/cover}
    .pic.after{clip-path:inset(0 0 0 0);transition:clip-path .5s}
    .tile:hover .pic.after{clip-path:inset(0 50% 0 0)}
    .dk{position:absolute;inset:0;background:#000}
    .pic.cut{inset:12%}
    canvas{width:100%;height:100%;display:block}
    .card{width:30%;aspect-ratio:16/10;background:#7fb2e5;border-radius:4px;display:grid;place-items:center;font-weight:800;color:#1a1b26}
    .bdg{position:absolute;left:4px;bottom:3px;font-size:9px;background:rgba(0,0,0,.6);color:#fff;padding:0 4px;border-radius:4px}
    .fv{position:absolute;top:3px;right:5px;color:#ffd54a;font-size:12px;text-shadow:0 1px 2px #000}
    .nm{font-size:11px;color:var(--ink2);text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    ve-trans-tile{display:block;width:100%;pointer-events:none}
  `],
})
export class TplTile implements AfterViewInit, OnDestroy {
  t = input.required<Template>();
  wide = input(false);
  tp = inject(Templates);
  store = inject(Store);
  private menus = inject(Menus);
  private cv = viewChild<ElementRef<HTMLCanvasElement>>('cv');
  private anim = viewChild<ElementRef<HTMLElement>>('anim');
  private tt = viewChild(TransTile);
  private raf = 0;
  private a: Animation | null = null;
  kindName = kindName;
  css = computed(() => textCss(this.t().data.style ?? {}));
  sample = computed(() => this.t().kind === 'title' ? (this.t().data.text ?? 'Title').split('|')[0] : 'Aa தமிழ்');
  gradeCss = computed(() => effectCss({ ...defaultEffect(), ...(this.t().data.grade?.effect ?? {}) }));
  thumb = computed(() => {
    const c = this.store.selectedClip(); const m = c && this.store.media(c.mediaId);
    return m?.thumb && m.kind !== 'audio' ? `url("${Api.toUrl(m.thumb)}")` : '';
  });
  tdef = computed(() => transDef(this.t().data.trans?.kind));
  cutClip() { const c = this.t().data.cut?.crop; return c && c.on !== false ? `inset(${c.t * 100}% ${c.r * 100}% ${c.b * 100}% ${c.l * 100}%)` : null; }
  cutTransform() { const c = this.t().data.cut; return c ? `rotate(${c.rot ?? 0}deg) scale(${c.flipH ? -1 : 1}, ${c.flipV ? -1 : 1})` : null; }
  cutBadges() {
    const c = this.t().data.cut; if (!c) return '';
    const b: string[] = [];
    if (c.mask && c.mask.on !== false) b.push(c.mask.shape);
    if (c.key && c.key.on !== false) b.push('green screen');
    if (c.blend && c.blend.on !== false && c.blend.mode !== 'normal') b.push(c.blend.mode);
    return b.join(' · ');
  }
  ngAfterViewInit() { this.drawFx(0.4); }
  ngOnDestroy() { cancelAnimationFrame(this.raf); this.a?.cancel(); }
  private drawFx(time: number) {
    const c = this.cv()?.nativeElement; if (!c) return;
    const x = c.getContext('2d')!;
    const g = x.createLinearGradient(0, 0, 0, 90); g.addColorStop(0, '#2b4c9a'); g.addColorStop(1, '#f0a35e');
    x.save(); x.fillStyle = g; x.fillRect(0, 0, 160, 90);
    x.fillStyle = '#fff3c2'; x.beginPath(); x.arc(110, 50, 14, 0, Math.PI * 2); x.fill(); x.restore();
    for (const f of this.t().data.fx ?? []) {
      if (time < f.start - 0.001 && (this.t().data.fx ?? []).length > 1) continue;
      x.save(); applyFx(x, { ...f, id: 't', start: 0, end: 99 }, time, 160, 90, { period: 0.5, phase: 0 }); x.restore();
    }
  }
  play() {
    const k = this.t().kind, el = this.anim()?.nativeElement;
    if (k === 'fx') { cancelAnimationFrame(this.raf); const t0 = performance.now(); const s = () => { this.drawFx((performance.now() - t0) / 1000); this.raf = requestAnimationFrame(s); }; this.raf = requestAnimationFrame(s); }
    if (k === 'transition') this.tt()?.play();
    if (!el) return;
    this.a?.cancel();
    if (k === 'text' || k === 'title') {
      const st = this.t().data.style;
      this.a = el.animate(enterFrames(st?.enter), { duration: Math.max(300, (st?.enterDur ?? 0.5) * 1000), iterations: Infinity, easing: 'ease-out', endDelay: 700 });
    } else if (k === 'motion') {
      const m = this.t().data.motion; const keys = m?.keys ?? [];
      const len = Math.max(2, keys.length ? keys[keys.length - 1].t : 0, (m?.animIn?.dur ?? 0) + (m?.animOut?.dur ?? 0) + 1);
      const fr: Keyframe[] = [];
      for (let i = 0; i <= 40; i++) { const mo = motionAt(m, (i / 40) * len, len); fr.push({ transform: `translate(${mo.x * 160}%, ${mo.y * 160}%) rotate(${mo.r}rad) scale(${mo.s})`, opacity: mo.a }); }
      this.a = el.animate(fr, { duration: len * 1000, iterations: Infinity });
    }
  }
  stop() { cancelAnimationFrame(this.raf); this.drawFx(0.4); this.a?.cancel(); this.a = null; this.tt()?.stop(); }
  use() { this.tp.apply(this.t()); }
  down(e: PointerEvent) {
    if (e.button !== 0) return;
    e.preventDefault();
    const x0 = e.clientX, y0 = e.clientY, t = this.t();
    let moved = false;
    const mv = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return;
      moved = true; this.tp.drag.set({ t, x: ev.clientX, y: ev.clientY });
    };
    const up = (ev: PointerEvent) => {
      document.removeEventListener('pointermove', mv); document.removeEventListener('pointerup', up);
      this.tp.drag.set(null);
      if (moved) this.tp.dropAt(t, ev.clientX, ev.clientY); else this.use();
    };
    document.addEventListener('pointermove', mv); document.addEventListener('pointerup', up);
  }
  menu(e: MouseEvent) {
    const t = this.t(), tp = this.tp;
    this.menus.show(e, [
      { label: t.kind === 'title' ? 'Add at playhead' : 'Use on the selection', act: () => tp.apply(t) },
      { sep: true },
      { label: t.fav ? 'Remove ★ favourite' : '★ Favourite', act: () => tp.toggleFav(t) },
      { label: 'Rename…', act: () => tp.rename(t) },
      { label: 'Update from the selection', act: () => tp.updateFromSelection(t) },
      { label: 'Duplicate', act: () => tp.duplicate(t) },
      { sep: true },
      { label: 'Delete', danger: true, act: () => tp.remove(t) },
    ], t.name + ' · ' + kindName(t.kind));
  }
}

/** "My templates" at the top of a panel: the templates of these kinds, and Save as template. */
@Component({
  selector: 've-tpl-shelf',
  imports: [TplTile],
  template: `
  <div class="shelf">
    <div class="hd"><b>My templates</b><span class="mute small">{{ items().length || '' }}</span><span class="sp"></span>
      @for (k of savable(); track k) { <button type="button" class="sm" (click)="tp.saveFrom(k)" [title]="'Keep the selected item\\'s ' + kindName(k).toLowerCase() + ' to use again in any project'">+ Save {{ kindName(k).toLowerCase() }}</button> }
      @if (items().length > 4) { <button type="button" class="sm ghost" (click)="open.set(!open())">{{ open() ? 'Less' : 'All' }}</button> }
    </div>
    @if (items().length) {
      <div class="grid">
        @for (t of (open() ? items() : items().slice(0, 4)); track t.id) { <ve-tpl-tile [t]="t" /> }
      </div>
    } @else { <p class="mute small" style="margin:4px 0 0">{{ hint() }}</p> }
  </div>`,
  styles: [`
    .shelf{background:var(--bg2);border:1px solid var(--line);border-radius:9px;padding:8px;margin-bottom:10px}
    .hd{display:flex;gap:6px;align-items:center;margin-bottom:6px;flex-wrap:wrap}.sp{flex:1}
    .grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}
  `],
})
export class TplShelf {
  kinds = input.required<TplKind[]>();
  hint = input('Select an item and use Save as template: it appears here for every project.');
  tp = inject(Templates);
  store = inject(Store);
  open = signal(false);
  kindName = kindName;
  private init = this.tp.load();
  items = computed(() => this.tp.of(this.kinds()));
  savable = computed(() => { this.store.doc(); this.store.selection(); return this.tp.canSave().filter((k) => this.kinds().includes(k)); });
}

/** The Templates tool: every template, search, import and export. */
@Component({
  selector: 've-templates',
  imports: [TplTile],
  template: `
  <div class="scroll">
    <div class="top">
      <input type="search" placeholder="Search templates" [value]="q()" (input)="q.set($any($event.target).value)" aria-label="Search templates" />
      <button type="button" class="sm" (click)="tp.importFile()" title="Add templates from a .vtemplates file">Import…</button>
      <button type="button" class="sm" (click)="tp.exportFile()" title="Save all your templates to a file, to back them up or use them on another computer">Export…</button>
    </div>
    <div class="chips">
      <button type="button" class="chip" [class.on]="kind() === ''" (click)="kind.set('')">All</button>
      @for (k of kinds; track k.k) { <button type="button" class="chip" [class.on]="kind() === k.k" (click)="kind.set(k.k)">{{ k.many }}</button> }
    </div>
    @if (save().length) {
      <div class="save"><span class="mute small">Selected item:</span>
        @for (k of save(); track k) { <button type="button" class="sm" (click)="tp.saveFrom(k)">+ Save {{ kindName(k).toLowerCase() }}</button> }</div>
    }
    @for (g of groups(); track g.k) {
      <div class="sec">{{ g.many }} <span class="mute">{{ g.items.length }}</span></div>
      <div class="grid">@for (t of g.items; track t.id) { <ve-tpl-tile [t]="t" /> }</div>
    } @empty {
      <p class="mute small">{{ q() ? 'No templates match.' : 'No templates yet. Select a text, clip, effect or lyric line and use Save as template (also in its right-click menu). Templates are kept in V Edit\\'s own folder and stay when you update.' }}</p>
    }
  </div>`,
  styles: [`
    :host{display:block;height:100%}.scroll{height:100%;overflow:auto;padding:12px}
    .top{display:flex;gap:6px;margin-bottom:8px}.top input{flex:1;min-width:0}
    .chips{display:flex;flex-wrap:wrap;gap:4px;margin-bottom:8px}
    .chip{padding:2px 8px;font-size:11px;border-radius:10px}.chip.on{background:var(--acbg);color:var(--ac2);border-color:var(--ac)}
    .save{display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-bottom:8px}
    .sec{font-size:12px;font-weight:600;margin:10px 0 6px}
    .grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}
  `],
})
export class TemplatesPanel {
  tp = inject(Templates);
  store = inject(Store);
  kinds = TPL_KINDS;
  kindName = kindName;
  q = signal('');
  kind = signal<TplKind | ''>('');
  private init = this.tp.load();
  save = computed(() => { this.store.doc(); this.store.selection(); return this.tp.canSave(); });
  groups = computed(() => TPL_KINDS.filter((k) => !this.kind() || k.k === this.kind()).map((k) => ({ ...k, items: this.tp.of([k.k], this.q()) })).filter((g) => g.items.length));
}
