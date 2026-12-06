import type { AppSettings, PlaybackState, ProviderConfig } from './types';

export const DEFAULT_SETTINGS: AppSettings = {
  activeProviderGroup: null,
  activeVoiceId: null,
  theme: 'system',
  ink: 'blue',
  highlightStyle: 'marker',
  followAlong: true,
  playerPosition: 'rail-right',
  playerOffset: 160,
  tuckWhilePlaying: true,
  iconClick: 'popup',
  playback: { defaultSpeed: 1, defaultVolume: 1, skipReferences: false },
  onboardingComplete: false,
};

export const INITIAL_PLAYBACK_STATE: PlaybackState = {
  status: 'idle',
  currentChunkIndex: 0,
  totalChunks: 0,
  chunkProgress: 0,
  currentTime: 0,
  duration: 0,
  speed: 1,
  volume: 1,
};

export const SPEED_PRESETS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
export const PROGRESS_REPORT_INTERVAL_MS = 100;
export const LOOKAHEAD_BUFFER_SIZE = 2;

export const PROVIDER_LIST = [
  {
    id: 'openai',
    name: 'OpenAI',
    description: 'Realtime voices via gpt-realtime-2.1-mini',
    website: 'https://platform.openai.com/api-keys',
    speedRange: { min: 0.5, max: 1.5 },
  },
  {
    id: 'mimo',
    name: 'Xiaomi Mimo',
    description: 'Built-in MiMo voices and synthesis',
    website: 'https://platform.xiaomimimo.com',
    speedRange: null,
  },
  {
    id: 'custom',
    name: 'Custom (OpenAI-compatible)',
    description: 'Any OpenAI-compatible TTS endpoint',
    website: '',
    speedRange: { min: 0.5, max: 2 },
  },
] as const;

export const getProviderMeta = (id: string | null | undefined) =>
  PROVIDER_LIST.find((p) => p.id === id);
export const isSupportedProvider = (id: string) => Boolean(getProviderMeta(id));
export const getProviderSpeedRange = (id: string | null) => getProviderMeta(id)?.speedRange ?? null;
export const clampProviderSpeed = (id: string | null | undefined, speed: number) => {
  const r = getProviderSpeedRange(id ?? null);
  return r ? Math.max(r.min, Math.min(r.max, speed)) : 1;
};
export const formatSpeed = (s: number) => `${Math.round(s * 100) / 100}x`;

export const MIMO_BASE_URL = 'https://api.xiaomimimo.com/v1';
export const MIMO_MODEL = 'mimo-v2.5-tts';
const LEGACY_MIMO_MODEL = 'mimo-v2-tts';

export function isOfficialMimoEndpoint(baseUrl?: string): boolean {
  const v = baseUrl?.trim();
  if (!v) return true;
  try {
    const u = new URL(v);
    return (
      u.origin === 'https://api.xiaomimimo.com' &&
      u.pathname.replace(/\/+$/, '') === '/v1' &&
      !u.search &&
      !u.hash &&
      !u.username &&
      !u.password
    );
  } catch {
    return false;
  }
}

export function resolveMimoModel(config: Pick<ProviderConfig, 'baseUrl' | 'extraParams'>): string {
  const model =
    typeof config.extraParams?.model === 'string' ? config.extraParams.model.trim() : '';
  return isOfficialMimoEndpoint(config.baseUrl)
    ? !model || model === LEGACY_MIMO_MODEL
      ? MIMO_MODEL
      : model
    : model || LEGACY_MIMO_MODEL;
}

export function normalizeMimoConfig(config: ProviderConfig): ProviderConfig {
  if (config.providerId !== 'mimo') return config;
  const model = resolveMimoModel(config);
  return config.extraParams?.model === model
    ? config
    : { ...config, extraParams: { ...config.extraParams, model } };
}
