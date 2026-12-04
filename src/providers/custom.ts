import type { TTSProvider, ProviderConfig, Voice, SynthesisResult, SynthesisOptions } from '@shared/types';
import { buildOpenAICompatibleUrl, synthesizeSpeech } from './openai-compatible';

export const customProvider: TTSProvider = {
  id: 'custom',
  name: 'Custom (OpenAI-compatible)',

  async listVoices(config: ProviderConfig): Promise<Voice[]> {
    if (!config.baseUrl) return [];
    try {
      const response = await fetch(buildOpenAICompatibleUrl(config.baseUrl, '/audio/voices'), {
        headers: { 'Authorization': `Bearer ${config.apiKey}` },
      });
      if (!response.ok) return [];
      const data = await response.json();
      return (data.voices ?? []).map((v: { id: string; name?: string }) => ({
        id: v.id,
        name: v.name ?? v.id,
      }));
    } catch {
      return [];
    }
  },

  async synthesize(
    text: string,
    voice: Voice,
    config: ProviderConfig,
    options?: SynthesisOptions,
  ): Promise<SynthesisResult> {
    if (!config.baseUrl) {
      throw new Error('Custom provider requires a baseUrl.');
    }
    const model = (config.extraParams?.model as string) ?? 'tts-1';
    const audioData = await synthesizeSpeech(config.baseUrl, model, text, voice, config, options, true);
    return { audioData, format: 'mp3' };
  },
};
