import { isSupportedProvider, PROVIDER_LIST } from '@shared/constants';
import type { ProviderConfig, TTSProvider, Voice } from '@shared/types';
import { openaiProvider } from './openai';
import { customProvider } from './openai-compatible';
import { mimoProvider } from './mimo';

export { PROVIDER_LIST };

const providerMap: Record<string, TTSProvider> = {
  openai: openaiProvider,
  mimo: mimoProvider,
  custom: customProvider,
};

export function getProvider(providerId: string): TTSProvider {
  const provider = providerMap[providerId];
  if (!isSupportedProvider(providerId) || !provider) {
    throw new Error(
      `Provider "${providerId}" is no longer supported. Select MiMo, OpenAI, or configure a compatible service as Custom in Settings.`,
    );
  }
  return provider;
}

const voiceCache = new Map<string, { voices: Voice[]; expires: number }>();
const voiceKey = (c: ProviderConfig) =>
  JSON.stringify([c.id, c.providerId, c.baseUrl ?? '', c.extraParams ?? null]);

export const getCachedVoices = (c: ProviderConfig) => {
  const e = voiceCache.get(voiceKey(c));
  return e && Date.now() < e.expires ? e.voices : null;
};

export const setCachedVoices = (c: ProviderConfig, voices: Voice[]) =>
  voiceCache.set(voiceKey(c), { voices, expires: Date.now() + 300_000 });

export const invalidateVoiceCache = (configId?: string) => {
  if (!configId) return voiceCache.clear();
  for (const k of voiceCache.keys()) if (k.startsWith(`["${configId}"`)) voiceCache.delete(k);
};
