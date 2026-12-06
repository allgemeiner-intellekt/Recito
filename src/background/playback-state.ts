import { MSG } from '@shared/messages';
import type { PlaybackState, PlaybackStatus } from '@shared/types';

const base = (speed = 1, volume = 1): PlaybackState => ({
  status: 'idle',
  currentChunkIndex: 0,
  totalChunks: 0,
  chunkProgress: 0,
  currentTime: 0,
  duration: 0,
  speed,
  volume,
});

let state = base();
const listeners = new Set<(state: PlaybackState) => void>();

export const playbackState = {
  getState: (): PlaybackState => ({ ...state }),
  getStatus: (): PlaybackStatus => state.status,
  update(partial: Partial<PlaybackState>): void {
    state = { ...state, ...partial };
    const snap = { ...state };
    listeners.forEach((l) => l(snap));
  },
  setStatus(status: PlaybackStatus): void {
    this.update({ status });
  },
  reset(): void {
    state = base(state.speed, state.volume);
    this.update({});
  },
  onStateChange(listener: (state: PlaybackState) => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

export function connectPopup(port: chrome.runtime.Port): void {
  if (port.name !== 'recito-popup') return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastSent = 0;
  let lastKey = '';
  let dead = false;
  let unsub = () => {};

  const stop = () => {
    dead = true;
    clearTimeout(timer);
    unsub();
  };
  const send = () => {
    timer = undefined;
    if (dead) return;
    lastSent = Date.now();
    try {
      port.postMessage({ type: MSG.PLAYBACK_STATE_CHANGED, state: playbackState.getState() });
    } catch {
      stop();
    }
  };
  const changed = () => {
    const s = playbackState.getState();
    const key = JSON.stringify([
      s.status,
      s.error,
      s.tabId,
      s.currentChunkIndex,
      s.scope,
      s.voiceId,
      s.providerId,
      s.providerGroup,
      s.configId,
      s.speed,
      s.volume,
      s.notice,
    ]);
    if (key !== lastKey) {
      lastKey = key;
      clearTimeout(timer);
      send();
    } else if (!timer) {
      timer = setTimeout(send, Math.max(0, 250 - (Date.now() - lastSent)));
    }
  };

  unsub = playbackState.onStateChange(changed);
  port.onDisconnect.addListener(stop);
  changed();
}
