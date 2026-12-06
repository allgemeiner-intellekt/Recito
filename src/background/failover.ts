import type { ProviderConfig, Voice } from '@shared/types';
import { ApiError } from '@shared/api-error';
import { getProviders, getProviderGroupKey } from '@shared/storage';
import { isSupportedProvider } from '@shared/constants';

export interface ConfigHealth {
  status: 'healthy' | 'cooldown' | 'failed';
  lastError?: { message: string; status: number; timestamp: number };
  cooldownUntil?: number;
  failCount: number;
}

export interface PlaybackSession {
  config: ProviderConfig;
  voice: Voice;
  providerId: string;
  generation: number;
}

const healthMap = new Map<string, ConfigHealth>();

function refresh(id: string): ConfigHealth {
  let h = healthMap.get(id);
  if (!h) healthMap.set(id, (h = { status: 'healthy', failCount: 0 }));
  if (h.status === 'cooldown' && h.cooldownUntil && Date.now() >= h.cooldownUntil) {
    Object.assign(h, { status: 'healthy', cooldownUntil: undefined, failCount: 0 });
  }
  return h;
}

export const getCooldownDuration = (e: ApiError) =>
  e.retryAfterMs ?? (e.status === 429 ? 60_000 : e.status === 403 ? 300_000 : 30_000);

export function markFailed(id: string, err: ApiError): void {
  const h = refresh(id);
  h.failCount++;
  h.lastError = { message: err.message, status: err.status, timestamp: Date.now() };
  h.status = err.status === 401 ? 'failed' : 'cooldown';
  h.cooldownUntil = err.status === 401 ? undefined : Date.now() + getCooldownDuration(err);
}

export const isHealthy = (id: string) => refresh(id).status === 'healthy';
export const getHealth = (id: string) => refresh(id);
export const clearHealth = (id: string) => void healthMap.delete(id);
export const resetAllHealth = () => healthMap.clear();
export function getAllHealth(): Record<string, ConfigHealth> {
  for (const id of healthMap.keys()) refresh(id);
  return Object.fromEntries(healthMap);
}

export async function getNextCandidate(
  session: PlaybackSession,
  failedId: string,
): Promise<ProviderConfig | null> {
  if (!isSupportedProvider(session.providerId)) return null;
  const group = getProviderGroupKey(session.config);
  return (
    (await getProviders()).find(
      (c) =>
        c.id !== failedId &&
        isSupportedProvider(c.providerId) &&
        getProviderGroupKey(c) === group &&
        isHealthy(c.id),
    ) ?? null
  );
}
