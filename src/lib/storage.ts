import { isSupportedProvider, normalizeMimoConfig } from './constants';
import type { ProviderConfig, AppSettings } from './types';
import { normalizeSettings } from './settings-model';

const PROVIDERS_KEY = 'ir-providers';
const SETTINGS_KEY = 'ir-settings';
const PROGRESS_PREFIX = 'ir-progress:';
const PROGRESS_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

interface ReadingProgress {
  url: string;
  chunkIndex: number;
  totalChunks: number;
  timestamp: number;
}

export const getProviderGroupKey = (c: ProviderConfig): string =>
  c.providerId === 'custom'
    ? `custom:${(c.baseUrl || '').trim().replace(/\/+$/, '')}`
    : c.providerId;

export async function getProviders(): Promise<ProviderConfig[]> {
  const providers: ProviderConfig[] =
    (await chrome.storage.local.get(PROVIDERS_KEY))[PROVIDERS_KEY] ?? [];
  const normalized = providers.map(normalizeMimoConfig);
  if (normalized.some((c, i) => c !== providers[i]))
    await chrome.storage.local.set({ [PROVIDERS_KEY]: normalized });
  return normalized;
}

export async function saveProvider(config: ProviderConfig): Promise<void> {
  const normalized = normalizeMimoConfig({
    ...config,
    name: config.name.trim(),
    apiKey: config.apiKey.trim(),
    baseUrl: config.baseUrl?.trim() || undefined,
  });
  const providers = await getProviders();
  const i = providers.findIndex((p) => p.id === normalized.id);
  if (i >= 0) providers[i] = normalized;
  else providers.push(normalized);
  await chrome.storage.local.set({ [PROVIDERS_KEY]: providers });
}

export async function deleteProvider(configId: string): Promise<void> {
  const providers = await getProviders();
  const target = providers.find((p) => p.id === configId);
  const remaining = providers.filter((p) => p.id !== configId);
  await chrome.storage.local.set({ [PROVIDERS_KEY]: remaining });
  if (!target) return;
  const settings = await getSettings();
  const group = getProviderGroupKey(target);
  if (
    settings.activeProviderGroup === group &&
    !remaining.some((p) => getProviderGroupKey(p) === group)
  ) {
    await saveSettings({ ...settings, activeProviderGroup: null, activeVoiceId: null });
  }
}

export async function getActiveProvider(): Promise<ProviderConfig | null> {
  const { activeProviderGroup } = await getSettings();
  if (!activeProviderGroup) return null;
  return (
    (await getProviders()).find(
      (p) => isSupportedProvider(p.providerId) && getProviderGroupKey(p) === activeProviderGroup,
    ) ?? null
  );
}

export async function setActiveProviderGroup(groupKey: string, voiceId?: string): Promise<void> {
  if (
    !(await getProviders()).some(
      (p) => isSupportedProvider(p.providerId) && getProviderGroupKey(p) === groupKey,
    )
  ) {
    throw new Error('Choose a supported provider in Settings.');
  }
  await saveSettings({
    ...(await getSettings()),
    activeProviderGroup: groupKey,
    ...(voiceId ? { activeVoiceId: voiceId } : {}),
  });
}

export async function getSettings(): Promise<AppSettings> {
  const stored = (await chrome.storage.local.get(SETTINGS_KEY))[SETTINGS_KEY];
  const legacyPosition = (await chrome.storage.local.get('ir-toolbar-position'))[
    'ir-toolbar-position'
  ];
  const raw = normalizeSettings(stored ?? {}, legacyPosition);
  if (raw.activeProviderId && !raw.activeProviderGroup) {
    const legacy = (await getProviders()).find((p) => p.id === raw.activeProviderId);
    if (legacy) raw.activeProviderGroup = getProviderGroupKey(legacy);
    delete raw.activeProviderId;
  }
  if (
    raw.activeProviderGroup &&
    !isSupportedProvider(raw.activeProviderGroup) &&
    !raw.activeProviderGroup.startsWith('custom:')
  ) {
    raw.activeProviderGroup = raw.activeVoiceId = null;
  }
  if (JSON.stringify(raw) !== JSON.stringify(stored))
    await chrome.storage.local.set({ [SETTINGS_KEY]: raw });
  return raw;
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  const toSave = normalizeSettings(settings);
  delete toSave.activeProviderId;
  await chrome.storage.local.set({ [SETTINGS_KEY]: toSave });
}

export const saveProgress = (p: ReadingProgress) =>
  chrome.storage.local.set({ [PROGRESS_PREFIX + p.url]: p });
export const clearProgress = (url: string) => chrome.storage.local.remove(PROGRESS_PREFIX + url);

export async function getProgress(url: string): Promise<ReadingProgress | null> {
  const key = PROGRESS_PREFIX + url;
  const data = (await chrome.storage.local.get(key))[key] as ReadingProgress | undefined;
  if (!data) return null;
  if (Date.now() - data.timestamp > PROGRESS_MAX_AGE_MS) {
    await chrome.storage.local.remove(key);
    return null;
  }
  return data;
}

export async function cleanOldProgress(): Promise<void> {
  const all = await chrome.storage.local.get(null);
  const expired = Object.keys(all).filter(
    (k) =>
      k.startsWith(PROGRESS_PREFIX) &&
      Date.now() - (all[k] as ReadingProgress).timestamp > PROGRESS_MAX_AGE_MS,
  );
  if (expired.length) await chrome.storage.local.remove(expired);
}

export const maskKey = (key: string) =>
  !key || key.length < 8 ? '••••••••' : '••••' + key.slice(-4);
export const generateId = () => crypto.randomUUID();
