import type { ProviderConfig, PlaybackState } from './types';

export const MSG = {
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
  OFFSCREEN_PLAY: 'OFFSCREEN_PLAY',
  OFFSCREEN_PAUSE: 'OFFSCREEN_PAUSE',
  OFFSCREEN_RESUME: 'OFFSCREEN_RESUME',
  OFFSCREEN_STOP: 'OFFSCREEN_STOP',
  OFFSCREEN_SCHEDULE_NEXT: 'OFFSCREEN_SCHEDULE_NEXT',
  OFFSCREEN_SET_SPEED: 'OFFSCREEN_SET_SPEED',
  OFFSCREEN_SET_VOLUME: 'OFFSCREEN_SET_VOLUME',
  PLAYBACK_PROGRESS: 'PLAYBACK_PROGRESS',
  PLAYBACK_STATE_CHANGED: 'PLAYBACK_STATE_CHANGED',
  CHUNK_COMPLETE: 'CHUNK_COMPLETE',
  WORD_TIMING: 'WORD_TIMING',
  EXTRACT_CONTENT: 'EXTRACT_CONTENT',
  GET_PAGE_INFO: 'GET_PAGE_INFO',
  WEREAD_CAPTURE_REQUEST: 'recito:weread:request',
  WEREAD_CAPTURE_RESPONSE: 'recito:weread:response',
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

export type ExtensionMessage =
  | { type: 'PLAY'; fromSelection?: boolean; startChunk?: number; startOffset?: number }
  | {
      type:
        | 'RETRY'
        | 'PAUSE'
        | 'RESUME'
        | 'STOP'
        | 'SKIP_FORWARD'
        | 'SKIP_BACKWARD'
        | 'GET_PROVIDER_HEALTH'
        | 'OPEN_SETUP'
        | 'OFFSCREEN_PAUSE'
        | 'OFFSCREEN_RESUME';
    }
  | { type: 'OFFSCREEN_STOP'; attemptId?: number; workerId?: string }
  | { type: 'SET_VOICE'; voiceId: string }
  | { type: 'SEEK_TO_CHUNK'; chunkIndex: number }
  | { type: 'CHUNK_COMPLETE'; chunkIndex: number; attemptId?: number; workerId?: string }
  | { type: 'SET_SPEED' | 'OFFSCREEN_SET_SPEED'; speed: number }
  | { type: 'SET_VOLUME' | 'OFFSCREEN_SET_VOLUME'; volume: number }
  | {
      type: 'OFFSCREEN_PLAY' | 'OFFSCREEN_SCHEDULE_NEXT';
      audioBase64: string;
      chunkIndex: number;
      attemptId?: number;
      workerId?: string;
    }
  | {
      type: 'PLAYBACK_PROGRESS';
      currentTime: number;
      duration: number;
      chunkIndex: number;
      attemptId?: number;
      workerId?: string;
    }
  | { type: 'PLAYBACK_STATE_CHANGED'; state: PlaybackState }
  | {
      type: 'WORD_TIMING';
      chunkIndex: number;
      wordIndex: number;
      word: string;
      startTime: number;
      endTime: number;
    }
  | { type: 'EXTRACT_CONTENT'; fromSelection?: boolean; startOffset?: number }
  | { type: 'GET_PAGE_INFO'; ping?: boolean }
  | { type: 'LIST_VOICES'; providerId: string }
  | { type: 'TEST_KEY'; config: ProviderConfig }
  | { type: 'RESET_PROVIDER_HEALTH'; configId: string }
  | { type: 'OPEN_OPTIONS'; configId?: string };

export const sendMessage = <T = unknown>(msg: ExtensionMessage): Promise<T> =>
  chrome.runtime.sendMessage(msg);
export const sendTabMessage = <T = unknown>(tabId: number, msg: ExtensionMessage): Promise<T> =>
  chrome.tabs.sendMessage(tabId, msg);
