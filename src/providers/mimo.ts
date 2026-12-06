import type { TTSProvider, ProviderConfig, Voice } from '@shared/types';
import { base64ToBytes } from '@shared/base64';
import { ApiError, fetchOk } from '@shared/api-error';
import {
  MIMO_BASE_URL,
  MIMO_MODEL,
  isOfficialMimoEndpoint,
  resolveMimoModel,
} from '@shared/constants';

const MIMO_VOICES: Voice[] = [
  ['mimo_default', 'MiMo Default (depends on deployment cluster)'],
  ['冰糖', '冰糖 (Bingtang)', 'zh'],
  ['茉莉', '茉莉 (Moli)', 'zh'],
  ['苏打', '苏打 (Suda)', 'zh'],
  ['白桦', '白桦 (Baihua)', 'zh'],
  ['Mia', 'Mia', 'en'],
  ['Chloe', 'Chloe', 'en'],
  ['Milo', 'Milo', 'en'],
  ['Dean', 'Dean', 'en'],
].map(([id, name, language]) => ({ id, name, ...(language ? { language } : {}) }));

function voicesFor(config: ProviderConfig): Voice[] {
  if (isOfficialMimoEndpoint(config.baseUrl) && resolveMimoModel(config) !== MIMO_MODEL) {
    throw new ApiError(
      'Select the supported MiMo v2.5 model in Settings > Providers.',
      400,
      'mimo',
      false,
    );
  }
  return MIMO_VOICES;
}

export const mimoProvider: TTSProvider = {
  id: 'mimo',
  name: 'Xiaomi Mimo',
  listVoices: async (config) => voicesFor(config),
  async synthesize(text, voice, config, options) {
    if (!voicesFor(config).some((v) => v.id === voice.id)) {
      throw new ApiError(
        'This MiMo voice is no longer listed. Choose a voice in Settings > Voices before playing.',
        400,
        'mimo',
        false,
      );
    }
    const baseUrl = (config.baseUrl?.trim() || MIMO_BASE_URL).replace(/\/+$/, '');
    const res = await fetchOk(
      `${baseUrl}/chat/completions`,
      {
        method: 'POST',
        signal: options?.signal,
        headers: { 'api-key': config.apiKey.trim(), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: resolveMimoModel(config),
          modalities: ['text', 'audio'],
          audio: { voice: voice.id, format: 'mp3' },
          thinking: { type: 'disabled' },
          messages: [
            { role: 'user', content: 'Read the following text aloud.' },
            { role: 'assistant', content: text },
          ],
        }),
      },
      'mimo',
    );
    let json: { choices?: Array<{ message?: { audio?: { data?: string } } }> };
    try {
      json = await res.json();
    } catch {
      throw new ApiError('Failed to parse Mimo response as JSON.', 0, 'mimo', true);
    }
    const data = json.choices?.[0]?.message?.audio?.data;
    if (!data)
      throw new ApiError(
        'Mimo response missing audio data at choices[0].message.audio.data.',
        0,
        'mimo',
        true,
      );
    return { audioData: base64ToBytes(data).buffer as ArrayBuffer, format: 'mp3' };
  },
};
