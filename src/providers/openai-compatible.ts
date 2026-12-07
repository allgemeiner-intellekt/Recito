import type { ProviderConfig, SynthesisOptions, TTSProvider, Voice } from '@shared/types';
import { ApiError, fetchOk } from '@shared/api-error';

export function buildOpenAICompatibleUrl(baseUrl: string, path: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  const versioned = /\/v1$/i.test(trimmed) ? trimmed : `${trimmed}/v1`;
  return `${versioned}${path.startsWith('/') ? path : `/${path}`}`;
}

export async function synthesizeSpeech(
  baseUrl: string,
  model: string,
  text: string,
  voice: Voice,
  config: ProviderConfig,
  options: SynthesisOptions | undefined,
  checkAudioType: boolean,
): Promise<ArrayBuffer> {
  const response = await fetchOk(
    buildOpenAICompatibleUrl(baseUrl, '/audio/speech'),
    {
      method: 'POST',
      signal: options?.signal,
      headers: { Authorization: `Bearer ${config.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        input: text,
        voice: voice.id,
        response_format: 'mp3',
        speed: options?.speed ?? 1.0,
      }),
    },
    config.providerId,
  );
  const contentType = response.headers.get('content-type') ?? '';
  if (
    checkAudioType &&
    !contentType.includes('audio/') &&
    !contentType.includes('application/octet-stream')
  ) {
    throw new ApiError(
      `Unexpected response type: ${contentType || 'unknown'}`,
      response.status,
      config.providerId,
      false,
    );
  }
  return response.arrayBuffer();
}

export const customProvider: TTSProvider = {
  id: 'custom',
  name: 'Custom (OpenAI-compatible)',

  async listVoices(config) {
    if (!config.baseUrl) return [];
    try {
      const res = await fetch(buildOpenAICompatibleUrl(config.baseUrl, '/audio/voices'), {
        headers: { Authorization: `Bearer ${config.apiKey}` },
      });
      if (!res.ok) return [];
      const data = await res.json();
      return (data.voices ?? []).map((v: { id: string; name?: string }) => ({
        id: v.id,
        name: v.name ?? v.id,
      }));
    } catch {
      return [];
    }
  },

  async synthesize(text, voice, config, options) {
    if (!config.baseUrl) throw new Error('Custom provider requires a baseUrl.');
    const model = (config.extraParams?.model as string) ?? 'tts-1';
    return {
      audioData: await synthesizeSpeech(config.baseUrl, model, text, voice, config, options, true),
      format: 'mp3',
    };
  },
};
