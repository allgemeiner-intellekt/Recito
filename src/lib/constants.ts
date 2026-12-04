import type { AppSettings, ThemeMode } from './types';

export const DEFAULT_SETTINGS: AppSettings = {
  activeProviderGroup: null,
  activeVoiceId: null,
  theme: 'system' as ThemeMode,
  ink: 'blue',
  highlightStyle: 'marker',
  followAlong: true,
  playerPosition: 'rail-right',
  playerOffset: 160,
  tuckWhilePlaying: true,
  iconClick: 'popup',
  playback: {
    defaultSpeed: 1.0,
    defaultVolume: 1.0,
    skipReferences: false,
  },
  onboardingComplete: false,
};

export const SPEED_PRESETS = [0.5, 0.75, 1.0, 1.25, 1.5, 1.75, 2.0];

interface SpeedRange {
  min: number;
  max: number;
}

export const PROVIDER_SPEED_RANGES: Record<string, SpeedRange | null> = {
  // Realtime API accepts 0.25–1.5 for session.audio.output.speed.
  openai: { min: 0.5, max: 1.5 },
  mimo: null,
  custom: { min: 0.5, max: 2.0 },
};

export function getProviderSpeedRange(providerId: string | null): SpeedRange | null {
  if (!providerId) return null;
  return PROVIDER_SPEED_RANGES[providerId] ?? null;
}

export function formatSpeed(s: number): string {
  return `${Math.round(s * 100) / 100}x`;
}

export const PROGRESS_REPORT_INTERVAL_MS = 100;
/** Chunks synthesized ahead of the one playing. */
export const LOOKAHEAD_BUFFER_SIZE = 2;
