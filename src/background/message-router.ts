import { MSG, type ExtensionMessage } from '@shared/messages';
import {
  startPlayback,
  retryPlayback,
  changeVoice,
  failPlayback,
  ensureContentScript,
  pausePlayback,
  resumePlayback,
  stopPlayback,
  skipForward,
  skipBackward,
  skipToChunk,
  setSpeed,
  setVolume,
  getActiveTab,
  handlePlaybackProgress,
} from './orchestrator';
import { getProvider } from '@providers/registry';
import { getProviders } from '@shared/storage';
import { ApiError } from '@shared/api-error';
import { getAllHealth, clearHealth, markFailed } from './failover';

export async function routeMessage(
  message: ExtensionMessage,
  sender: chrome.runtime.MessageSender,
  sendResponse: (response?: unknown) => void,
): Promise<void> {
  try {
    switch (message.type) {
      // === Transport controls (from popup/content/toolbar) ===
      case MSG.PLAY: {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (tab?.id) {
          startPlayback(
            tab.id,
            message.fromSelection,
            message.startChunk,
            message.startOffset,
          ).catch((err) => failPlayback(err));
          sendResponse({ ok: true });
        } else {
          sendResponse({ error: 'No active tab' });
        }
        break;
      }

      case MSG.RETRY:
        retryPlayback().catch((err) => failPlayback(err));
        sendResponse({ ok: true });
        break;
      case MSG.SET_VOICE:
        changeVoice(message.voiceId).catch((err) => failPlayback(err));
        sendResponse({ ok: true });
        break;
      case MSG.PAUSE:
        pausePlayback();
        sendResponse({ ok: true });
        break;

      case MSG.RESUME:
        resumePlayback().catch((error) => failPlayback(error));
        sendResponse({ ok: true });
        break;

      case MSG.STOP: {
        const stopTab = getActiveTab();
        stopPlayback();
        // Forward to content script so it can clean up highlights & scrubber
        if (stopTab) {
          chrome.tabs.sendMessage(stopTab, message).catch(() => {});
        }
        sendResponse({ ok: true });
        break;
      }

      case MSG.SKIP_FORWARD:
        skipForward().catch((error) => failPlayback(error));
        sendResponse({ ok: true });
        break;

      case MSG.SKIP_BACKWARD:
        skipBackward().catch((error) => failPlayback(error));
        sendResponse({ ok: true });
        break;

      case MSG.SEEK_TO_CHUNK:
        skipToChunk(message.chunkIndex).catch((error) => failPlayback(error));
        sendResponse({ ok: true });
        break;

      case MSG.SET_SPEED:
        setSpeed(message.speed);
        sendResponse({ ok: true });
        break;

      case MSG.SET_VOLUME:
        setVolume(message.volume);
        sendResponse({ ok: true });
        break;

      // === Offscreen → SW: relay progress/completion/errors to content script ===
      case MSG.PLAYBACK_PROGRESS: {
        handlePlaybackProgress(message.currentTime, message.duration, message.chunkIndex);
        const tabId = getActiveTab();
        if (tabId) {
          chrome.tabs.sendMessage(tabId, message).catch(() => {});
        }
        sendResponse({ ok: true });
        break;
      }

      case MSG.CHUNK_COMPLETE: {
        const targetTab = getActiveTab();
        if (targetTab) {
          chrome.tabs.sendMessage(targetTab, message).catch(() => {});
        }
        sendResponse({ ok: true });
        break;
      }

      // === Page info (popup → content script) ===
      case MSG.GET_PAGE_INFO: {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (tab?.id) {
          await ensureContentScript(tab.id);
          const response = await chrome.tabs.sendMessage(tab.id, message);
          sendResponse(response);
        } else {
          sendResponse({ error: 'No active tab' });
        }
        break;
      }

      // === Provider management ===
      case MSG.TEST_KEY: {
        try {
          const provider = getProvider(message.config.providerId);
          const voices = await provider.listVoices(message.config);
          await provider.synthesize(
            'Recito connection test.',
            voices[0] ?? { id: 'alloy', name: 'Alloy' },
            message.config,
          );
          clearHealth(message.config.id);
          sendResponse({ ok: true });
        } catch (error) {
          if (error instanceof ApiError) markFailed(message.config.id, error);
          sendResponse({
            ok: false,
            error: error instanceof Error ? error.message.slice(0, 500) : String(error),
          });
        }
        break;
      }
      case MSG.LIST_VOICES: {
        try {
          // providerId here is the config ID, find the actual config
          const providers = await getProviders();
          const config = providers.find((p) => p.id === message.providerId);
          if (!config) {
            sendResponse({ error: 'Provider config not found' });
            break;
          }
          const provider = getProvider(config.providerId);
          const voices = await provider.listVoices(config);
          sendResponse(voices);
        } catch (err) {
          sendResponse({ error: err instanceof Error ? err.message : String(err) });
        }
        break;
      }

      // === Settings ===
      case MSG.OPEN_SETUP:
        await chrome.tabs.create({ url: chrome.runtime.getURL('src/onboarding/index.html') });
        sendResponse({ ok: true });
        break;
      case MSG.OPEN_OPTIONS: {
        if (message.configId)
          chrome.tabs.create({
            url:
              chrome.runtime.getURL('src/options/index.html') +
              '#key=' +
              encodeURIComponent(message.configId),
          });
        else chrome.runtime.openOptionsPage();
        sendResponse({ ok: true });
        break;
      }

      // === Health & Failover ===
      case MSG.GET_PROVIDER_HEALTH: {
        sendResponse(getAllHealth());
        break;
      }

      case MSG.RESET_PROVIDER_HEALTH: {
        clearHealth(message.configId);
        sendResponse({ ok: true });
        break;
      }

      default:
        sendResponse({ error: 'Unknown message type' });
    }
  } catch (err) {
    console.error('Message routing error:', err);
    sendResponse({ error: String(err) });
  }
}
