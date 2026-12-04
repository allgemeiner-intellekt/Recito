import { isSupportedProvider } from '@shared/provider-support';
import type { TTSProvider } from '@shared/types';
import { openaiProvider } from './openai';
import { customProvider } from './custom';
import { mimoProvider } from './mimo';

interface ProviderMeta {
  id: string;
  name: string;
  description: string;
  website: string;
}

const providerMap: Record<string, TTSProvider> = {
  openai: openaiProvider,
  mimo: mimoProvider,
  custom: customProvider,
};

export function getProvider(providerId: string): TTSProvider {
  const provider = providerMap[providerId];
  if (!isSupportedProvider(providerId) || !provider) {
    throw new Error(`Provider "${providerId}" is no longer supported. Select MiMo, OpenAI, or configure a compatible service as Custom in Settings.`);
  }
  return provider;
}

export const PROVIDER_LIST: ProviderMeta[] = [
  {
    id: 'openai',
    name: 'OpenAI',
    description: 'Realtime voices via gpt-realtime-2.1-mini',
    website: 'https://platform.openai.com/api-keys',
  },
  {
    id: 'mimo',
    name: 'Xiaomi Mimo',
    description: 'Built-in MiMo voices and synthesis',
    website: 'https://platform.xiaomimimo.com',
  },
  {
    id: 'custom',
    name: 'Custom (OpenAI-compatible)',
    description: 'Any OpenAI-compatible TTS endpoint',
    website: '',
  },
];
