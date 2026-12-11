import type { Thumb } from './thumb';
import type { Spot } from './spot';
import type { TextFx, TextHold } from './textfx';
import { Fx } from './effects';
import { Blend, PicTools } from './cutout';
import { Movable } from './motion';
export type Kind = 'video' | 'audio' | 'image';

export interface MediaItem {
  id: string;
  path: string;
  relPath?: string;
  name: string;
  kind: Kind;
  duration: number;
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
  size: number;
  thumb?: string;
  missing?: boolean;
}

export interface Effect {
  brightness: number; // -1..1
  contrast: number; // 0..3
  saturation: number; // 0..3
  blur: number; // 0..30
  grayscale: boolean;
  sepia: boolean;
  vignette: boolean;
  hue: number; // -180..180 degrees
  off?: boolean; // colour grade switched off (kept, not used)
}

/** a transition id from core/transitions.ts (transition out: fade, flash or dissolve) */
export type TransKind = string;
export interface Transition {
  kind: TransKind;
  duration: number;
  /** zoom-through / shape reveal / match cut: the spot and how it moves */
  spot?: Spot | null;
}

export interface Track {
  id: string;
  kind: 'video' | 'audio';
  name: string;
  muted: boolean;
  locked?: boolean; // nothing on it can be changed
}

export interface Clip extends Movable, PicTools {
  id: string;
  /** blend mode with what is below (on/off keeps the choice) */
  blend?: { mode: Blend; on?: boolean } | null;
  mediaId: string;
  track: string;
  start: number; // timeline seconds
  inPoint: number; // source seconds
  region: number; // length of the trimmed source region
  lead: number; // offset into the first loop cycle (after splitting a looped clip)
  length: number; // length on the timeline (>= region only when looping)
  loop: boolean;
  audioOn: boolean;
  volume: number; // 0..2
  fadeIn: number;
  fadeOut: number;
  transitionIn: Transition | null;
  transitionOut: Transition | null;
  effect: Effect;
  fit: Fit;
  speed: number; // 0.25..4 (source seconds per timeline second)
  zoom: number; // 1..3
  panX: number; // 0..1 (0.5 = centre)
  panY: number; // 0..1
  darkness: number; // 0..0.85
  pip: boolean; // picture-in-picture: placed in a box instead of filling the frame
  boxX: number; // box centre, 0..1 of the frame
  boxY: number;
  boxW: number; // box width, 0.05..1.5 of the frame width
  boxAr?: number; // box shape (width / height); 0 or missing = the picture's own shape
  volPts?: VolPoint[] | null; // volume points inside the clip (timeline seconds from clip start)
  /** plays backwards (sound too) */
  reverse?: boolean;
  /** one still frame (the frame at the in point) for the whole clip, no sound */
  freeze?: boolean;
  /** speed curve: [place in the clip 0..1, speed relative to the clip's speed]; the average is kept at 1 */
  curve?: [number, number][] | null;
  curveName?: string;
  /** sound clean-up and space (export; the player plays the plain sound) */
  denoise?: number; // 0..100
  echo?: { kind: 'room' | 'hall' | 'echo'; mix: number } | null; // mix 0..100
}
export interface VolPoint { t: number; v: number }
export type Fit = 'cover' | 'contain' | 'blur';

export interface Lyric {
  id: string;
  text: string;
  sub: string; // optional second line, e.g. English
  start: number | null;
  end: number | null; // null = until the next line starts
  y: number | null; // per-line position override (% of height)
  size: number | null; // per-line size override (%)
  color: string | null;
  words?: (number | null)[] | null; // tapped word times (W key)
  track?: string; // lyric track id (default: the first track)
  segStarts?: (number | null)[] | null; // start time of each '|' line; [0] is the row start
  segEnters?: (EnterAnim | '')[] | null; // enter animation per '|' line ('' = the style's)
  /** own look and animation (instead of its track's), e.g. for the chorus */
  style?: LyricStyle | null;
  /** own motion (keyframes, loop) instead of its track's */
  motion?: Movable | null;
}

/** A lyric track: its own position, look and animation; lines on different tracks can show together. */
export interface LyricTrack extends Movable { id: string; name: string; style: LyricStyle; locked?: boolean }

export type EnterAnim =
  | 'none' | 'fade' | 'up' | 'down' | 'left' | 'right' | 'zin' | 'zout' | 'blur' | 'bounce' | 'word' | 'wordup' | 'karaoke'
  | 'pop' | 'drop' | 'spin' | 'flip' | 'stretch' | 'shake' | 'glow' | 'wave' | 'scatter' | 'slam' | 'flicker' | 'wipe' | 'split' | 'elastic';
export type ExitAnim = 'none' | 'fade' | 'up' | 'down' | 'zoom' | 'blur'
  | 'pop' | 'drop' | 'spin' | 'scatter' | 'left' | 'right' | 'flicker' | 'wipe' | 'split';
/** ways in / out that move the text far from its place (export draws them on the whole frame) */
export const WIDE_ANIMS = new Set<string>(['left', 'right', 'bounce', 'pop', 'drop', 'spin', 'stretch', 'shake', 'wave', 'scatter', 'slam', 'split', 'elastic']);
export interface LyricStyle {
  font: string;
  subFont: string;
  size: number; // %
  subSize: number; // % of main size
  bold: boolean;
  italic: boolean;
  color: string;
  subColor: string;
  outlineColor: string;
  outlineWidth: number;
  shadow: number;
  lineSpacing: number; // %
  wordSpacing: number; // %
  letterSpacing: number;
  y: number; // % of height
  enter: EnterAnim;
  enterDur: number;
  exit: ExitAnim;
  exitDur: number;
  showSub: boolean;
  shadowColor: string;
  hiColor: string; // sung word colour (karaoke)
  glow: number; // 0..100 glow of sung words
  sx?: number; // width, % (100 = normal): stretch the text wider or narrower
  sy?: number; // height, %: taller or flatter
  smooth?: boolean; // karaoke: the sung colour sweeps across each word (instead of the whole word at once)
  x: number; // % of width, centre of the text
  box: string | null; // background box colour behind the text (titles)
  fill: 'solid' | 'gradient';
  color2: string; // second gradient colour
  gradDir: 'v' | 'h'; // top to bottom, or left to right
  accentColor: string; // colour of *starred* words
  line2Color: string | null; // colour of the second '|' line (null = same)
  /** text effects (dust, petals, water…): way in, way out, and a look while on screen */
  fxIn?: TextFx | null;
  fxOut?: TextFx | null;
  hold?: TextHold | null;
}

/** Delay and animation of one line of a multi-line title. */
export interface TitleSeg { delay: number; enter: EnterAnim | '' }

/** Text or sticker shown on the video for a time range (Titles row on the timeline). */
export interface Title extends Movable {
  id: string;
  kind: 'text' | 'sticker';
  text: string;
  start: number;
  end: number;
  style: LyricStyle;
  segs?: TitleSeg[] | null; // per '|' line: appear delay and animation
}

export interface Card {
  enabled: boolean;
  title: string;
  subtitle: string;
  duration: number;
  style: LyricStyle; // title look and animation
  subStyle: LyricStyle; // subtitle look and animation
  subDelay: number; // seconds after the title
  dim: number; // darkening behind the card, 0..0.9
}
export interface Cards {
  intro: Card;
  outro: Card;
}

export interface Short {
  id: string;
  name: string;
  start: number;
  end: number;
  bgMediaId: string | null;
}

export interface Project {
  version: number;
  name: string;
  aspect: Aspect;
  fps: number;
  globalFade: number;
  media: MediaItem[];
  tracks: Track[];
  clips: Clip[];
  lyrics: Lyric[];
  lyricTracks: LyricTrack[];
  cards: Cards;
  shorts: Short[];
  titles: Title[];
  customFonts: { name: string; path: string }[];
  /** bars or a wave that move with the music (off when null) */
  visualizer?: Visualizer | null;
  /** the Text row (titles and stickers) is locked */
  textLocked?: boolean;
  /** effects layer: effects over all the video for a stretch of time */
  fx?: Fx[];
  fxLocked?: boolean;
  /** timeline rows folded away for now (view only: they still play and export) */
  hidden?: string[];
  /** thumbnails (Thumbnail page); up to 3 versions for YouTube's Test & compare */
  thumbs?: Thumb[];
  /** the thumbnail shown as a still for the first seconds of the video (a clip on its own top track) */
  thumbIntro?: { on: boolean; sec: number; clipId: string | null; trackId: string | null } | null;
  /** saved timeline views (which rows are folded) */
  views?: { name: string; hidden: string[] }[];
  /** who made it (exported videos carry it); empty = the name in Settings */
  author?: string;
  /** markers with notes on the timeline (M) */
  markers?: Marker[];
  /** colour, gradient or pattern behind the clips (where no clip covers the frame) */
  background?: Background | null;
}
export interface Marker { id: string; t: number; note: string; color: string }
export interface Background {
  on: boolean;
  kind: 'color' | 'gradient' | 'pattern';
  color: string;
  color2: string;
  angle: number; // gradient direction, degrees
  pattern: 'dots' | 'stripes' | 'grid' | 'checks' | 'waves' | 'diamonds';
  scale: number; // pattern size, % (100 = normal)
}
export const defaultBackground = (): Background => ({ on: true, kind: 'gradient', color: '#1d1b2e', color2: '#5b2a86', angle: 135, pattern: 'dots', scale: 100 });

export type Aspect = '16:9' | '9:16' | '1:1' | '4:5';
/** width / height of a project shape */
export const ratioOf = (a: Aspect | string): number => (a === '9:16' ? 9 / 16 : a === '1:1' ? 1 : a === '4:5' ? 4 / 5 : 16 / 9);
export const ASPECTS: { v: Aspect; l: string; t: string }[] = [
  { v: '16:9', l: '16:9', t: 'Wide 16:9 (YouTube, TV, computer)' },
  { v: '9:16', l: '9:16', t: 'Tall 9:16 (Shorts, Reels, WhatsApp Status)' },
  { v: '1:1', l: '1:1', t: 'Square 1:1 (Instagram, Facebook posts)' },
  { v: '4:5', l: '4:5', t: 'Portrait 4:5 (Instagram feed)' },
];

export interface Visualizer {
  style: 'bars' | 'wave';
  color: string;
  x: number; y: number; // centre, % of the frame
  w: number; h: number; // % of the frame
  opacity: number;
  bars: number;
}
export const defaultVisualizer = (): Visualizer => ({ style: 'bars', color: '#ffd54a', x: 50, y: 88, w: 80, h: 14, opacity: 0.85, bars: 48 });

export type Corner = 'tl' | 'tr' | 'bl' | 'br';
export interface Branding {
  channelName: string;
  showChannel: boolean;
  logoPath: string;
  showLogo: boolean;
  corner: Corner;
  size: number; // % of frame height
  opacity: number; // 0..1
  x: number | null; // centre of the logo + name, % of width (null = use the corner)
  y: number | null;
  copyright: string;
  showCopyright: boolean;
  font: string;
}

export type Selection = { type: 'clip' | 'lyric' | 'short' | 'title' | 'brand' | 'card' | 'fx'; id: string } | null;


export const defaultEffect = (): Effect => ({ brightness: 0, contrast: 1, saturation: 1, blur: 0, grayscale: false, sepia: false, vignette: false, hue: 0 });

export const defaultLyricStyle = (): LyricStyle => ({
  font: 'Noto Sans Tamil', subFont: 'Inter', size: 100, subSize: 55, bold: true, italic: false,
  color: '#ffffff', subColor: '#d8cbff', outlineColor: '#000000', outlineWidth: 0, shadow: 30,
  lineSpacing: 145, wordSpacing: 100, letterSpacing: 0, y: 50,
  enter: 'fade', enterDur: 0.5, exit: 'fade', exitDur: 0.3, showSub: true,
  shadowColor: '#000000', hiColor: '#ffd54a', glow: 40, x: 50, box: null,
  fill: 'solid', color2: '#ffb347', gradDir: 'v', accentColor: '#ffd54a', line2Color: null,
});

export const defaultCardStyles = (): { style: LyricStyle; subStyle: LyricStyle } => ({
  style: { ...defaultLyricStyle(), font: 'Baloo Thambi 2', size: 150, y: 44, enter: 'zin', enterDur: 0.8, exit: 'fade', exitDur: 0.5, showSub: false, shadow: 50 },
  subStyle: { ...defaultLyricStyle(), font: 'Poppins', bold: false, size: 65, y: 60, enter: 'up', enterDur: 0.6, exit: 'fade', exitDur: 0.5, showSub: false, color: '#e6e6e6' },
});
const newCard = (title: string, duration: number): Card => ({ enabled: false, title, subtitle: '', duration, ...defaultCardStyles(), subDelay: 0.6, dim: 0.6 });

/** Style of a lyric line's track. */
/** The look a lyric line is drawn with: its own, or its track's. */
export function lineStyle(d: Project, l: Lyric): LyricStyle { return l.style ?? trackOf(d, l).style; }
/** The motion of a lyric line: its own, or its track's. */
export function lineMotion(d: Project, l: Lyric): Movable { return l.motion ?? trackOf(d, l); }

export function trackOf(d: Project, l: Lyric | string | null | undefined): LyricTrack {
  const id = typeof l === 'string' ? l : l?.track;
  return d.lyricTracks.find((t) => t.id === id) ?? d.lyricTracks[0];
}

export const defaultTitleStyle = (kind: 'text' | 'sticker'): LyricStyle => ({
  ...defaultLyricStyle(), font: kind === 'sticker' ? 'Noto Sans Tamil' : 'Poppins', size: kind === 'sticker' ? 160 : 90,
  shadow: kind === 'sticker' ? 20 : 40, y: kind === 'sticker' ? 30 : 80, enter: kind === 'sticker' ? 'bounce' : 'up', showSub: false,
});

/** Fills in fields that older project files do not have. */
export function migrateProject(d: Project): Project {
  const st = defaultLyricStyle();
  const old = (d as any).lyricStyle as Partial<LyricStyle> | undefined;
  d.lyricTracks = (d.lyricTracks?.length ? d.lyricTracks : [{ id: 'L1', name: 'Lyrics 1', style: { ...st, ...old } }])
    .map((t) => ({ ...t, style: { ...st, ...t.style } }));
  delete (d as any).lyricStyle;
  const cs = defaultCardStyles();
  for (const k of ['intro', 'outro'] as const) {
    const c = d.cards[k] as Partial<Card>;
    d.cards[k] = { ...newCard('', 4), ...c, style: { ...cs.style, ...c.style }, subStyle: { ...cs.subStyle, ...c.subStyle } } as Card;
  }
  d.titles = (d.titles ?? []).map((t) => ({ ...t, style: { ...defaultTitleStyle(t.kind), ...t.style } }));
  d.clips.forEach((c) => {
    c.lead ??= 0; c.speed ??= 1; c.zoom ??= 1; c.panX ??= 0.5; c.panY ??= 0.5; c.darkness ??= 0;
    c.pip ??= false; c.boxX ??= 0.5; c.boxY ??= 0.5; c.boxW ??= 0.4; c.volPts ??= null;
    c.effect = { ...defaultEffect(), ...c.effect };
    // transitions were renamed when the larger set came in
    if (c.transitionIn) c.transitionIn.kind = ({ fade: 'black', dissolve: 'cross' } as Record<string, string>)[c.transitionIn.kind] ?? c.transitionIn.kind;
  });
  d.lyrics.forEach((l) => { l.words ??= null; });
  return d;
}

export const defaultBranding = (): Branding => ({
  channelName: '', showChannel: true, logoPath: '', showLogo: true, corner: 'br', size: 7, opacity: 0.85,
  copyright: '', showCopyright: true, font: 'Inter', x: null, y: null,
});

export const newProject = (): Project => ({
  version: 1, name: 'Untitled', aspect: '16:9', fps: 30, globalFade: 0, media: [],
  tracks: [
    { id: 'V2', kind: 'video', name: 'Video 2', muted: false },
    { id: 'V1', kind: 'video', name: 'Video 1', muted: false },
    { id: 'A1', kind: 'audio', name: 'Audio 1', muted: false },
    { id: 'A2', kind: 'audio', name: 'Audio 2', muted: false },
  ],
  clips: [], lyrics: [], lyricTracks: [{ id: 'L1', name: 'Lyrics 1', style: defaultLyricStyle() }],
  cards: { intro: newCard('', 4), outro: newCard('Thanks for watching', 5) },
  shorts: [], titles: [], customFonts: [],
});

export const uid = (): string =>
  (globalThis.crypto && 'randomUUID' in globalThis.crypto ? globalThis.crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36)).slice(0, 12);

/** Every text style in a project: lyric tracks, titles and cards (to load their fonts). */
export const projectStyles = (d: Project): LyricStyle[] => [
  ...d.lyricTracks.map((t) => t.style), ...d.titles.map((t) => t.style),
  d.cards.intro.style, d.cards.intro.subStyle, d.cards.outro.style, d.cards.outro.subStyle,
];

/** Volume multiplier from a clip's volume points at `local` seconds from its start. */
export function envelopeAt(pts: VolPoint[] | null | undefined, local: number): number {
  if (!pts?.length) return 1;
  const p = [...pts].sort((a, b) => a.t - b.t);
  if (local <= p[0].t) return p[0].v;
  for (let i = 1; i < p.length; i++) {
    if (local <= p[i].t) { const a = p[i - 1], b = p[i], q = (local - a.t) / Math.max(1e-6, b.t - a.t); return a.v + (b.v - a.v) * q; }
  }
  return p[p.length - 1].v;
}
