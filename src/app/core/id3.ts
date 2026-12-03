/** Reads lyrics stored in an MP3's ID3v2 tag: USLT (plain text) and SYLT (lyrics with times). */
export interface TagLyrics { text: string | null; sync: { t: number; s: string }[] | null }

export function readId3Lyrics(b: Uint8Array): TagLyrics | null {
  if (b.length < 10 || b[0] !== 0x49 || b[1] !== 0x44 || b[2] !== 0x33) return null;
  const ver = b[3];
  const ss = (a: Uint8Array, o: number) => (a[o] << 21) | (a[o + 1] << 14) | (a[o + 2] << 7) | a[o + 3];
  const end = Math.min(10 + ss(b, 6), b.length);
  let o = 10;
  if (b[5] & 0x40) o += ver === 4 ? ss(b, o) : ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) + 4;
  const dec = (enc: number, a: Uint8Array) => {
    const lbl = ['iso-8859-1', 'utf-16', 'utf-16be', 'utf-8'][enc] || 'utf-8';
    try { return new TextDecoder(lbl).decode(a); } catch { return ''; }
  };
  const wide = (enc: number) => enc === 1 || enc === 2;
  const skipZ = (a: Uint8Array, i: number, enc: number) => {
    if (wide(enc)) { while (i + 1 < a.length && !(a[i] === 0 && a[i + 1] === 0)) i += 2; return i + 2; }
    while (i < a.length && a[i] !== 0) i++;
    return i + 1;
  };
  let text: string | null = null, sync: { t: number; s: string }[] | null = null;
  const v22 = ver === 2, idl = v22 ? 3 : 4, hl = v22 ? 6 : 10;
  while (o + hl <= end) {
    const id = String.fromCharCode(...b.slice(o, o + idl));
    if (!/^[A-Z0-9]+$/.test(id)) break;
    const sz = v22 ? (b[o + 3] << 16) | (b[o + 4] << 8) | b[o + 5] : ver === 4 ? ss(b, o + 4) : (b[o + 4] << 24) | (b[o + 5] << 16) | (b[o + 6] << 8) | b[o + 7];
    const d = b.slice(o + hl, o + hl + sz);
    o += hl + sz;
    if (sz <= 0) continue;
    if (id === 'USLT' || id === 'ULT') {
      const enc = d[0];
      const t = dec(enc, d.slice(skipZ(d, 4, enc))).replace(/\u0000/g, '');
      if (t.trim() && (!text || t.length > text.length)) text = t;
    }
    if (id === 'SYLT' || id === 'SLT') {
      const enc = d[0], fmt = d[4];
      let i = skipZ(d, 6, enc);
      const out: { t: number; s: string }[] = [];
      while (i < d.length) {
        let j = i;
        if (wide(enc)) { while (j + 1 < d.length && !(d[j] === 0 && d[j + 1] === 0)) j += 2; } else { while (j < d.length && d[j] !== 0) j++; }
        const tx = dec(enc, d.slice(i, j));
        j += wide(enc) ? 2 : 1;
        if (j + 4 > d.length) break;
        const ts = ((d[j] << 24) | (d[j + 1] << 16) | (d[j + 2] << 8) | d[j + 3]) >>> 0;
        i = j + 4;
        if (fmt === 2) out.push({ t: ts / 1000, s: tx.replace(/[\r\n]/g, '').trim() });
      }
      if (out.length) sync = out;
    }
  }
  return { text, sync };
}
