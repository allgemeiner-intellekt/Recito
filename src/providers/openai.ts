import type { TTSProvider, ProviderConfig, Voice } from '@shared/types';
import { ApiError, withTimeoutSignal } from '@shared/api-error';
import { synthesizeSpeech } from './openai-compatible';
import { getRealtimeSession, pcm16ToWav } from './openai-realtime';

const voices = (ids: string[]): Voice[] =>
  ids.map((id) => ({ id, name: id[0].toUpperCase() + id.slice(1) }));
const REALTIME_VOICES = voices([
  'marin',
  'cedar',
  'alloy',
  'ash',
  'ballad',
  'coral',
  'echo',
  'sage',
  'shimmer',
  'verse',
]);
const LEGACY_VOICES = voices(['alloy', 'echo', 'fable', 'onyx', 'nova', 'shimmer']);
const RETIRED: Record<string, string> = { fable: 'ballad', onyx: 'ash', nova: 'coral' };

function isLegacy(config: ProviderConfig): boolean {
  const url = config.baseUrl?.trim();
  if (!url) return false;
  try {
    return new URL(url).hostname !== 'api.openai.com';
  } catch {
    return false;
  }
}

export const openaiProvider: TTSProvider = {
  id: 'openai',
  name: 'OpenAI',
  listVoices: async (config) => (isLegacy(config) ? LEGACY_VOICES : REALTIME_VOICES),
  resolveVoiceId: (id, config) => (isLegacy(config) ? id : (RETIRED[id] ?? id)),
  async synthesize(text, voice, config, options) {
    if (isLegacy(config)) {
      return {
        audioData: await synthesizeSpeech(
          config.baseUrl!,
          'tts-1',
          text,
          voice,
          config,
          options,
          false,
        ),
        format: 'mp3',
      };
    }
    const pcm = await getRealtimeSession({
      configId: config.id,
      apiKey: config.apiKey,
      voice: RETIRED[voice.id] ?? voice.id,
      speed: options?.speed ?? 1,
    }).speak(text, withTimeoutSignal(options?.signal, 30_000));
    if (!pcm.length)
      throw new ApiError('OpenAI returned no audio for this passage.', 0, 'openai', true);
    return { audioData: pcm16ToWav(pcm), format: 'wav' };
  },
};
