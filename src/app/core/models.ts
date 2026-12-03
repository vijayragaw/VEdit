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
}

export type TransKind = 'fade' | 'dissolve' | 'slide-left' | 'slide-right' | 'slide-up' | 'slide-down';
export interface Transition {
  kind: TransKind;
  duration: number;
}

export interface Track {
  id: string;
  kind: 'video' | 'audio';
  name: string;
  muted: boolean;
}

export interface Clip {
  id: string;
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
  fit: 'cover' | 'contain';
}

export interface Lyric {
  id: string;
  text: string;
  sub: string; // optional second line, e.g. English
  start: number | null;
  end: number | null; // null = until the next line starts
  y: number | null; // per-line position override (% of height)
  size: number | null; // per-line size override (%)
  color: string | null;
}

export type EnterAnim = 'none' | 'fade' | 'up' | 'down' | 'left' | 'right' | 'word';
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
  exit: 'none' | 'fade';
  exitDur: number;
  showSub: boolean;
}

export interface Card {
  enabled: boolean;
  title: string;
  subtitle: string;
  duration: number;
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
  aspect: '16:9' | '9:16';
  fps: number;
  globalFade: number;
  media: MediaItem[];
  tracks: Track[];
  clips: Clip[];
  lyrics: Lyric[];
  lyricStyle: LyricStyle;
  cards: Cards;
  shorts: Short[];
  customFonts: { name: string; path: string }[];
}

export type Corner = 'tl' | 'tr' | 'bl' | 'br';
export interface Branding {
  channelName: string;
  showChannel: boolean;
  logoPath: string;
  showLogo: boolean;
  corner: Corner;
  size: number; // % of frame height
  opacity: number; // 0..1
  copyright: string;
  showCopyright: boolean;
  font: string;
}

export type Selection = { type: 'clip' | 'lyric' | 'short'; id: string } | null;

export const TAMIL_FONTS = [
  'Noto Sans Tamil', 'Noto Serif Tamil', 'Hind Madurai', 'Mukta Malar', 'Catamaran', 'Baloo Thambi 2',
  'Anek Tamil', 'Arima Madurai', 'Pavanam', 'Kavivanar', 'Tiro Tamil', 'Meera Inimai',
];
export const ENGLISH_FONTS = ['Inter', 'Poppins', 'Montserrat', 'Playfair Display'];

export const defaultEffect = (): Effect => ({ brightness: 0, contrast: 1, saturation: 1, blur: 0, grayscale: false, sepia: false, vignette: false });

export const defaultLyricStyle = (): LyricStyle => ({
  font: 'Noto Sans Tamil', subFont: 'Inter', size: 100, subSize: 55, bold: true, italic: false,
  color: '#ffffff', subColor: '#d8cbff', outlineColor: '#000000', outlineWidth: 0, shadow: 30,
  lineSpacing: 145, wordSpacing: 100, letterSpacing: 0, y: 50,
  enter: 'fade', enterDur: 0.5, exit: 'fade', exitDur: 0.3, showSub: true,
});

export const defaultBranding = (): Branding => ({
  channelName: '', showChannel: true, logoPath: '', showLogo: true, corner: 'br', size: 7, opacity: 0.85,
  copyright: '', showCopyright: true, font: 'Inter',
});

export const newProject = (): Project => ({
  version: 1, name: 'Untitled', aspect: '16:9', fps: 30, globalFade: 0, media: [],
  tracks: [
    { id: 'V2', kind: 'video', name: 'Video 2', muted: false },
    { id: 'V1', kind: 'video', name: 'Video 1', muted: false },
    { id: 'A1', kind: 'audio', name: 'Audio 1', muted: false },
    { id: 'A2', kind: 'audio', name: 'Audio 2', muted: false },
  ],
  clips: [], lyrics: [], lyricStyle: defaultLyricStyle(),
  cards: {
    intro: { enabled: false, title: '', subtitle: '', duration: 4 },
    outro: { enabled: false, title: 'Thanks for watching', subtitle: '', duration: 5 },
  },
  shorts: [], customFonts: [],
});

export const uid = (): string =>
  (globalThis.crypto && 'randomUUID' in globalThis.crypto ? globalThis.crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36)).slice(0, 12);
