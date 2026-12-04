/**
 * Tamil script → Tanglish (Tamil in English letters, the way people type it: "kannae kalaimaanae").
 * Plain rules, no AI: a consonant's sound depends on where it stands (start of word, between vowels,
 * doubled, after a nasal), as in everyday spelling.
 */
const V: Record<string, string> = {
  'அ': 'a', 'ஆ': 'aa', 'இ': 'i', 'ஈ': 'ee', 'உ': 'u', 'ஊ': 'oo', 'எ': 'e', 'ஏ': 'ae', 'ஐ': 'ai', 'ஒ': 'o', 'ஓ': 'o', 'ஔ': 'au',
};
const SIGN: Record<string, string> = {
  'ா': 'aa', 'ி': 'i', 'ீ': 'ee', 'ு': 'u', 'ூ': 'oo', 'ெ': 'e', 'ே': 'ae', 'ை': 'ai', 'ொ': 'o', 'ோ': 'o', 'ௌ': 'au',
};
const PULLI = '்';
/** plain sound of each consonant; the hard ones change with their place (see sound()) */
const C: Record<string, string> = {
  'க': 'k', 'ங': 'ng', 'ச': 's', 'ஞ': 'nj', 'ட': 't', 'ண': 'n', 'த': 'th', 'ந': 'n', 'ப': 'p', 'ம': 'm',
  'ய': 'y', 'ர': 'r', 'ல': 'l', 'வ': 'v', 'ழ': 'zh', 'ள': 'l', 'ற': 'r', 'ன': 'n',
  'ஜ': 'j', 'ஷ': 'sh', 'ஸ': 's', 'ஹ': 'h', 'ஶ': 'sh',
};

interface Syl { c: string | null; v: string | null; dead: boolean } // consonant, vowel sound, ends in pulli

function syllables(word: string): Syl[] | null {
  const out: Syl[] = [];
  const ch = [...word];
  for (let i = 0; i < ch.length; i++) {
    const x = ch[i];
    if (V[x]) { out.push({ c: null, v: V[x], dead: false }); continue; }
    if (x === 'ஃ') { out.push({ c: 'ஃ', v: null, dead: true }); continue; }
    if (C[x]) {
      const n = ch[i + 1];
      if (n === PULLI) { out.push({ c: x, v: null, dead: true }); i++; }
      else if (n && SIGN[n]) { out.push({ c: x, v: SIGN[n], dead: false }); i++; }
      else out.push({ c: x, v: 'a', dead: false });
      continue;
    }
    return null; // not Tamil: leave the word as it is
  }
  return out;
}

function sound(s: Syl[], i: number): string {
  const c = s[i].c!;
  if (c === 'ஃ') return 'h';
  const prev = s[i - 1], next = s[i + 1];
  const first = i === 0;
  const afterSame = prev && prev.dead && prev.c === c; // doubled (க்க)
  const afterVowel = prev && !prev.dead;
  const afterNasal = prev && prev.dead && ['ங', 'ஞ', 'ண', 'ந', 'ம', 'ன'].includes(prev.c ?? '');
  // first of a doubled pair (க்க, ட்ட, ப்ப…): the hard sound
  if (s[i].dead && next?.c === c) return ({ 'க': 'k', 'ச': '', 'ட': 't', 'த': 't', 'ப': 'p', 'ற': 't' } as Record<string, string>)[c] ?? C[c];
  // ங்க → ng, ஞ்ச → nj
  if (s[i].dead && c === 'ங' && next?.c === 'க') return 'n';
  if (s[i].dead && c === 'ஞ' && next?.c === 'ச') return 'n';
  switch (c) {
    case 'க': return first || afterSame ? 'k' : afterNasal ? 'g' : afterVowel ? 'g' : 'k';
    case 'ச': return afterSame ? 'ch' : afterNasal ? 'j' : first ? 's' : afterVowel ? 's' : 'ch';
    case 'ட': return afterSame ? 't' : afterNasal || afterVowel ? 'd' : 't';
    case 'த': return afterSame ? 'th' : afterNasal || (afterVowel && !first) ? 'dh' : 'th';
    case 'ப': return afterSame ? 'p' : afterNasal || (afterVowel && !first) ? 'b' : 'p';
    case 'ற': {
      // ற்ற → tr (காற்று kaatru), ன்ற → ndr (என்று endru)
      if (afterSame) return 'r';
      if (s[i].dead && next?.c === 'ற') return 't';
      if (prev?.dead && prev.c === 'ன') return 'dr';
      return 'r';
    }
    case 'ன': return s[i].dead && next?.c === 'ற' ? 'n' : 'n';
    default: return C[c];
  }
}

/** One word to Tanglish; words that are not Tamil come back unchanged. */
export function tanglishWord(word: string): string {
  const s = syllables(word);
  if (!s) return word;
  let out = '';
  s.forEach((x, i) => {
    if (x.c) out += sound(s, i);
    if (x.v) {
      // a final short "a" after a consonant is often written "a"; an "ae" at the end reads better as "ae"
      out += x.v;
    }
  });
  return out;
}

/** A whole lyric line. Keeps spaces, the | line break and *accent* stars. */
export function tanglish(text: string): string {
  return text.replace(/[஀-௿]+/g, (w) => tanglishWord(w));
}

/** true when a line has Tamil letters in it */
export const hasTamil = (s: string) => /[஀-௿]/.test(s);
