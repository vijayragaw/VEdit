/**
 * Position and size of whatever is selected on the player (text, sticker, lyric track, card text,
 * logo, picture-in-picture clip), in % of the frame. Used by the player handles and arrow keys.
 */
import { Injectable, inject } from '@angular/core';
import { Store } from './store';
import { Engine } from './engine';
import { LyricStyle, defaultCardStyles, defaultLyricStyle, defaultTitleStyle, trackOf, lineStyle } from './models';

export interface Place { x: number; y: number; size: number; sx?: number; sy?: number }

@Injectable({ providedIn: 'root' })
export class Transform {
  private store = inject(Store);
  private engine = inject(Engine);

  /** True when the selection is something that can be moved on the player. */
  movable(): boolean {
    const s = this.store.selection();
    if (s && this.store.lockedName(s.type, s.id)) return false; // on a locked track
    return this.get() != null;
  }

  private cardStyle(id: string): { key: 'intro' | 'outro'; which: 'style' | 'subStyle'; st: LyricStyle } | null {
    const [k, w] = id.split(':');
    if (k !== 'intro' && k !== 'outro') return null;
    const card = this.store.doc().cards[k];
    return { key: k, which: w === 's' ? 'subStyle' : 'style', st: w === 's' ? card.subStyle : card.style };
  }

  get(): Place | null {
    const s = this.store.selection(), d = this.store.doc();
    if (!s) return null;
    switch (s.type) {
      case 'title': { const t = d.titles.find((x) => x.id === s.id); return t ? { x: t.style.x, y: t.style.y, size: t.style.size, sx: t.style.sx ?? 100, sy: t.style.sy ?? 100 } : null; }
      case 'lyric': { const l = d.lyrics.find((x) => x.id === s.id); if (!l) return null; const st = lineStyle(d, l); return { x: st.x, y: st.y, size: st.size, sx: st.sx ?? 100, sy: st.sy ?? 100 }; }
      case 'card': { const c = this.cardStyle(s.id); return c ? { x: c.st.x, y: c.st.y, size: c.st.size, sx: c.st.sx ?? 100, sy: c.st.sy ?? 100 } : null; }
      case 'brand': {
        const b = this.store.branding();
        if (b.x != null && b.y != null) return { x: b.x, y: b.y, size: b.size };
        const h = this.engine.hits.find((x) => x.type === 'brand');
        const [W, H] = this.engine.size();
        return h ? { x: ((h.x + h.w / 2) / W) * 100, y: ((h.y + h.h / 2) / H) * 100, size: b.size } : { x: 85, y: 88, size: b.size };
      }
      case 'clip': { const c = this.store.clip(s.id); return c?.pip ? { x: c.boxX * 100, y: c.boxY * 100, size: c.boxW * 100 } : null; }
      default: return null;
    }
  }

  set(p: Partial<Place>) {
    const s = this.store.selection();
    if (!s) return;
    const cl = (v: number, a: number, b: number) => +Math.min(b, Math.max(a, v)).toFixed(1);
    const pos = (q: Partial<Place>) => {
      const o: Partial<LyricStyle> = {};
      if (q.x != null) o.x = cl(q.x, 2, 98);
      if (q.y != null) o.y = cl(q.y, 2, 98);
      if (q.size != null) o.size = cl(q.size, 20, 600);
      if (q.sx != null) o.sx = cl(q.sx, 20, 400);
      if (q.sy != null) o.sy = cl(q.sy, 20, 400);
      return o;
    };
    switch (s.type) {
      case 'title': this.store.setTitleStyle(s.id, pos(p)); break;
      case 'lyric': { const l = this.store.doc().lyrics.find((x) => x.id === s.id); if (l?.style) this.store.setLineStyle(l.id, pos(p)); else if (l) this.store.setTrackStyle(trackOf(this.store.doc(), l).id, pos(p)); break; }
      case 'card': {
        const c = this.cardStyle(s.id);
        if (c) this.store.update((d) => { Object.assign(d.cards[c.key][c.which], pos(p)); }, 'cardpos' + s.id);
        break;
      }
      case 'brand': {
        const cur = this.get()!;
        this.store.setBranding({ x: cl(p.x ?? cur.x, 2, 98), y: cl(p.y ?? cur.y, 2, 98), ...(p.size != null ? { size: cl(p.size, 2, 60) } : {}) });
        break;
      }
      case 'clip': {
        const patch: Record<string, number> = {};
        if (p.x != null) patch['boxX'] = cl(p.x, -20, 120) / 100;
        if (p.y != null) patch['boxY'] = cl(p.y, -20, 120) / 100;
        if (p.size != null) patch['boxW'] = cl(p.size, 5, 150) / 100;
        this.store.setClip(s.id, patch, 'box');
        break;
      }
    }
  }

  nudge(dx: number, dy: number) {
    const p = this.get();
    if (p) this.set({ x: p.x + dx, y: p.y + dy });
  }

  /** Back to the default place and size. */
  reset() {
    const s = this.store.selection();
    if (!s) return;
    switch (s.type) {
      case 'title': { const t = this.store.selectedTitle(); if (t) { const def = defaultTitleStyle(t.kind); this.store.setTitleStyle(s.id, { x: 50, y: def.y, size: def.size, sx: 100, sy: 100 }); } break; }
      case 'lyric': { const def = defaultLyricStyle(); this.set({ x: 50, y: def.y, size: def.size, sx: 100, sy: 100 }); break; }
      case 'card': { const c = this.cardStyle(s.id); if (c) { const def = defaultCardStyles()[c.which]; this.set({ x: def.x, y: def.y, size: def.size, sx: 100, sy: 100 }); } break; }
      case 'brand': this.store.setBranding({ x: null, y: null, size: 7 }); break;
      case 'clip': this.store.setPip(s.id, false); break;
    }
  }
}
