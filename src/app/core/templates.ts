/**
 * Templates: looks you keep to use again in any project — text looks, title designs, colour grades,
 * effects (one or a pack), motion, cut outs and transitions. They are kept in V Edit's own folder,
 * so they stay when V Edit is updated, and can be saved to a file and loaded on another computer.
 */
import { Injectable, inject, signal } from '@angular/core';
import { Api } from './tauri';
import { Store } from './store';
import { Dialogs } from '../ui/dialog';
import { Clip, Effect, LyricStyle, Title, Transition, lineMotion, trackOf, uid } from './models';
import { Movable } from './motion';
import { Fx } from './effects';
import { PicTools } from './cutout';
import type { Thumb } from './thumb';

export type TplKind = 'text' | 'title' | 'grade' | 'fx' | 'motion' | 'cutout' | 'transition' | 'thumb';
export const TPL_KINDS: { k: TplKind; name: string; many: string }[] = [
  { k: 'text', name: 'Text look', many: 'Text looks' },
  { k: 'title', name: 'Title design', many: 'Title designs' },
  { k: 'grade', name: 'Colour grade', many: 'Colour grades' },
  { k: 'fx', name: 'Effect', many: 'Effects' },
  { k: 'motion', name: 'Motion', many: 'Motion' },
  { k: 'cutout', name: 'Cut out', many: 'Cut outs' },
  { k: 'transition', name: 'Transition', many: 'Transitions' },
  { k: 'thumb', name: 'Thumbnail design', many: 'Thumbnail designs' },
];
export const kindName = (k: TplKind) => TPL_KINDS.find((x) => x.k === k)?.name ?? k;

export interface TplData {
  style?: LyricStyle; // text, title
  text?: string; titleKind?: 'text' | 'sticker'; segs?: Title['segs']; // title
  grade?: { effect: Effect; darkness: number };
  fx?: Omit<Fx, 'id'>[]; // times from the first one's start
  motion?: Movable;
  cut?: PicTools & { blend?: Clip['blend'] };
  trans?: Transition;
  thumb?: Thumb;
}
export interface Template { id: string; kind: TplKind; name: string; fav?: boolean; at: number; data: TplData }

const LS = 'vedit.templates';
const OLD_STYLES = 'vedit.stylePresets';

@Injectable({ providedIn: 'root' })
export class Templates {
  private store = inject(Store);
  private dialogs = inject(Dialogs);
  readonly list = signal<Template[]>([]);
  /** a tile being dragged onto the timeline or the player */
  readonly drag = signal<{ t: Template; x: number; y: number } | null>(null);
  /** the player says what is under a point (set by the player) */
  pickAt: ((x: number, y: number) => { type: string; id: string } | null) | null = null;
  private loaded = false;

  async load() {
    if (this.loaded) return;
    this.loaded = true;
    let list: Template[] = [];
    try { list = JSON.parse((await Api.templatesRead()) || '[]'); } catch { list = []; }
    // My styles from 2.1 become text-look templates (once)
    try {
      const old = JSON.parse(Api.getLS(OLD_STYLES) || '[]') as { name: string; style: LyricStyle }[];
      if (old.length) {
        for (const o of old) if (!list.some((t) => t.kind === 'text' && t.name === o.name)) list.push({ id: uid(), kind: 'text', name: o.name, at: Date.now(), data: { style: o.style } });
        Api.setLS(OLD_STYLES, '[]');
        await Api.templatesWrite(JSON.stringify(list));
      }
    } catch { /* nothing to move */ }
    this.list.set(list);
  }
  private async save(list: Template[]) {
    this.list.set(list);
    try { await Api.templatesWrite(JSON.stringify(list)); } catch (e) { this.store.notify('Templates could not be saved: ' + (e instanceof Error ? e.message : e), 'error'); }
  }
  of(kinds: TplKind[], q = ''): Template[] {
    const s = q.trim().toLowerCase();
    return this.list().filter((t) => kinds.includes(t.kind) && (!s || t.name.toLowerCase().includes(s) || kindName(t.kind).toLowerCase().includes(s)))
      .sort((a, b) => (b.fav ? 1 : 0) - (a.fav ? 1 : 0) || b.at - a.at);
  }

  /* ------------------------------ what can be saved from the selection ------------------------------ */
  /** kinds the current selection can be saved as */
  canSave(): TplKind[] {
    const s = this.store.selection(), d = this.store.doc();
    if (!s) return [];
    if (s.type === 'title') return ['title', 'text', 'motion'];
    if (s.type === 'lyric') return ['text', 'motion'];
    if (s.type === 'fx') return ['fx'];
    if (s.type === 'clip') {
      const c = this.store.clip(s.id), m = c && this.store.media(c.mediaId);
      if (!c || m?.kind === 'audio') return [];
      const out: TplKind[] = ['grade', 'motion', 'cutout'];
      if (c.transitionIn) out.push('transition');
      return out;
    }
    void d;
    return [];
  }
  /** Reads the look of the selection for a template of this kind. */
  capture(kind: TplKind): TplData | null {
    const s = this.store.selection(), d = this.store.doc();
    if (!s) return null;
    const clone = <T>(x: T) => structuredClone(x);
    if (s.type === 'title') {
      const t = d.titles.find((x) => x.id === s.id); if (!t) return null;
      if (kind === 'title') return { style: clone(t.style), text: t.text, titleKind: t.kind, segs: clone(t.segs ?? null), motion: clone({ keys: t.keys ?? null, animIn: t.animIn ?? null, animOut: t.animOut ?? null, animLoop: t.animLoop ?? null }) };
      if (kind === 'text') return { style: clone(t.style) };
      if (kind === 'motion') return { motion: clone({ keys: t.keys ?? null, animIn: t.animIn ?? null, animOut: t.animOut ?? null, animLoop: t.animLoop ?? null }) };
    }
    if (s.type === 'lyric') {
      const l = d.lyrics.find((x) => x.id === s.id); if (!l) return null;
      if (kind === 'text') return { style: clone(l.style ?? trackOf(d, l).style) };
      if (kind === 'motion') return { motion: clone(lineMotion(d, l)) };
    }
    if (s.type === 'fx' && kind === 'fx') {
      const ids = new Set(this.store.picked().filter((p) => p.type === 'fx').map((p) => p.id));
      const fx = (d.fx ?? []).filter((f) => ids.has(f.id)).sort((a, b) => a.start - b.start);
      if (!fx.length) return null;
      const t0 = fx[0].start;
      return { fx: fx.map(({ id, ...f }) => { void id; return { ...clone(f), start: +(f.start - t0).toFixed(3), end: +(f.end - t0).toFixed(3) }; }) };
    }
    if (s.type === 'clip') {
      const c = this.store.clip(s.id); if (!c) return null;
      if (kind === 'grade') return { grade: { effect: clone(c.effect), darkness: c.darkness ?? 0 } };
      if (kind === 'motion') return { motion: clone({ keys: c.keys ?? null, animIn: c.animIn ?? null, animOut: c.animOut ?? null, animLoop: c.animLoop ?? null }) };
      if (kind === 'cutout') return { cut: clone({ crop: c.crop ?? null, rot: c.rot ?? 0, flipH: !!c.flipH, flipV: !!c.flipV, mask: c.mask ?? null, key: c.key ?? null, blend: c.blend ?? null }) };
      if (kind === 'transition' && c.transitionIn) return { trans: clone(c.transitionIn) };
    }
    return null;
  }
  /** "Save as template": asks for a name and keeps the look. */
  async saveFrom(kind: TplKind) {
    const data = this.capture(kind);
    if (!data) { this.store.notify('Select something with a ' + kindName(kind).toLowerCase() + ' first.', 'error'); return; }
    await this.load();
    const base = kind === 'title' ? (data.text ?? 'Title').split('|')[0].slice(0, 24) : kind === 'fx' && data.fx!.length > 1 ? 'Effect pack' : kindName(kind);
    const name = await this.dialogs.prompt('Save as template', `${kindName(kind)}: kept for every project. Find it under My templates.`, base + ' ' + (this.of([kind]).length + 1), 'Save');
    if (!name) return;
    await this.save([...this.list(), { id: uid(), kind, name, at: Date.now(), data }]);
    this.store.notify(`Template "${name}" saved`);
  }

  /* ------------------------------ applying ------------------------------ */
  /** Keeps a template made somewhere else (thumbnail designs). */
  async add(kind: TplKind, name: string, data: TplData) {
    await this.load();
    await this.save([...this.list(), { id: uid(), kind, name, at: Date.now(), data }]);
    this.store.notify(`Template "${name}" saved`);
  }
  /** Puts a template on the selection (title designs are added at the playhead). Returns false when it does not fit. */
  apply(t: Template, quiet = false): boolean {
    const st = this.store, s = st.selection(), d = st.doc(), x = t.data;
    const say = (m: string) => { if (!quiet) st.notify(m); };
    const fail = (m: string) => { st.notify(m, 'error'); return false; };
    switch (t.kind) {
      case 'title': {
        const id = st.addTitle(x.titleKind ?? 'text', x.text ?? 'Title');
        st.updateTitle(id, { style: structuredClone(x.style!), segs: structuredClone(x.segs ?? null), ...structuredClone(x.motion ?? {}) });
        st.showTitle.set(id);
        say(`"${t.name}" added at the playhead`);
        return true;
      }
      case 'text': {
        const { x: _x, y: _y, ...look } = x.style!; void _x; void _y; // keeps the place on screen
        if (s?.type === 'title') { st.setTitleStyle(s.id, look); say('Text look used'); return true; }
        if (s?.type === 'lyric') {
          const l = d.lyrics.find((q) => q.id === s.id); if (!l) return false;
          if (l.style) st.setLineStyle(l.id, look); else st.setTrackStyle(trackOf(d, l).id, look);
          say(l.style ? 'Text look used on this line' : 'Text look used on ' + trackOf(d, l).name);
          return true;
        }
        if (s?.type === 'card') {
          const [k, w] = s.id.split(':') as ['intro' | 'outro', string];
          if (k === 'intro' || k === 'outro') { st.update((dd) => { Object.assign(dd.cards[k][w === 's' ? 'subStyle' : 'style'], structuredClone(look)); }); say('Text look used on the card'); return true; }
        }
        return fail('Select a text or a lyric line first.');
      }
      case 'motion': {
        const m = structuredClone(x.motion ?? {});
        if (s?.type === 'clip') { st.setClip(s.id, m); say('Motion used'); return true; }
        if (s?.type === 'title') { st.updateTitle(s.id, m); say('Motion used'); return true; }
        if (s?.type === 'lyric') {
          const l = d.lyrics.find((q) => q.id === s.id); if (!l) return false;
          st.update((dd) => {
            const ll = dd.lyrics.find((q) => q.id === l.id)!;
            if (ll.motion) ll.motion = m; else Object.assign(trackOf(dd, ll), m);
          });
          say('Motion used'); return true;
        }
        return fail('Select a picture, clip, text or lyric line first.');
      }
      case 'grade': {
        const ids = st.picked().filter((p) => p.type === 'clip').map((p) => p.id);
        if (!ids.length) return fail('Select a video or picture first.');
        const n = st.setGrade(ids, x.grade!);
        say(n > 1 ? `Grade used on ${n} clips` : 'Grade used'); return n > 0;
      }
      case 'cutout': {
        if (s?.type !== 'clip') return fail('Select a video or picture first.');
        st.setClip(s.id, structuredClone(x.cut ?? {}) as never); say('Cut out used'); return true;
      }
      case 'transition': {
        if (s?.type !== 'clip') return fail('Select the clip the transition goes into.');
        st.setClip(s.id, { transitionIn: structuredClone(x.trans!) }); say('Transition used'); return true;
      }
      case 'thumb': return fail('Open the Thumbnail page and pick it under Designs.');
      case 'fx': {
        if (d.fxLocked) return fail('Effects is locked. Click its 🔒 to unlock it.');
        const t0 = s?.type === 'fx' ? (d.fx ?? []).find((f) => f.id === s.id)?.start ?? st.time() : st.time();
        const items = (x.fx ?? []).map((f) => ({ ...structuredClone(f), id: uid(), start: +(t0 + f.start).toFixed(2), end: +(t0 + f.end).toFixed(2) }));
        st.update((dd) => { dd.fx = [...(dd.fx ?? []), ...items]; });
        if (items.length) st.selection.set({ type: 'fx', id: items[items.length - 1].id });
        say(items.length > 1 ? `${items.length} effects added` : 'Effect added'); return true;
      }
    }
    return false;
  }
  /** Drop on something on the timeline or the player: pick it, then apply. */
  dropAt(t: Template, x: number, y: number) {
    const el = document.elementFromPoint(x, y) as HTMLElement | null;
    const pick = el?.closest('[data-pick]') as HTMLElement | null;
    let hit: { type: string; id: string } | null = null;
    if (pick) { const [type, id] = pick.dataset['pick']!.split(':'); hit = { type, id }; }
    else if (el?.tagName === 'CANVAS' && el.closest('ve-preview') && this.pickAt) hit = this.pickAt(x, y);
    if (!hit && t.kind !== 'title' && t.kind !== 'fx') return;
    if (hit) { this.store.clearMulti(); this.store.selection.set({ type: hit.type as 'clip', id: hit.id }); }
    this.apply(t);
  }

  /* ------------------------------ managing ------------------------------ */
  async rename(t: Template) {
    const name = await this.dialogs.prompt('Rename template', '', t.name, 'Rename');
    if (name) await this.save(this.list().map((x) => (x.id === t.id ? { ...x, name } : x)));
  }
  async updateFromSelection(t: Template) {
    const data = this.capture(t.kind);
    if (!data) { this.store.notify(`Select something with a ${kindName(t.kind).toLowerCase()} first: its look replaces the template's.`, 'error'); return; }
    if (!(await this.dialogs.confirm('Update "' + t.name + '"?', 'The template takes the look of what is selected now.', 'Update', false))) return;
    await this.save(this.list().map((x) => (x.id === t.id ? { ...x, data, at: Date.now() } : x)));
    this.store.notify(`"${t.name}" updated`);
  }
  async duplicate(t: Template) { await this.save([...this.list(), { ...structuredClone(t), id: uid(), name: t.name + ' copy', at: Date.now(), fav: false }]); }
  async toggleFav(t: Template) { await this.save(this.list().map((x) => (x.id === t.id ? { ...x, fav: !x.fav } : x))); }
  async remove(t: Template) {
    if (!(await this.dialogs.confirm('Delete "' + t.name + '"?', 'This template is removed from every project. Things you already used it on keep their look.', 'Delete template'))) return;
    await this.save(this.list().filter((x) => x.id !== t.id));
  }
  /** Saves all templates (or one kind) to a file, to back up or move to another computer. */
  async exportFile() {
    await this.load();
    if (!this.list().length) { this.store.notify('No templates yet.'); return; }
    const p = await Api.pickTextSave('V Edit templates', 'vtemplates');
    if (!p) return;
    await Api.writeText(p, JSON.stringify({ app: 'V Edit templates', version: 1, templates: this.list() }, null, 1));
    this.store.notify(`${this.list().length} template(s) saved to the file`);
  }
  async importFile() {
    await this.load();
    const f = await Api.pickTextOpen('vtemplates', 'V Edit templates');
    if (!f) return;
    try {
      const raw = JSON.parse(f.text);
      const got: Template[] = (Array.isArray(raw) ? raw : raw.templates ?? []).filter((t: Template) => t && TPL_KINDS.some((k) => k.k === t.kind) && t.data);
      const have = new Set(this.list().map((t) => t.kind + '|' + t.name + '|' + JSON.stringify(t.data)));
      const fresh = got.filter((t) => !have.has(t.kind + '|' + t.name + '|' + JSON.stringify(t.data))).map((t) => ({ ...t, id: uid(), at: t.at || Date.now() }));
      await this.save([...this.list(), ...fresh]);
      this.store.notify(fresh.length ? `${fresh.length} template(s) added` : 'You already have all the templates in that file.');
    } catch { this.store.notify('That file is not a V Edit templates file.', 'error'); }
  }
}
