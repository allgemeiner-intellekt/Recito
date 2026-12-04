import { DEFAULT_SETTINGS } from './constants';
import type { AppSettings, InkColor, ResolvedHighlightSettings } from './types';

export const INKS: Record<InkColor, string> = {
  blue: '#93c8f4', amber: '#f4b740', rose: '#f3a0a6', mint: '#8ed6b1',
};

/** Fields earlier versions stored; read only to migrate them. */
interface LegacySettings {
  themeColor?: unknown;
  highlight?: { wordEnabled?: boolean; autoScroll?: boolean };
  playback?: Partial<AppSettings['playback']> & { autoScrollEnabled?: boolean; bufferSize?: unknown };
}

/** Normalize stored settings and previous-version exports at the same boundary. */
export function normalizeSettings(
  value: Omit<Partial<AppSettings>, 'playback'> & LegacySettings,
  legacyPosition?: unknown,
): AppSettings {
  const rest = { ...value };
  delete rest.themeColor;
  delete rest.highlight;
  const legacy = { wordEnabled: true, autoScroll: true, ...value.highlight };
  const playback = { ...DEFAULT_SETTINGS.playback, ...value.playback };
  const ink = Object.prototype.hasOwnProperty.call(INKS, value.ink ?? '') ? value.ink! : 'blue';
  const highlightStyle = ['marker', 'underline', 'sentence'].includes(value.highlightStyle ?? '')
    ? value.highlightStyle! : legacy.wordEnabled ? 'marker' : 'sentence';
  const followAlong = typeof value.followAlong === 'boolean'
    ? value.followAlong : legacy.autoScroll !== false && playback.autoScrollEnabled !== false;
  return {
    ...DEFAULT_SETTINGS, ...rest, ink, highlightStyle, followAlong,
    theme: ['system', 'light', 'dark'].includes(value.theme ?? '') ? value.theme! : 'system',
    playerPosition: value.playerPosition === 'rail-left' || (!value.playerPosition && legacyPosition === 'bottom-left')
      ? 'rail-left' : 'rail-right',
    playerOffset: Number.isFinite(value.playerOffset) ? Math.max(0, value.playerOffset!) : 160,
    tuckWhilePlaying: typeof value.tuckWhilePlaying === 'boolean' ? value.tuckWhilePlaying : true,
    iconClick: value.iconClick === 'read' ? 'read' : 'popup',
    playback: {
      defaultSpeed: playback.defaultSpeed,
      defaultVolume: playback.defaultVolume,
      skipReferences: playback.skipReferences,
    },
  };
}

/** Highlight colours and behaviour for the page, derived from the ink and style settings. */
export function resolveHighlightSettings(settings: AppSettings): ResolvedHighlightSettings {
  const hex = INKS[settings.ink] ?? INKS.blue;
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return {
    style: settings.highlightStyle,
    wordColor: `rgba(${r}, ${g}, ${b}, 0.7)`,
    sentenceColor: `rgba(${r}, ${g}, ${b}, 0.2)`,
    wordEnabled: settings.highlightStyle !== 'sentence',
    sentenceEnabled: true,
    autoScroll: settings.followAlong,
  };
}
