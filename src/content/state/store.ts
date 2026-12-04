import { create } from 'zustand';
import type { PlaybackState, PlaybackStatus } from '@shared/types';
import { MSG, sendMessage } from '@shared/messages';

interface ToolbarState {
  /** Latest background playback state, rendered by the player. */
  snapshot: PlaybackState;
  /** Local status, updated optimistically before the background confirms. */
  playbackStatus: PlaybackStatus;
  currentChunkIndex: number;
  toolbarVisible: boolean;
  expanded: boolean;
  toastMessage: string | null;

  play: () => void;
  pause: () => void;
  resume: () => void;
  stop: () => void;
  skipForward: () => void;
  skipBackward: () => void;
  seekToChunk: (chunkIndex: number) => void;
  setSpeed: (speed: number) => void;
  setVolume: (volume: number) => void;
  showToolbar: () => void;
  hideToolbar: () => void;
  toggleExpanded: () => void;
  setExpanded: (expanded: boolean) => void;

  // State updates (called from message listeners)
  _setPlaybackStatus: (status: PlaybackStatus) => void;
  _setProgress: (chunkIndex: number, progress: number, currentTime: number) => void;
  _showToast: (message: string) => void;
  _syncPlaybackState: (state: PlaybackState) => void;
}

export const useToolbarStore = create<ToolbarState>((set, get) => ({
  snapshot: {
    status: 'idle',
    currentChunkIndex: 0,
    totalChunks: 0,
    chunkProgress: 0,
    currentTime: 0,
    duration: 0,
    speed: 1,
    volume: 1,
  },
  playbackStatus: 'idle',
  currentChunkIndex: 0,
  toolbarVisible: false,
  expanded: false,
  toastMessage: null,

  play: () => {
    sendMessage({ type: MSG.PLAY });
    set({ playbackStatus: 'loading', toolbarVisible: true });
  },
  pause: () => {
    sendMessage({ type: MSG.PAUSE });
    set({ playbackStatus: 'paused' });
  },
  resume: () => {
    sendMessage({ type: MSG.RESUME });
    set({ playbackStatus: 'playing' });
  },
  stop: () => {
    sendMessage({ type: MSG.STOP });
    set({ playbackStatus: 'idle', currentChunkIndex: 0, toolbarVisible: false, expanded: false });
  },
  skipForward: () => sendMessage({ type: MSG.SKIP_FORWARD }),
  skipBackward: () => sendMessage({ type: MSG.SKIP_BACKWARD }),
  seekToChunk: (chunkIndex) => {
    if (get().playbackStatus === 'idle') return;
    sendMessage({ type: MSG.SEEK_TO_CHUNK, chunkIndex });
    set({ playbackStatus: 'loading' });
  },
  setSpeed: (speed) => sendMessage({ type: MSG.SET_SPEED, speed }),
  setVolume: (volume) => sendMessage({ type: MSG.SET_VOLUME, volume }),
  showToolbar: () => set({ toolbarVisible: true }),
  hideToolbar: () => set({ toolbarVisible: false, expanded: false }),
  toggleExpanded: () => set((s) => ({ expanded: !s.expanded })),
  setExpanded: (expanded) => set({ expanded }),

  _setPlaybackStatus: (status) => set({ playbackStatus: status }),
  // Progress arrives every 100 ms; re-render the player only once per second.
  _setProgress: (chunkIndex, progress, currentTime) =>
    set((s) => ({
      currentChunkIndex: chunkIndex,
      snapshot:
        Math.floor(currentTime) === Math.floor(s.snapshot.currentTime)
          ? s.snapshot
          : { ...s.snapshot, chunkProgress: progress, currentTime },
    })),
  _showToast: (message) => {
    set({ toastMessage: message });
    setTimeout(() => set({ toastMessage: null }), 3000);
  },
  _syncPlaybackState: (state) =>
    set((s) => ({
      snapshot: state,
      playbackStatus: state.status,
      currentChunkIndex: state.currentChunkIndex,
      toolbarVisible: state.status === 'idle' ? s.toolbarVisible : true,
    })),
}));
