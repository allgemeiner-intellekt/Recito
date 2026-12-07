import { routeMessage } from './message-router';
import { connectPopup, playbackState } from './playback-state';
import { cleanOldProgress, getSettings } from '@shared/storage';
import { MSG, sendTabMessage } from '@shared/messages';
import * as orch from './orchestrator';

chrome.runtime.onConnect.addListener(connectPopup);
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (typeof message.type === 'string' && message.type.startsWith('OFFSCREEN_')) return false;
  routeMessage(message, sender, sendResponse);
  return true;
});

chrome.runtime.onInstalled.addListener((d) => {
  console.log('Recito installed', d.reason);
  chrome.contextMenus.removeAll(() => {
    if (chrome.runtime.lastError)
      return console.error(
        '[Recito] Could not reset settings menu:',
        chrome.runtime.lastError.message,
      );
    chrome.contextMenus.create(
      { id: 'ir-settings', title: 'Recito Settings', contexts: ['action'] },
      () => {
        if (chrome.runtime.lastError)
          console.error(
            '[Recito] Could not create settings menu:',
            chrome.runtime.lastError.message,
          );
      },
    );
  });
  if (d.reason === 'install')
    chrome.tabs.create({ url: chrome.runtime.getURL('src/onboarding/index.html') });
});

cleanOldProgress().catch(() => {});
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === 'ir-keepalive' && playbackState.getStatus() === 'idle')
    chrome.alarms.clear('ir-keepalive');
});

let lastContentKey = '';
let noticeTimer: ReturnType<typeof setTimeout> | undefined;
let lastNotice: string | undefined;

playbackState.onStateChange((s) => {
  if (s.notice !== lastNotice) {
    lastNotice = s.notice;
    clearTimeout(noticeTimer);
    if (s.notice) {
      noticeTimer = setTimeout(
        () => playbackState.update({ notice: undefined }),
        s.notice.startsWith('Resuming') ? 3000 : s.notice.startsWith('Finished') ? 5000 : 7000,
      );
    }
  }
  if (s.status === 'playing' || s.status === 'loading')
    chrome.alarms.create('ir-keepalive', { periodInMinutes: 0.4 });
  else if (s.status === 'idle') chrome.alarms.clear('ir-keepalive');

  const key = [
    s.status,
    s.currentChunkIndex,
    s.totalChunks,
    s.speed,
    s.volume,
    s.providerId,
    s.providerGroup,
    s.configId,
    JSON.stringify(s.error),
    s.excerpt,
    s.notice,
    Math.floor(s.currentTime),
  ].join('|');
  if (key === lastContentKey) return;
  lastContentKey = key;
  const tabId = orch.getActiveTab();
  if (tabId !== null)
    sendTabMessage(tabId, { type: MSG.PLAYBACK_STATE_CHANGED, state: s }).catch(() => {});
});

async function toggleTabPlayback(tabId: number): Promise<void> {
  const status = playbackState.getStatus();
  const activeTab = orch.getActiveTab();
  if (status === 'playing' && activeTab === tabId) return orch.pausePlayback();
  if (status === 'paused' && activeTab === tabId) return void orch.resumePlayback();
  if (status === 'loading') return;
  await orch.startPlayback(tabId);
}

chrome.commands.onCommand.addListener(async (command) => {
  const status = playbackState.getStatus();
  if (command === 'toggle-playback') {
    if (status === 'playing') orch.pausePlayback();
    else if (status === 'paused') void orch.resumePlayback();
    else {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab?.id) void orch.startPlayback(tab.id);
    }
  } else if (status === 'playing' || status === 'paused') {
    void (
      command === 'skip-forward'
        ? orch.skipForward
        : command === 'skip-backward'
          ? orch.skipBackward
          : undefined
    )?.();
  }
});

chrome.action.onClicked.addListener(async (tab) => {
  if (!tab.id) return;
  try {
    await toggleTabPlayback(tab.id);
  } catch (err) {
    console.error('Icon click: failed to start playback', err);
    chrome.action.setBadgeText({ text: '!' });
    setTimeout(() => chrome.action.setBadgeText({ text: '' }), 2000);
  }
});

chrome.contextMenus.onClicked.addListener((info) => {
  if (info.menuItemId === 'ir-settings') chrome.runtime.openOptionsPage();
});

const applyActionSettings = async () => {
  const { iconClick } = await getSettings();
  await chrome.action.setPopup({ popup: iconClick === 'popup' ? 'src/popup/index.html' : '' });
};
applyActionSettings().catch(() => {});
chrome.storage.onChanged.addListener((c, area) => {
  if (area === 'local' && c['ir-settings']) applyActionSettings().catch(() => {});
});
orch.ensureOffscreenDocument().catch(console.error);
