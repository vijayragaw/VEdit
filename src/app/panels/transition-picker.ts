/**
 * Transition tiles that show what each transition does (a still of the middle of it; it plays on hover),
 * used by the Transitions panel and by the quick menu that opens from the button between two clips.
 */
import { Component, ElementRef, OnDestroy, computed, effect, inject, input, output, signal, viewChild, AfterViewInit } from '@angular/core';
import { Store } from '../core/store';
import { Api } from '../core/tauri';
import { Clip } from '../core/models';
import { prevOf } from '../core/timeline-util';
import { QUICK, TGROUPS, TRANSITIONS, TransDef, transDef } from '../core/transitions';
import { Icon } from '../ui/icons';

const TW = 160, TH = 90;

/* two sample pictures used when the clips have no thumbnails (warm sunset, cool mountains) */
let samples: [HTMLCanvasElement, HTMLCanvasElement] | null = null;
function sampleImages(): [HTMLCanvasElement, HTMLCanvasElement] {
  if (samples) return samples;
  const mk = (f: (x: CanvasRenderingContext2D) => void) => { const c = document.createElement('canvas'); c.width = TW; c.height = TH; f(c.getContext('2d')!); return c; };
  const a = mk((x) => {
    const g = x.createLinearGradient(0, 0, 0, TH); g.addColorStop(0, '#ff8a3d'); g.addColorStop(0.6, '#ffcf6e'); g.addColorStop(1, '#7a3b16');
    x.fillStyle = g; x.fillRect(0, 0, TW, TH);
    x.fillStyle = '#fff4c2'; x.beginPath(); x.arc(TW * 0.62, TH * 0.55, 15, 0, Math.PI * 2); x.fill();
    x.fillStyle = '#4a1f0c'; x.fillRect(0, TH * 0.7, TW, TH * 0.3);
    x.fillStyle = '#2b1206'; x.fillRect(22, TH * 0.3, 5, TH * 0.45); x.beginPath(); x.arc(25, TH * 0.3, 14, 0, Math.PI * 2); x.fill();
    x.fillStyle = 'rgba(255,255,255,.95)'; x.font = '700 22px Poppins, sans-serif'; x.fillText('A', 8, 24);
  });
  const b = mk((x) => {
    const g = x.createLinearGradient(0, 0, 0, TH); g.addColorStop(0, '#1b3a8a'); g.addColorStop(1, '#58c4dd');
    x.fillStyle = g; x.fillRect(0, 0, TW, TH);
    x.fillStyle = '#e9f6ff'; x.beginPath(); x.moveTo(20, TH); x.lineTo(70, 30); x.lineTo(120, TH); x.fill();
    x.fillStyle = '#123a52'; x.beginPath(); x.moveTo(70, TH); x.lineTo(115, 45); x.lineTo(TW + 10, TH); x.fill();
    x.fillStyle = 'rgba(255,255,255,.95)'; x.font = '700 22px Poppins, sans-serif'; x.fillText('B', TW - 22, 24);
  });
  return (samples = [a, b]);
}

const LS_FAV = 'vedit.favTrans', LS_RECENT = 'vedit.recentTrans';
const readList = (k: string): string[] => { try { return JSON.parse(Api.getLS(k) || '[]'); } catch { return []; } };

/** one tile: draws the transition on a small canvas */
@Component({
  selector: 've-trans-tile',
  imports: [Icon],
  template: `
  <button type="button" class="tile" [class.on]="on()" (click)="pick.emit()" (pointerenter)="play()" (pointerleave)="stop()" (focus)="play()" (blur)="stop()"
          [attr.aria-label]="def().name" [attr.aria-pressed]="on()" [title]="def().name + ' — ' + def().desc">
    <canvas #cv [width]="W" [height]="H"></canvas>
    @if (def().seamless) { <b class="sl" title="Seamless: both clips keep moving">∞</b> }
    @if (fav()) { <b class="fv" title="Favourite">★</b> }
    <span class="nm">{{ def().name }}</span>
  </button>`,
  styles: [`
    .tile{display:flex;flex-direction:column;gap:4px;padding:0;background:transparent;border:0;position:relative;width:100%;cursor:pointer}
    canvas{width:100%;aspect-ratio:16/9;border-radius:7px;border:2px solid transparent;background:#000;display:block}
    .tile:hover canvas{border-color:var(--line2)}
    .tile.on canvas{border-color:var(--ac);box-shadow:0 0 0 2px var(--acbg)}
    .nm{font-size:11px;color:var(--ink2);text-align:center;line-height:1.2}
    .tile.on .nm{color:var(--ac2);font-weight:600}
    .sl,.fv{position:absolute;top:4px;font-size:11px;line-height:16px;min-width:16px;text-align:center;border-radius:8px;background:rgba(0,0,0,.6);color:#fff}
    .sl{left:4px}.fv{right:4px;color:#ffd54a}
  `],
})
export class TransTile implements AfterViewInit, OnDestroy {
  readonly W = TW; readonly H = TH;
  def = input.required<TransDef>();
  on = input(false);
  fav = input(false);
  dur = input(1);
  imgs = input<[CanvasImageSource | null, CanvasImageSource | null]>([null, null]);
  pick = output<void>();
  private cv = viewChild.required<ElementRef<HTMLCanvasElement>>('cv');
  private raf = 0;
  private redraw = effect(() => { this.def(); this.imgs(); this.still(); });

  ngAfterViewInit() { this.still(); }
  ngOnDestroy() { cancelAnimationFrame(this.raf); }

  private frame(p: number) {
    const c = this.cv()?.nativeElement; if (!c) return;
    const x = c.getContext('2d')!;
    const [sa, sb] = sampleImages();
    const [ia, ib] = this.imgs();
    x.save(); x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.filter = 'none'; x.globalCompositeOperation = 'source-over';
    x.fillStyle = '#000'; x.fillRect(0, 0, TW, TH);
    this.def().draw(x, ia ?? sa, ib ?? sb, p, TW, TH);
    x.restore();
  }
  /** the still shows the middle of the transition, where its look is clearest */
  still() { cancelAnimationFrame(this.raf); this.raf = 0; this.frame(0.45); }
  play() {
    cancelAnimationFrame(this.raf);
    const len = Math.max(0.3, this.dur()) * 1000, hold = 350, t0 = performance.now();
    const step = () => {
      const t = (performance.now() - t0) % (len + hold * 2);
      this.frame(Math.min(1, Math.max(0, (t - hold) / len)));
      this.raf = requestAnimationFrame(step);
    };
    this.raf = requestAnimationFrame(step);
  }
  stop() { this.still(); }
}

/** pictures of the selected clip and the clip before it, for the tiles */
export function clipPictures(store: Store, c: Clip | undefined): Promise<[CanvasImageSource | null, CanvasImageSource | null]> {
  if (!c) return Promise.resolve([null, null]);
  const d = store.doc();
  const a = prevOf({ ...c, transitionIn: c.transitionIn ?? { kind: 'cross', duration: 1 } }, d.clips);
  const load = (cl: Clip | null | undefined) => new Promise<CanvasImageSource | null>((res) => {
    const m = cl ? store.media(cl.mediaId) : undefined;
    if (!m?.thumb) return res(null);
    const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = Api.toUrl(m.thumb);
  });
  return Promise.all([load(a), load(c)]);
}

/** Picker used by the panel (full list) and the quick menu (8 tiles). */
@Component({
  selector: 've-trans-picker',
  imports: [TransTile, Icon],
  template: `
  @if (!quick()) {
    <div class="search"><ve-icon name="search" [size]="14" /><input type="search" placeholder="Search transitions" [value]="q()" (input)="q.set($any($event.target).value)" aria-label="Search transitions" /></div>
  }
  <div class="len">
    <span class="mute small">Length</span>
    <input type="range" min="0.2" max="3" step="0.1" [value]="dur()" (input)="setDur(+$any($event.target).value)" aria-label="Transition length" />
    <span class="small v">{{ dur().toFixed(1) }} s</span>
  </div>
  @if (!quick()) {
    <label class="mine" title="Off: two sample pictures (A and B) that show each transition clearly. On: the selected clip and the clip before it."><input type="checkbox" [checked]="mine()" (change)="setMine($any($event.target).checked)" /> Preview with my clips</label>
  }
  @if (cur(); as c) {
    <div class="now"><span>Now: <b>{{ c.name }}</b> · {{ clip()?.transitionIn?.duration?.toFixed(1) }} s</span>
      <button type="button" class="sm" (click)="toggleFav(c.id)" [title]="isFav(c.id) ? 'Remove from favourites' : 'Add to favourites'">{{ isFav(c.id) ? '★' : '☆' }}</button>
      <button type="button" class="sm" (click)="apply(null)">Remove</button></div>
  }
  @for (g of groups(); track g.name) {
    @if (!quick()) { <div class="gh">{{ g.name }}</div> }
    <div class="grid" [class.q]="quick()">
      @for (t of g.items; track t.id) {
        <ve-trans-tile [def]="t" [on]="cur()?.id === t.id" [fav]="isFav(t.id)" [dur]="dur()" [imgs]="imgs()" (pick)="apply(t.id)" (contextmenu)="$event.preventDefault(); toggleFav(t.id)" />
      }
    </div>
  }
  @if (!groups().length) { <p class="mute small">No transition matches “{{ q() }}”.</p> }
  <div class="row">
    <button type="button" class="sm" [disabled]="!clip()?.transitionIn" (click)="applyAll()" title="Put this transition between every two clips that touch">Use between every clip</button>
    @if (quick()) { <button type="button" class="sm" (click)="more.emit()">More transitions…</button> }
  </div>
  @if (!quick()) { <p class="mute small">Hover a tile to play it. Right-click a tile (or ☆) to keep it in Favourites. ∞ = seamless: both clips keep moving.</p> }`,
  styles: [`
    :host{display:block}
    .search{display:flex;align-items:center;gap:6px;background:var(--bg2);border:1px solid var(--line);border-radius:8px;padding:0 8px;margin-bottom:8px;color:var(--mute)}
    .search input{flex:1;border:0;background:transparent;padding:6px 0;color:var(--ink);outline:none}
    .len{display:grid;grid-template-columns:auto 1fr auto;gap:8px;align-items:center;margin-bottom:8px}
    .v{min-width:34px;text-align:right}
    .mine{display:flex;align-items:center;gap:6px;font-size:12px;color:var(--ink2);margin-bottom:8px}
    .now{display:flex;align-items:center;gap:6px;font-size:12px;background:var(--acbg);border-radius:7px;padding:5px 8px;margin-bottom:8px}
    .now span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .gh{font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.06em;color:var(--mute);margin:10px 0 6px}
    .grid{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
    .grid.q{grid-template-columns:repeat(4,1fr)}
    .row{display:flex;gap:6px;margin-top:10px;flex-wrap:wrap}
  `],
})
export class TransPicker {
  store = inject(Store);
  quick = input(false);
  clipId = input<string | null>(null);
  more = output<void>();
  q = signal('');
  dur = signal(+(Api.getLS('vedit.transLen') || 1) || 1);
  favs = signal<string[]>(readList(LS_FAV));
  imgs = signal<[CanvasImageSource | null, CanvasImageSource | null]>([null, null]);

  clip = computed(() => { const id = this.clipId(); return id ? this.store.clip(id) : this.store.selectedClip(); });
  cur = computed(() => transDef(this.clip()?.transitionIn?.kind));

  mine = signal(Api.getLS('vedit.transMine') === '1');
  setMine(v: boolean) { this.mine.set(v); Api.setLS('vedit.transMine', v ? '1' : '0'); }
  private loadPics = effect(() => {
    const c = this.clip(); this.store.doc();
    if (!this.mine() || this.quick()) { this.imgs.set([null, null]); return; }
    void clipPictures(this.store, c).then((p) => this.imgs.set(p));
  });
  private syncLen = effect(() => { const t = this.clip()?.transitionIn; if (t) this.dur.set(t.duration); });

  groups = computed(() => {
    if (this.quick()) {
      const ids = [...new Set([...readList(LS_RECENT), ...QUICK])].slice(0, 8);
      return [{ name: 'Quick', items: ids.map((i) => transDef(i)!).filter(Boolean) }];
    }
    const q = this.q().trim().toLowerCase();
    const hit = (t: TransDef) => !q || (t.name + ' ' + t.group + ' ' + t.desc).toLowerCase().includes(q);
    const out: { name: string; items: TransDef[] }[] = [];
    const fav = this.favs().map((i) => transDef(i)).filter((t): t is TransDef => !!t && hit(t));
    if (fav.length) out.push({ name: 'Favourites', items: fav });
    for (const g of TGROUPS) {
      const items = TRANSITIONS.filter((t) => t.group === g && hit(t));
      if (items.length) out.push({ name: g, items });
    }
    return out;
  });

  isFav(id: string) { return this.favs().includes(id); }
  toggleFav(id: string) {
    const f = this.isFav(id) ? this.favs().filter((x) => x !== id) : [...this.favs(), id];
    this.favs.set(f); Api.setLS(LS_FAV, JSON.stringify(f));
  }
  setDur(v: number) {
    this.dur.set(v); Api.setLS('vedit.transLen', String(v));
    const c = this.clip();
    if (c?.transitionIn) this.store.setClip(c.id, { transitionIn: { ...c.transitionIn, duration: v } });
  }
  apply(kind: string | null) {
    const c = this.clip();
    if (!c) { this.store.notify('Select a clip on the timeline first. The transition plays at its start.'); return; }
    this.store.setClip(c.id, { transitionIn: kind ? { kind, duration: this.dur() } : null });
    if (kind) {
      const r = [kind, ...readList(LS_RECENT).filter((x) => x !== kind)].slice(0, 4);
      Api.setLS(LS_RECENT, JSON.stringify(r));
      if (!prevOf({ ...c, transitionIn: { kind, duration: 1 } }, this.store.doc().clips)) {
        this.store.notify('No clip ends where this one starts, so it comes in from black (or over the track below).');
      }
    }
  }
  applyAll() {
    const t = this.clip()?.transitionIn; if (!t) return;
    let n = 0;
    this.store.update((d) => {
      for (const tr of d.tracks.filter((x) => x.kind === 'video')) {
        const cs = d.clips.filter((c) => c.track === tr.id && !c.pip).sort((a, b) => a.start - b.start);
        cs.forEach((c, i) => { if (i > 0 && Math.abs(cs[i - 1].start + cs[i - 1].length - c.start) < 0.06) { c.transitionIn = { ...t }; n++; } });
      }
    });
    this.store.notify(n ? `Transition put between ${n + 1} clips` : 'No clips touch each other yet');
  }
}
