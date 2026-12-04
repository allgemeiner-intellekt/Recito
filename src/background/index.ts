import { ensureOffscreenDocument } from './offscreen-manager';
import { routeMessage } from './message-router';
import { playbackState } from './playback-state';
import { cleanOldProgress, getSettings } from '@shared/storage';
import { MSG, sendTabMessage } from '@shared/messages';
import { connectPopup } from './popup-connection';
import {
  startPlayback,
  failPlayback,
  pausePlayback,
  resumePlayback,
  stopPlayback,
  skipForward,
  skipBackward,
  getActiveTab,
} from './orchestrator';

chrome.runtime.onConnect.addListener(connectPopup);

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (typeof message.type === 'string' && message.type.startsWith('OFFSCREEN_')) return false;
  routeMessage(message, sender, sendResponse);
  return true; // keep channel open for async response
});

chrome.runtime.onInstalled.addListener((details) => {
  console.log('Recito installed', details.reason);
  initializeSettingsMenu();
  if (details.reason === 'install') {
    chrome.tabs.create({ url: chrome.runtime.getURL('src/onboarding/index.html') });
  }
});

// Clean up old reading progress entries on startup
cleanOldProgress().catch(() => {});

// Keep service worker alive during playback via periodic alarm
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'ir-keepalive') {
    const status = playbackState.getStatus();
    if (status === 'idle') {
      chrome.alarms.clear('ir-keepalive');
    }
  }
});

let lastContentStateKey = '';
let noticeTimer: ReturnType<typeof setTimeout> | undefined;
let lastNotice: string | undefined;

playbackState.onStateChange((state) => {
  if (state.notice !== lastNotice) {
    lastNotice = state.notice;
    clearTimeout(noticeTimer);
    if (state.notice)
      noticeTimer = setTimeout(
        () => playbackState.update({ notice: undefined }),
        state.notice.startsWith('Resuming')
          ? 3000
          : state.notice.startsWith('Finished')
            ? 5000
            : 7000,
      );
  }
  if (state.status === 'playing' || state.status === 'loading') {
    chrome.alarms.create('ir-keepalive', { periodInMinutes: 0.4 });
  } else if (state.status === 'idle') {
    chrome.alarms.clear('ir-keepalive');
  }

  const contentStateKey = [
    state.status,
    state.currentChunkIndex,
    state.totalChunks,
    state.speed,
    state.volume,
    state.providerId,
    state.providerGroup,
    state.configId,
    JSON.stringify(state.error),
    state.excerpt,
    state.notice,
    Math.floor(state.currentTime),
  ].join('|');

  if (contentStateKey === lastContentStateKey) return;
  lastContentStateKey = contentStateKey;

  const tabId = getActiveTab();
  if (tabId !== null) {
    sendTabMessage(tabId, { type: MSG.PLAYBACK_STATE_CHANGED, state }).catch(() => {});
  }
});

// Keyboard shortcuts via chrome.commands
chrome.commands.onCommand.addListener(async (command) => {
  const status = playbackState.getStatus();

  switch (command) {
    case 'toggle-playback':
      if (status === 'playing') {
        pausePlayback();
      } else if (status === 'paused') {
        resumePlayback().catch((error) => failPlayback(error));
      } else {
        // Start playback on the active tab
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (tab?.id) {
          startPlayback(tab.id).catch((error) => failPlayback(error));
        }
      }
      break;
    case 'skip-forward':
      if (status === 'playing' || status === 'paused') {
        skipForward().catch((error) => failPlayback(error));
      }
      break;
    case 'skip-backward':
      if (status === 'playing' || status === 'paused') {
        skipBackward().catch((error) => failPlayback(error));
      }
      break;
  }
});

// Extension icon click → auto-start reading or toggle playback
chrome.action.onClicked.addListener(async (tab) => {
  if (!tab.id) return;

  const status = playbackState.getStatus();
  const activeTab = getActiveTab();

  // If playing/paused on a different tab, stop that and start fresh on this tab
  if (status !== 'idle' && status !== 'loading' && activeTab !== null && activeTab !== tab.id) {
    stopPlayback();
    // Forward STOP to old tab for cleanup
    chrome.tabs.sendMessage(activeTab, { type: MSG.STOP }).catch(() => {});
  }

  if (status === 'playing' && activeTab === tab.id) {
    pausePlayback();
    return;
  }

  if (status === 'paused' && activeTab === tab.id) {
    resumePlayback().catch((error) => failPlayback(error));
    return;
  }

  if (status === 'loading') return; // debounce

  // Idle (or switched tab) → start reading
  try {
    await startPlayback(tab.id);
  } catch (err) {
    console.error('Icon click: failed to start playback', err);
    chrome.action.setBadgeText({ text: '!' });
    setTimeout(() => chrome.action.setBadgeText({ text: '' }), 2000);
  }
});

// Menus persist across service worker restarts. Rebuild only on installation
// and updates, clearing the previous registration before reusing its ID.
function initializeSettingsMenu(): void {
  chrome.contextMenus.removeAll(() => {
    const resetError = chrome.runtime.lastError;
    if (resetError) {
      console.error('[Recito] Could not reset settings menu:', resetError.message);
      return;
    }
    chrome.contextMenus.create(
      { id: 'ir-settings', title: 'Recito Settings', contexts: ['action'] },
      () => {
        const createError = chrome.runtime.lastError;
        if (createError)
          console.error('[Recito] Could not create settings menu:', createError.message);
      },
    );
  });
}

chrome.contextMenus.onClicked.addListener((info) => {
  if (info.menuItemId === 'ir-settings') {
    chrome.runtime.openOptionsPage();
  }
});

// The toolbar icon opens the popup or starts reading, per settings.
async function applyActionSettings() {
  const settings = await getSettings();
  await chrome.action.setPopup({
    popup: settings.iconClick === 'popup' ? 'src/popup/index.html' : '',
  });
}
applyActionSettings().catch(() => {});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes['ir-settings']) {
    applyActionSettings().catch(() => {});
  }
});

// Pre-create offscreen document
ensureOffscreenDocument().catch(console.error);
