import { useSyncExternalStore } from 'react';
import type { PlaybackState, PlaybackStatus } from '@shared/types';
import { INITIAL_PLAYBACK_STATE } from '@shared/constants';
import { MSG, sendMessage } from '@shared/messages';

const listeners = new Set<() => void>();
const set = (p: Partial<typeof state> | ((s: typeof state) => Partial<typeof state>)) => {
  state = { ...state, ...(typeof p === 'function' ? p(state) : p) };
  listeners.forEach((l) => l());
};

let state = {
  snapshot: { ...INITIAL_PLAYBACK_STATE } as PlaybackState,
  toolbarVisible: false,
  expanded: false,
  toastMessage: null as string | null,
  setStatus: (status: PlaybackStatus) => set((s) => ({ snapshot: { ...s.snapshot, status } })),
  stop: () => {
    sendMessage({ type: MSG.STOP });
    set((s) => ({
      snapshot: { ...s.snapshot, status: 'idle', currentChunkIndex: 0 },
      toolbarVisible: false,
      expanded: false,
    }));
  },
  seekToChunk: (chunkIndex: number) => {
    if (state.snapshot.status === 'idle') return;
    sendMessage({ type: MSG.SEEK_TO_CHUNK, chunkIndex });
    set((s) => ({ snapshot: { ...s.snapshot, status: 'loading' } }));
  },
  _setProgress: (currentChunkIndex: number, chunkProgress: number, currentTime: number) => {
    if (
      Math.floor(currentTime) === Math.floor(state.snapshot.currentTime) &&
      currentChunkIndex === state.snapshot.currentChunkIndex
    )
      return;
    set((s) => ({
      snapshot: { ...s.snapshot, currentChunkIndex, chunkProgress, currentTime },
    }));
  },
  _showToast: (toastMessage: string) => {
    set({ toastMessage });
    setTimeout(() => set({ toastMessage: null }), 3000);
  },
  _syncPlaybackState: (snapshot: PlaybackState) =>
    set((s) => ({
      snapshot,
      toolbarVisible: snapshot.status === 'idle' ? s.toolbarVisible : true,
    })),
};

export const useToolbarStore = Object.assign(
  () =>
    useSyncExternalStore(
      (l) => (listeners.add(l), () => listeners.delete(l)),
      () => state,
    ),
  { getState: () => state, setState: set },
);
