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
}

export type TransKind = 'fade' | 'flash' | 'dissolve' | 'slide-left' | 'slide-right' | 'slide-up' | 'slide-down';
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
  fit: Fit;
  speed: number; // 0.25..4 (source seconds per timeline second)
  zoom: number; // 1..3
  panX: number; // 0..1 (0.5 = centre)
  panY: number; // 0..1
  darkness: number; // 0..0.85
}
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
}

export type EnterAnim =
  | 'none' | 'fade' | 'up' | 'down' | 'left' | 'right' | 'zin' | 'zout' | 'blur' | 'bounce' | 'word' | 'wordup' | 'karaoke';
export type ExitAnim = 'none' | 'fade' | 'up' | 'down' | 'zoom' | 'blur';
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
  x: number; // % of width, centre of the text
  box: string | null; // background box colour behind the text (titles)
}

/** Text or sticker shown on the video for a time range (Titles row on the timeline). */
export interface Title {
  id: string;
  kind: 'text' | 'sticker';
  text: string;
  start: number;
  end: number;
  style: LyricStyle;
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
  titles: Title[];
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

export type Selection = { type: 'clip' | 'lyric' | 'short' | 'title'; id: string } | null;


export const defaultEffect = (): Effect => ({ brightness: 0, contrast: 1, saturation: 1, blur: 0, grayscale: false, sepia: false, vignette: false, hue: 0 });

export const defaultLyricStyle = (): LyricStyle => ({
  font: 'Noto Sans Tamil', subFont: 'Inter', size: 100, subSize: 55, bold: true, italic: false,
  color: '#ffffff', subColor: '#d8cbff', outlineColor: '#000000', outlineWidth: 0, shadow: 30,
  lineSpacing: 145, wordSpacing: 100, letterSpacing: 0, y: 50,
  enter: 'fade', enterDur: 0.5, exit: 'fade', exitDur: 0.3, showSub: true,
  shadowColor: '#000000', hiColor: '#ffd54a', glow: 40, x: 50, box: null,
});

export const defaultTitleStyle = (kind: 'text' | 'sticker'): LyricStyle => ({
  ...defaultLyricStyle(), font: kind === 'sticker' ? 'Noto Sans Tamil' : 'Poppins', size: kind === 'sticker' ? 160 : 90,
  shadow: kind === 'sticker' ? 20 : 40, y: kind === 'sticker' ? 30 : 80, enter: kind === 'sticker' ? 'bounce' : 'up', showSub: false,
});

/** Fills in fields that older project files do not have. */
export function migrateProject(d: Project): Project {
  const st = defaultLyricStyle();
  d.lyricStyle = { ...st, ...d.lyricStyle };
  d.titles = (d.titles ?? []).map((t) => ({ ...t, style: { ...defaultTitleStyle(t.kind), ...t.style } }));
  d.clips.forEach((c) => {
    c.lead ??= 0; c.speed ??= 1; c.zoom ??= 1; c.panX ??= 0.5; c.panY ??= 0.5; c.darkness ??= 0;
    c.effect = { ...defaultEffect(), ...c.effect };
  });
  d.lyrics.forEach((l) => { l.words ??= null; });
  return d;
}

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
  shorts: [], titles: [], customFonts: [],
});

export const uid = (): string =>
  (globalThis.crypto && 'randomUUID' in globalThis.crypto ? globalThis.crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36)).slice(0, 12);
