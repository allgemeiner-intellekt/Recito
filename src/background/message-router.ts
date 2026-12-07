import { MSG, type ExtensionMessage } from '@shared/messages';
import type { ProviderConfig } from '@shared/types';
import * as orch from './orchestrator';
import { getProvider } from '@providers/registry';
import { getProviders } from '@shared/storage';
import { ApiError } from '@shared/api-error';
import { getAllHealth, clearHealth, markFailed } from './failover';

const fire = (fn: () => Promise<unknown>) => {
  const p = fn();
  const attempt = orch.getCurrentAttempt();
  p.catch((e) => {
    if (orch.getCurrentAttempt() === attempt) orch.failPlayback(e);
  });
  return { ok: true };
};
const fwd = (msg: ExtensionMessage) => {
  const t = orch.getActiveTab();
  if (t) chrome.tabs.sendMessage(t, msg).catch(() => {});
  return { ok: true };
};

const handlers: Partial<Record<ExtensionMessage['type'], (m: never) => unknown>> = {
  [MSG.PLAY]: async (m: { fromSelection?: boolean; startChunk?: number; startOffset?: number }) => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return tab?.id
      ? fire(() => orch.startPlayback(tab.id!, m.fromSelection, m.startChunk, m.startOffset))
      : { error: 'No active tab' };
  },
  [MSG.RETRY]: () => fire(() => orch.retryPlayback()),
  [MSG.SET_VOICE]: (m: { voiceId: string }) => fire(() => orch.changeVoice(m.voiceId)),
  [MSG.PAUSE]: () => (orch.pausePlayback(), { ok: true }),
  [MSG.RESUME]: () => fire(() => orch.resumePlayback()),
  [MSG.STOP]: (m: ExtensionMessage) => {
    const t = orch.getActiveTab();
    orch.stopPlayback();
    if (t) chrome.tabs.sendMessage(t, m).catch(() => {});
    return { ok: true };
  },
  [MSG.SKIP_FORWARD]: () => fire(() => orch.skipForward()),
  [MSG.SKIP_BACKWARD]: () => fire(() => orch.skipBackward()),
  [MSG.SEEK_TO_CHUNK]: (m: { chunkIndex: number }) => fire(() => orch.skipToChunk(m.chunkIndex)),
  [MSG.SET_SPEED]: (m: { speed: number }) => (orch.setSpeed(m.speed), { ok: true }),
  [MSG.SET_VOLUME]: (m: { volume: number }) => (orch.setVolume(m.volume), { ok: true }),
  [MSG.PLAYBACK_PROGRESS]: (m: {
    type: typeof MSG.PLAYBACK_PROGRESS;
    currentTime: number;
    duration: number;
    chunkIndex: number;
    attemptId?: number;
    workerId?: string;
  }) =>
    orch.handlePlaybackProgress(m.currentTime, m.duration, m.chunkIndex, m.attemptId, m.workerId)
      ? fwd(m)
      : { ok: true },
  [MSG.CHUNK_COMPLETE]: (m: {
    type: typeof MSG.CHUNK_COMPLETE;
    chunkIndex: number;
    attemptId?: number;
    workerId?: string;
  }) => (orch.isCurrentAttempt(m.attemptId, m.workerId) ? fwd(m) : { ok: true }),
  [MSG.GET_PAGE_INFO]: async (m: ExtensionMessage) => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) return { error: 'No active tab' };
    await orch.ensureContentScript(tab.id);
    return chrome.tabs.sendMessage(tab.id, m);
  },
  [MSG.TEST_KEY]: async ({ config }: { config: ProviderConfig }) => {
    try {
      const p = getProvider(config.providerId);
      const voices = await p.listVoices(config);
      await p.synthesize(
        'Recito connection test.',
        voices[0] ?? { id: 'alloy', name: 'Alloy' },
        config,
      );
      clearHealth(config.id);
      return { ok: true };
    } catch (e) {
      if (e instanceof ApiError) markFailed(config.id, e);
      return { ok: false, error: e instanceof Error ? e.message.slice(0, 500) : String(e) };
    }
  },
  [MSG.LIST_VOICES]: async ({ providerId }: { providerId: string }) => {
    try {
      const cfg = (await getProviders()).find((p) => p.id === providerId);
      return cfg
        ? await getProvider(cfg.providerId).listVoices(cfg)
        : { error: 'Provider config not found' };
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) };
    }
  },
  [MSG.OPEN_SETUP]: async () => (
    await chrome.tabs.create({ url: chrome.runtime.getURL('src/onboarding/index.html') }),
    { ok: true }
  ),
  [MSG.OPEN_OPTIONS]: ({ configId }: { configId?: string }) => {
    if (configId)
      chrome.tabs.create({
        url: `${chrome.runtime.getURL('src/options/index.html')}#key=${encodeURIComponent(configId)}`,
      });
    else chrome.runtime.openOptionsPage();
    return { ok: true };
  },
  [MSG.GET_PROVIDER_HEALTH]: getAllHealth,
  [MSG.RESET_PROVIDER_HEALTH]: ({ configId }: { configId: string }) => (
    clearHealth(configId),
    { ok: true }
  ),
};

export async function routeMessage(
  message: ExtensionMessage,
  _sender: chrome.runtime.MessageSender,
  sendResponse: (response?: unknown) => void,
): Promise<void> {
  try {
    const fn = handlers[message.type];
    sendResponse(fn ? await fn(message as never) : { error: 'Unknown message type' });
  } catch (err) {
    console.error('Message routing error:', err);
    sendResponse({ error: String(err) });
  }
}
