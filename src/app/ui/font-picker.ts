import { Component, ElementRef, HostListener, computed, inject, input, output, signal } from '@angular/core';
import { BUNDLED_FONTS, FONT_CATS, FontCat, FontInfo, WINDOWS_FONTS } from '../core/fonts';
import { Store } from '../core/store';
import { Api } from '../core/tauri';
import { basename } from '../core/pathutil';
import { Icon } from './icons';

const FAV_KEY = 'vedit.fontFavs';
const loadFavs = (): string[] => { try { return JSON.parse(Api.getLS(FAV_KEY) || '[]'); } catch { return []; } };
/** Favourites are shared by every picker in the window. */
const favs = signal<string[]>(loadFavs());

/**
 * Searchable font picker. Each row shows the font itself with a Tamil and English sample.
 * Star a font to keep it in Favourites (saved on this computer).
 */
@Component({
  selector: 've-font-picker',
  imports: [Icon],
  template: `
  <button class="cur" (click)="toggle()" [attr.aria-expanded]="open()" [attr.aria-label]="label() + ': ' + value()" type="button">
    <span class="nm" [style.fontFamily]="fam(value())">{{ value() }}</span>
    <span class="smp" [style.fontFamily]="fam(value())">{{ sample() }}</span>
    <span class="car">▾</span>
  </button>
  @if (open()) {
    <div class="pop" role="dialog" [attr.aria-label]="'Choose ' + label()">
      <div class="srch"><ve-icon name="search" [size]="14" />
        <input #q [value]="query()" (input)="query.set($any($event.target).value)" placeholder="Search fonts" aria-label="Search fonts" (keydown.escape)="open.set(false)" />
      </div>
      <div class="cats">
        <button type="button" [class.on]="cat() === 'Favourites'" (click)="cat.set('Favourites')"><ve-icon name="star" [size]="12" [fill]="true" /> Favourites</button>
        <button type="button" [class.on]="cat() === 'All'" (click)="cat.set('All')">All</button>
        @for (c of cats; track c) { <button type="button" [class.on]="cat() === c" (click)="cat.set(c)">{{ c }}</button> }
      </div>
      <div class="list">
        @for (f of list(); track f.family) {
          <div class="row" [class.sel]="f.family === value()" (click)="pick(f.family)" role="option" [attr.aria-selected]="f.family === value()">
            <div class="txt">
              <div class="fn">{{ f.family }} <span class="cat">{{ f.cat }}</span></div>
              <div class="pv" [style.fontFamily]="fam(f.family)">{{ f.cat === 'Tamil' || f.cat === 'Windows' || f.cat === 'Yours' ? 'தமிழ் பாடல் வரிகள் · ' : '' }}Song Lyrics 123</div>
            </div>
            <button type="button" class="fav" [class.on]="isFav(f.family)" (click)="star($event, f.family)" [attr.aria-label]="(isFav(f.family) ? 'Remove from' : 'Add to') + ' favourites'" title="Favourite">
              <ve-icon name="star" [size]="15" [fill]="isFav(f.family)" />
            </button>
          </div>
        } @empty {
          <p class="mute small empty">{{ cat() === 'Favourites' ? 'Click the star next to a font to keep it here.' : 'No font matches.' }}</p>
        }
      </div>
      <div class="foot">
        <button type="button" class="sm" (click)="addFont()"><ve-icon name="plus" [size]="13" /> Add font file (.ttf / .otf)</button>
        <span class="mute small">{{ total() }} fonts, all work offline</span>
      </div>
    </div>
  }`,
  styles: [`
    :host{display:block;position:relative;min-width:0}
    .cur{width:100%;display:flex;align-items:center;gap:8px;background:var(--bg0);text-align:left;padding:5px 8px}
    .cur .nm{flex:none;max-width:52%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px}
    .cur .smp{flex:1;overflow:hidden;white-space:nowrap;color:var(--mute);font-size:13px;text-overflow:ellipsis}
    .car{color:var(--mute);font-size:10px}
    .pop{position:absolute;z-index:40;right:0;top:calc(100% + 4px);width:300px;background:var(--bg2);border:1px solid var(--line2);border-radius:10px;box-shadow:0 14px 40px rgba(0,0,0,.55);display:flex;flex-direction:column;max-height:460px}
    .srch{display:flex;align-items:center;gap:6px;padding:8px;border-bottom:1px solid var(--line);color:var(--mute)}
    .srch input{flex:1;background:var(--bg0)}
    .cats{display:flex;flex-wrap:wrap;gap:4px;padding:6px 8px;border-bottom:1px solid var(--line)}
    .cats button{padding:2px 8px;font-size:11px;border-radius:99px;display:inline-flex;gap:4px;align-items:center}
    .list{overflow:auto;flex:1;padding:4px}
    .row{display:flex;align-items:center;gap:6px;padding:6px 8px;border-radius:7px;cursor:pointer}
    .row:hover{background:var(--bg3)}
    .row.sel{background:var(--acbg);outline:1px solid var(--ac)}
    .txt{flex:1;min-width:0}
    .fn{font-size:11px;color:var(--ink2)}.cat{color:var(--mute);margin-left:4px}
    .pv{font-size:19px;line-height:1.35;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .fav{background:transparent;border:0;color:var(--mute);padding:4px}
    .fav.on{color:#fbbf24}
    .foot{display:flex;align-items:center;gap:8px;justify-content:space-between;padding:7px 8px;border-top:1px solid var(--line)}
    .empty{padding:14px;text-align:center}
  `],
})
export class FontPicker {
  private store = inject(Store);
  private el = inject(ElementRef<HTMLElement>);
  value = input('Noto Sans Tamil');
  label = input('Font');
  sample = input('தமிழ் Aa');
  changed = output<string>();
  open = signal(false);
  query = signal('');
  cat = signal<'All' | 'Favourites' | FontCat>('All');
  cats = FONT_CATS;

  private all = computed<FontInfo[]>(() => [
    ...BUNDLED_FONTS, ...WINDOWS_FONTS,
    ...this.store.doc().customFonts.map((f) => ({ family: f.name, cat: 'Yours' as FontCat, bold: true })),
  ]);
  total = computed(() => this.all().length);
  list = computed(() => {
    const q = this.query().trim().toLowerCase(), c = this.cat(), fv = favs();
    return this.all().filter((f) =>
      (c === 'All' || (c === 'Favourites' ? fv.includes(f.family) : f.cat === c)) && (!q || f.family.toLowerCase().includes(q) || f.cat.toLowerCase().includes(q)));
  });

  fam(f: string) { return `"${f}","Nirmala UI",sans-serif`; }
  isFav(f: string) { return favs().includes(f); }
  toggle() {
    this.open.set(!this.open());
    if (this.open()) {
      if (this.cat() === 'Favourites' && !favs().length) this.cat.set('All');
      setTimeout(() => (this.el.nativeElement.querySelector('.srch input') as HTMLInputElement | null)?.focus());
      setTimeout(() => (this.el.nativeElement.querySelector('.row.sel') as HTMLElement | null)?.scrollIntoView({ block: 'center' }));
    }
  }
  pick(f: string) { this.changed.emit(f); this.open.set(false); }
  star(e: Event, f: string) {
    e.stopPropagation();
    const n = this.isFav(f) ? favs().filter((x) => x !== f) : [...favs(), f];
    favs.set(n);
    Api.setLS(FAV_KEY, JSON.stringify(n));
  }
  async addFont() {
    const p = await Api.pickFont();
    if (!p) return;
    const name = basename(p).replace(/\.[^.]+$/, '');
    try {
      const ff = new FontFace(name, `url(${Api.toUrl(p)})`);
      await ff.load();
      document.fonts.add(ff);
      this.store.update((d) => { if (!d.customFonts.some((f) => f.name === name)) d.customFonts.push({ name, path: p }); });
      this.store.notify('Font added: ' + name);
      this.pick(name);
    } catch { this.store.notify('That font file could not be loaded.', 'error'); }
  }
  @HostListener('document:pointerdown', ['$event']) outside(e: PointerEvent) {
    if (this.open() && !this.el.nativeElement.contains(e.target as Node)) this.open.set(false);
  }
}
