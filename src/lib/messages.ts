import type { ProviderConfig, PlaybackState } from './types';

export const MSG = {
  // Transport controls (content/popup → SW)
  PLAY: 'PLAY',
  RETRY: 'RETRY',
  SET_VOICE: 'SET_VOICE',
  PAUSE: 'PAUSE',
  RESUME: 'RESUME',
  STOP: 'STOP',
  SKIP_FORWARD: 'SKIP_FORWARD',
  SKIP_BACKWARD: 'SKIP_BACKWARD',
  SEEK_TO_CHUNK: 'SEEK_TO_CHUNK',
  SET_SPEED: 'SET_SPEED',
  SET_VOLUME: 'SET_VOLUME',

  // Offscreen audio commands (SW → offscreen)
  OFFSCREEN_PLAY: 'OFFSCREEN_PLAY',
  OFFSCREEN_PAUSE: 'OFFSCREEN_PAUSE',
  OFFSCREEN_RESUME: 'OFFSCREEN_RESUME',
  OFFSCREEN_STOP: 'OFFSCREEN_STOP',
  OFFSCREEN_SCHEDULE_NEXT: 'OFFSCREEN_SCHEDULE_NEXT',
  OFFSCREEN_SET_SPEED: 'OFFSCREEN_SET_SPEED',
  OFFSCREEN_SET_VOLUME: 'OFFSCREEN_SET_VOLUME',

  // Playback events (offscreen → SW → content)
  PLAYBACK_PROGRESS: 'PLAYBACK_PROGRESS',
  PLAYBACK_STATE_CHANGED: 'PLAYBACK_STATE_CHANGED',
  CHUNK_COMPLETE: 'CHUNK_COMPLETE',
  WORD_TIMING: 'WORD_TIMING',

  // Content extraction (SW → content)
  EXTRACT_CONTENT: 'EXTRACT_CONTENT',
  GET_CHUNK: 'GET_CHUNK',
  GET_PAGE_INFO: 'GET_PAGE_INFO',
  GET_PAGE_URL: 'GET_PAGE_URL',

  // WeRead MAIN ↔ isolated content script, via DOM events rather than chrome.runtime.
  WEREAD_CAPTURE_REQUEST: 'recito:weread:request',
  WEREAD_CAPTURE_RESPONSE: 'recito:weread:response',

  // Providers and settings (popup/options → SW)
  LIST_VOICES: 'LIST_VOICES',
  TEST_KEY: 'TEST_KEY',
  GET_PROVIDER_HEALTH: 'GET_PROVIDER_HEALTH',
  RESET_PROVIDER_HEALTH: 'RESET_PROVIDER_HEALTH',
  OPEN_OPTIONS: 'OPEN_OPTIONS',
  OPEN_SETUP: 'OPEN_SETUP',
} as const;

export interface WereadCaptureRequest {
  type: typeof MSG.WEREAD_CAPTURE_REQUEST;
}

export interface WereadCaptureResponse<T> {
  type: typeof MSG.WEREAD_CAPTURE_RESPONSE;
  payload: T;
}

/** Audio travels as base64 because ArrayBuffer can't be serialized in Chrome messages. */
interface OffscreenAudio {
  audioBase64: string;
  chunkIndex: number;
}

export type ExtensionMessage =
  | { type: typeof MSG.PLAY; fromSelection?: boolean; startChunk?: number; startOffset?: number }
  | { type: typeof MSG.RETRY }
  | { type: typeof MSG.SET_VOICE; voiceId: string }
  | { type: typeof MSG.PAUSE }
  | { type: typeof MSG.RESUME }
  | { type: typeof MSG.STOP }
  | { type: typeof MSG.SKIP_FORWARD }
  | { type: typeof MSG.SKIP_BACKWARD }
  | { type: typeof MSG.SEEK_TO_CHUNK; chunkIndex: number }
  | { type: typeof MSG.SET_SPEED; speed: number }
  | { type: typeof MSG.SET_VOLUME; volume: number }
  | ({ type: typeof MSG.OFFSCREEN_PLAY } & OffscreenAudio)
  | ({ type: typeof MSG.OFFSCREEN_SCHEDULE_NEXT } & OffscreenAudio)
  | { type: typeof MSG.OFFSCREEN_PAUSE }
  | { type: typeof MSG.OFFSCREEN_RESUME }
  | { type: typeof MSG.OFFSCREEN_STOP }
  | { type: typeof MSG.OFFSCREEN_SET_SPEED; speed: number }
  | { type: typeof MSG.OFFSCREEN_SET_VOLUME; volume: number }
  | { type: typeof MSG.PLAYBACK_PROGRESS; currentTime: number; duration: number; chunkIndex: number }
  | { type: typeof MSG.PLAYBACK_STATE_CHANGED; state: PlaybackState }
  | { type: typeof MSG.CHUNK_COMPLETE; chunkIndex: number }
  | {
      type: typeof MSG.WORD_TIMING;
      chunkIndex: number;
      wordIndex: number;
      word: string;
      startTime: number;
      endTime: number;
    }
  | {
      type: typeof MSG.EXTRACT_CONTENT;
      fromSelection?: boolean;
      startOffset?: number;
      chunkConfig?: { minWords: number; maxWords: number; splitThreshold: number };
    }
  | { type: typeof MSG.GET_CHUNK; index: number }
  | { type: typeof MSG.GET_PAGE_INFO; ping?: boolean }
  | { type: typeof MSG.GET_PAGE_URL }
  | { type: typeof MSG.LIST_VOICES; providerId: string }
  | { type: typeof MSG.TEST_KEY; config: ProviderConfig }
  | { type: typeof MSG.GET_PROVIDER_HEALTH }
  | { type: typeof MSG.RESET_PROVIDER_HEALTH; configId: string }
  | { type: typeof MSG.OPEN_OPTIONS; configId?: string }
  | { type: typeof MSG.OPEN_SETUP };

export function sendMessage<T = unknown>(message: ExtensionMessage): Promise<T> {
  return chrome.runtime.sendMessage(message);
}

export function sendTabMessage<T = unknown>(tabId: number, message: ExtensionMessage): Promise<T> {
  return chrome.tabs.sendMessage(tabId, message);
}
