import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MSG, sendTabMessage } from '@shared/messages';
import { ApiError } from '@shared/api-error';

vi.mock('@shared/messages', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@shared/messages')>()),
  sendTabMessage: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('@providers/registry', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@providers/registry')>()),
  getProvider: vi.fn(),
}));
vi.mock('@shared/storage', () => ({
  saveSettings: vi.fn().mockResolvedValue(undefined),
  getActiveProvider: vi.fn(),
  getProviders: vi.fn().mockResolvedValue([]),
  getProviderGroupKey: (c: { providerId: string; baseUrl?: string }) =>
    c.providerId === 'custom' ? 'custom:' + (c.baseUrl ?? '').replace(/\/+$/, '') : c.providerId,
  getSettings: vi.fn(),
  saveProgress: vi.fn().mockResolvedValue(undefined),
  getProgress: vi.fn().mockResolvedValue(null),
  clearProgress: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('./playback-state', () => {
  const base = (speed = 1, volume = 1) => ({
    status: 'idle',
    currentChunkIndex: 0,
    totalChunks: 0,
    chunkProgress: 0,
    currentTime: 0,
    duration: 0,
    speed,
    volume,
  });
  let state: Record<string, unknown> = base();
  return {
    playbackState: {
      getState: () => ({ ...state }),
      getStatus: () => state.status,
      update: vi.fn((p: Record<string, unknown>) => {
        state = { ...state, ...p };
      }),
      setStatus: vi.fn((s: string) => {
        state.status = s;
      }),
      reset: vi.fn(() => {
        state = base(state.speed as number, state.volume as number);
      }),
      onStateChange: vi.fn(() => () => {}),
    },
  };
});
vi.mock('./word-timing', () => ({
  startWordTimingRelay: vi.fn(),
  stopWordTimingRelay: vi.fn(),
  onPlaybackProgress: vi.fn(),
}));
vi.mock('./failover', () => ({
  markFailed: vi.fn(),
  clearHealth: vi.fn(),
  getNextCandidate: vi.fn(),
}));

const mockTabsSendMessage = vi.fn().mockResolvedValue(undefined);
const mockRuntimeSendMessage = vi.fn().mockResolvedValue(undefined);
const mockScriptingExecuteScript = vi.fn().mockResolvedValue(undefined);
const mockGetManifest = vi.fn();
const mockRuntimeOnMessage = { addListener: vi.fn(), removeListener: vi.fn() };

vi.stubGlobal('chrome', {
  tabs: { sendMessage: mockTabsSendMessage },
  runtime: {
    getManifest: mockGetManifest,
    sendMessage: mockRuntimeSendMessage,
    onMessage: mockRuntimeOnMessage,
    getContexts: vi.fn().mockResolvedValue([{}]),
    ContextType: { OFFSCREEN_DOCUMENT: 'OFFSCREEN_DOCUMENT' },
  },
  scripting: { executeScript: mockScriptingExecuteScript },
});

import {
  stopPlayback,
  startPlayback,
  pausePlayback,
  resumePlayback,
  setSpeed,
  setVolume,
  getActiveTab,
  skipToChunk,
  ensureContentScript,
  failPlayback,
  retryPlayback,
  changeVoice,
} from './orchestrator';
import { playbackState } from './playback-state';
import { stopWordTimingRelay } from './word-timing';
import {
  getActiveProvider,
  getProviders,
  getSettings,
  saveProgress,
  saveSettings,
} from '@shared/storage';
import { getProvider } from '@providers/registry';
import { invalidateVoiceCache } from '@providers/registry';

const mockGetActiveProvider = getActiveProvider as ReturnType<typeof vi.fn>;
const mockGetSettings = getSettings as ReturnType<typeof vi.fn>;
const mockGetProvider = getProvider as ReturnType<typeof vi.fn>;
const mockSendTabMessage = sendTabMessage as ReturnType<typeof vi.fn>;

const makeChunks = (n: number, text = 'Some text') =>
  Array.from({ length: n }, () => ({ text, wordCount: text.split(/\s+/).length }));

function wireInstantCompletion(onPlay?: (chunkIndex: number) => boolean | void) {
  const listeners = new Set<(m: unknown) => void>();
  mockRuntimeOnMessage.addListener.mockImplementation((l) => listeners.add(l));
  mockRuntimeOnMessage.removeListener.mockImplementation((l) => listeners.delete(l));
  mockRuntimeSendMessage.mockImplementation(async (m) => {
    if (m.type === MSG.OFFSCREEN_PLAY && onPlay?.(m.chunkIndex) !== false) {
      for (const l of listeners)
        l({
          type: MSG.CHUNK_COMPLETE,
          chunkIndex: m.chunkIndex,
          attemptId: m.attemptId,
          workerId: m.workerId,
        });
    }
  });
  return listeners;
}

function setupProvider(
  overrides: {
    config?: Record<string, unknown>;
    settings?: Record<string, unknown>;
    voices?: Array<{ id: string; name: string }>;
    synthesize?: ReturnType<typeof vi.fn>;
    resolveVoiceId?: (id: string) => string;
  } = {},
) {
  mockGetActiveProvider.mockResolvedValue({
    id: 'cfg-1',
    providerId: 'openai',
    name: 'Personal',
    apiKey: 'fixture',
    ...overrides.config,
  });
  mockGetSettings.mockResolvedValue({
    activeProviderGroup: 'openai',
    activeVoiceId: 'alloy',
    playback: { defaultSpeed: 1, defaultVolume: 1 },
    ...overrides.settings,
  });
  const synthesize =
    overrides.synthesize ??
    vi.fn().mockResolvedValue({ audioData: new ArrayBuffer(1), format: 'mp3' });
  const listVoices = vi
    .fn()
    .mockResolvedValue(overrides.voices ?? [{ id: 'alloy', name: 'Alloy' }]);
  mockGetProvider.mockReturnValue({
    name: 'OpenAI',
    listVoices,
    synthesize,
    resolveVoiceId: overrides.resolveVoiceId,
  });
  return { synthesize, listVoices };
}

beforeEach(() => {
  vi.clearAllMocks();
  invalidateVoiceCache();
  mockSendTabMessage.mockReset().mockResolvedValue(undefined);
  mockRuntimeSendMessage.mockResolvedValue(undefined);
  stopPlayback();
});

describe('ensureContentScript', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockTabsSendMessage.mockReset().mockResolvedValue({ wordCount: 1 });
    mockGetManifest.mockReturnValue({
      content_scripts: [
        {
          world: 'MAIN',
          matches: ['https://weread.qq.com/web/reader/*'],
          js: ['assets/weread-capture.js'],
        },
        { matches: ['<all_urls>'], js: ['assets/index.tsx-loader-buildhash.js'] },
      ],
    });
  });
  afterEach(() => {
    mockTabsSendMessage.mockReset().mockResolvedValue(undefined);
    vi.useRealTimers();
  });

  it('does not reinject a responding content script', async () => {
    await ensureContentScript(7);
    expect(mockScriptingExecuteScript).not.toHaveBeenCalled();
    expect(mockGetManifest).not.toHaveBeenCalled();
  });

  it('injects the built generic loader from the runtime manifest, not TSX or the MAIN-world capture script', async () => {
    mockTabsSendMessage.mockRejectedValueOnce(new Error('No receiver'));
    const ready = ensureContentScript(7);
    await vi.runAllTimersAsync();
    await ready;
    expect(mockScriptingExecuteScript).toHaveBeenCalledWith({
      target: { tabId: 7 },
      files: ['assets/index.tsx-loader-buildhash.js'],
    });
    expect(mockTabsSendMessage).toHaveBeenCalledTimes(2);
  });

  it('waits for the loader asynchronous import to register the message listener', async () => {
    mockTabsSendMessage
      .mockRejectedValueOnce(new Error('No receiver'))
      .mockRejectedValueOnce(new Error('Still loading'));
    const ready = ensureContentScript(7);
    await vi.runAllTimersAsync();
    await ready;
    expect(mockTabsSendMessage).toHaveBeenCalledTimes(3);
    expect(mockScriptingExecuteScript).toHaveBeenCalledTimes(1);
  });

  it('fails clearly without injecting a different-world script when no generic entry exists', async () => {
    mockTabsSendMessage.mockRejectedValueOnce(new Error('No receiver'));
    mockGetManifest.mockReturnValue({
      content_scripts: [
        { world: 'MAIN', matches: ['<all_urls>'], js: ['assets/weread-capture.js'] },
      ],
    });
    const result = ensureContentScript(7).catch((e) => e);
    await vi.runAllTimersAsync();
    expect(await result).toBeInstanceOf(Error);
    expect(mockScriptingExecuteScript).not.toHaveBeenCalled();
  });

  it('fails after a bounded readiness wait instead of reporting a broken loader as ready', async () => {
    mockTabsSendMessage.mockRejectedValue(new Error('No receiver'));
    const result = ensureContentScript(7).catch((e) => e);
    await vi.runAllTimersAsync();
    expect(await result).toMatchObject({
      message: 'Content script did not initialize after injection.',
    });
    expect(mockTabsSendMessage).toHaveBeenCalledTimes(21);
    expect(mockScriptingExecuteScript).toHaveBeenCalledTimes(1);
  });
});

describe('basic controls', () => {
  it('stopPlayback resets state, stops word timing, and notifies offscreen', () => {
    stopPlayback();
    expect(playbackState.reset).toHaveBeenCalled();
    expect(stopWordTimingRelay).toHaveBeenCalled();
    expect(mockRuntimeSendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: MSG.OFFSCREEN_STOP }),
    );
  });

  it('getActiveTab returns null before playback and pause/resume ignore idle', async () => {
    expect(getActiveTab()).toBeNull();
    pausePlayback();
    expect(playbackState.setStatus).not.toHaveBeenCalledWith('paused');
    await resumePlayback();
    expect(playbackState.setStatus).not.toHaveBeenCalledWith('playing');
  });

  it('setSpeed and setVolume update state and forward to offscreen', async () => {
    setSpeed(1.5);
    expect(playbackState.update).toHaveBeenCalledWith({ speed: 1.5 });
    setVolume(0.7);
    expect(playbackState.update).toHaveBeenCalledWith({ volume: 0.7 });
    await vi.waitFor(() => {
      expect(mockRuntimeSendMessage).toHaveBeenCalledWith(
        expect.objectContaining({ type: MSG.OFFSCREEN_SET_SPEED }),
      );
      expect(mockRuntimeSendMessage).toHaveBeenCalledWith(
        expect.objectContaining({ type: MSG.OFFSCREEN_SET_VOLUME, volume: 0.7 }),
      );
    });
  });
});

describe('startPlayback and session lifecycle', () => {
  it.each(['default_zh', 'default_en', 'missing'])(
    'requires reselection of saved MiMo voice %s',
    async (activeVoiceId) => {
      const { synthesize } = setupProvider({
        config: { id: 'voice-migration', providerId: 'mimo' },
        settings: { activeVoiceId },
        voices: [
          { id: 'mimo_default', name: 'Default' },
          { id: 'Mia', name: 'Mia' },
        ],
      });
      const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
      await startPlayback(1);
      expect(playbackState.getState().status).toBe('error');
      expect(spy).toHaveBeenCalledWith(
        'Session init failed:',
        expect.objectContaining({ message: expect.stringContaining('Settings > Voices') }),
      );
      spy.mockRestore();
      expect(mockSendTabMessage).not.toHaveBeenCalledWith(
        1,
        expect.objectContaining({ type: MSG.EXTRACT_CONTENT }),
      );
      expect(synthesize).not.toHaveBeenCalled();
    },
  );

  it.each(['Mia', null])(
    'accepts current or unset MiMo voice %s and refreshes catalog after model changes',
    async (activeVoiceId) => {
      const config = {
        id: 'model-change',
        providerId: 'mimo',
        extraParams: { model: 'mimo-v2-tts' },
      };
      const { listVoices } = setupProvider({
        config,
        settings: { activeVoiceId },
        voices: [
          { id: 'mimo_default', name: 'Default' },
          { id: 'Mia', name: 'Mia' },
        ],
      });
      mockSendTabMessage.mockResolvedValue({ error: 'No content' });
      await startPlayback(1);
      await startPlayback(1);
      expect(listVoices).toHaveBeenCalledTimes(1);
      mockGetActiveProvider.mockResolvedValue({
        ...config,
        extraParams: { model: 'mimo-v2.5-tts' },
      });
      await startPlayback(1);
      expect(listVoices).toHaveBeenCalledTimes(2);
      expect(playbackState.getState().error?.kind).toBe('extraction');
    },
  );

  it('observes completion delivered immediately with audio and preserves progress after seek', async () => {
    setupProvider({
      config: { id: 'immediate', providerId: 'mimo' },
      settings: { activeVoiceId: 'v1' },
      voices: [{ id: 'v1', name: 'Voice' }],
    });
    mockSendTabMessage.mockResolvedValue({
      url: 'https://example.com/seek',
      chunks: makeChunks(3),
    });
    const seek = vi.fn();
    const listeners = wireInstantCompletion((idx) => {
      if (idx === 0) {
        seek();
        return false;
      }
    });
    const first = startPlayback(1);
    await vi.waitFor(() => expect(seek).toHaveBeenCalled());
    await skipToChunk(2);
    await first;
    expect(saveProgress).toHaveBeenCalledWith(
      expect.objectContaining({ url: 'https://example.com/seek', chunkIndex: 3 }),
    );
    expect(listeners.size).toBe(0);
  });

  it('stops previous playback, handles no-provider, and sets loading on extraction error', async () => {
    mockGetActiveProvider.mockResolvedValue(null);
    await startPlayback(1);
    expect(playbackState.reset).toHaveBeenCalled();
    expect(playbackState.getState()).toMatchObject({
      status: 'error',
      error: { kind: 'no-provider', chunkIndex: 0 },
    });

    setupProvider({ config: { providerId: 'mimo' } });
    mockSendTabMessage.mockResolvedValue({ error: 'no content' });
    await startPlayback(1);
    expect(playbackState.update).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'loading' }),
    );
    expect(playbackState.getState()).toMatchObject({
      status: 'error',
      error: { kind: 'extraction' },
    });
  });

  it.each([
    [401, 'auth'],
    [429, 'rate-limited'],
    [0, 'network'],
    [500, 'provider'],
  ] as const)('retains failed chunk and scope for HTTP %s', async (status, kind) => {
    playbackState.update({
      currentChunkIndex: 3,
      totalChunks: 8,
      scope: { kind: 'selection', wordCount: 90 },
    });
    failPlayback(new ApiError('Provider refused request', status, 'openai', false), 'provider', 3);
    expect(playbackState.getState()).toMatchObject({
      status: 'error',
      currentChunkIndex: 3,
      error: { kind, httpStatus: status, chunkIndex: 3 },
      scope: { kind: 'selection', wordCount: 90 },
    });
    mockGetActiveProvider.mockResolvedValue(null);
    await retryPlayback();
    stopPlayback();
    expect(playbackState.getState().error).toBeUndefined();
  });

  it('retries the failed chunk in the existing selection with repaired config and clears the error', async () => {
    const synthesize = vi.fn().mockRejectedValue(new Error('Temporary provider error'));
    setupProvider({ config: { id: 'retry-position' }, synthesize });
    mockSendTabMessage.mockResolvedValue({
      url: 'https://example.com/selection',
      scope: { kind: 'selection', wordCount: 80 },
      chunks: makeChunks(4, 'The selected words.'),
    });
    await startPlayback(1, true, 2);
    expect(playbackState.getState()).toMatchObject({
      status: 'error',
      error: { chunkIndex: 2 },
      scope: { kind: 'selection' },
    });

    wireInstantCompletion();
    synthesize.mockResolvedValue({ audioData: new ArrayBuffer(1), format: 'mp3' });
    vi.mocked(getProviders).mockResolvedValue([
      {
        id: 'retry-position',
        providerId: 'openai',
        name: 'Personal',
        apiKey: 'repaired-fixture-key',
        baseUrl: 'https://repaired.example/v1',
        extraParams: { model: 'repaired-model' },
      },
    ]);
    synthesize.mockClear();
    mockSendTabMessage.mockClear();
    await retryPlayback();
    expect(synthesize.mock.calls[0][2]).toMatchObject({
      apiKey: 'repaired-fixture-key',
      baseUrl: 'https://repaired.example/v1',
      extraParams: { model: 'repaired-model' },
    });
    const played = mockRuntimeSendMessage.mock.calls
      .filter(([m]) => m.type === MSG.OFFSCREEN_PLAY)
      .map(([m]) => m.chunkIndex);
    expect(played).toContain(2);
    expect(mockSendTabMessage).not.toHaveBeenCalledWith(
      1,
      expect.objectContaining({ type: MSG.EXTRACT_CONTENT }),
    );
    expect(playbackState.getState().error).toBeUndefined();
  });

  it('clamps a stale explicit resume index before synthesizing any chunk', async () => {
    const synthesize = vi.fn().mockRejectedValue(new Error('Fixture failure'));
    setupProvider({ config: { id: 'stale-position' }, synthesize });
    mockSendTabMessage.mockResolvedValue({
      url: 'https://example.com/shorter-page',
      scope: { kind: 'page', wordCount: 300 },
      chunks: Array.from({ length: 10 }, (_, i) => ({ text: `Chunk ${i}`, wordCount: 2 })),
    });
    await startPlayback(1, false, 15);
    expect(synthesize).toHaveBeenCalledWith(
      'Chunk 9',
      expect.anything(),
      expect.anything(),
      expect.anything(),
    );
    expect(playbackState.getState()).toMatchObject({
      status: 'error',
      currentChunkIndex: 9,
      error: { chunkIndex: 9 },
    });
  });

  it('does not overwrite a different default provider voice when changing the session voice', async () => {
    const synthesize = vi.fn().mockRejectedValue(new Error('Fixture failure'));
    setupProvider({
      config: { id: 'voice-switch' },
      voices: [
        { id: 'alloy', name: 'Alloy' },
        { id: 'echo', name: 'Echo' },
      ],
      synthesize,
    });
    mockSendTabMessage.mockResolvedValue({
      url: 'https://example.com/session-voice',
      chunks: makeChunks(1, 'Keep the session voice.'),
    });
    await startPlayback(1, false, 0);
    mockGetSettings.mockResolvedValue({ activeProviderGroup: 'mimo', activeVoiceId: 'Mia' });
    synthesize.mockResolvedValue({ audioData: new ArrayBuffer(1), format: 'mp3' });
    wireInstantCompletion();
    await changeVoice('echo');
    expect(saveSettings).not.toHaveBeenCalled();
    expect(synthesize).toHaveBeenLastCalledWith(
      'Keep the session voice.',
      { id: 'echo', name: 'Echo' },
      expect.objectContaining({ providerId: 'openai' }),
      expect.any(Object),
    );
  });

  it('plays and saves the replacement for a retired saved voice', async () => {
    const settings = {
      activeProviderGroup: 'openai',
      activeVoiceId: 'nova',
      playback: { defaultSpeed: 1, defaultVolume: 1 },
    };
    const synthesize = vi.fn().mockRejectedValue(new Error('Fixture failure'));
    setupProvider({
      config: { id: 'retired-voice' },
      settings,
      voices: [
        { id: 'marin', name: 'Marin' },
        { id: 'coral', name: 'Coral' },
      ],
      resolveVoiceId: (id) => (id === 'nova' ? 'coral' : id),
      synthesize,
    });
    mockSendTabMessage.mockResolvedValue({
      url: 'https://example.com/retired-voice',
      chunks: makeChunks(1, 'Hello there.'),
    });
    await startPlayback(1);
    expect(saveSettings).toHaveBeenCalledWith({ ...settings, activeVoiceId: 'coral' });
    expect(synthesize.mock.calls[0][1]).toEqual({ id: 'coral', name: 'Coral' });
    expect(playbackState.getState().voiceId).toBe('coral');
  });

  it('ignores stale failover resolution after another tab starts playback', async () => {
    const { getNextCandidate } = await import('./failover');
    let releaseCandidate!: (v: Parameters<typeof getNextCandidate>[0]['config'] | null) => void;
    vi.mocked(getNextCandidate).mockImplementationOnce(
      () =>
        new Promise((r) => {
          releaseCandidate = r;
        }),
    );
    const synthesize = vi
      .fn()
      .mockRejectedValueOnce(new ApiError('Rate limited', 429, 'openai', true))
      .mockResolvedValue({ audioData: new ArrayBuffer(1), format: 'mp3' });
    setupProvider({ config: { id: 'key-a', name: 'Key A' }, synthesize });
    mockSendTabMessage.mockResolvedValue({
      url: 'https://example.com/tab',
      chunks: makeChunks(1, 'Hello.'),
    });
    const first = startPlayback(1);
    await vi.waitFor(() => expect(releaseCandidate).toBeTypeOf('function'));
    wireInstantCompletion();
    await startPlayback(2);
    releaseCandidate({ id: 'key-b', providerId: 'openai', name: 'Key B', apiKey: 'b' });
    await first;
    expect(getActiveTab()).toBe(2);
    expect(playbackState.getState().configId).not.toBe('key-b');
  });

  it('does not let a delayed skipToChunk stop a newer startPlayback', async () => {
    let releaseContexts!: (v: unknown[]) => void;
    let blockNextContexts = false;
    let firstAttempt: number | undefined;
    const stopAttempts: Array<number | undefined> = [];
    const listeners = new Set<(m: unknown) => void>();
    mockRuntimeOnMessage.addListener.mockImplementation((l) => listeners.add(l));
    mockRuntimeOnMessage.removeListener.mockImplementation((l) => listeners.delete(l));
    (chrome.runtime.getContexts as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      if (blockNextContexts) {
        blockNextContexts = false;
        return new Promise((r) => {
          releaseContexts = r;
        });
      }
      return [{}];
    });
    mockRuntimeSendMessage.mockImplementation(
      async (m: { type: string; chunkIndex?: number; attemptId?: number }) => {
        if (m.type === MSG.OFFSCREEN_STOP) stopAttempts.push(m.attemptId);
        if (m.type === MSG.OFFSCREEN_PLAY) firstAttempt ??= m.attemptId;
        return { ok: true };
      },
    );
    const synthesize = vi.fn().mockResolvedValue({ audioData: new ArrayBuffer(1), format: 'mp3' });
    setupProvider({ config: { id: 'k' }, synthesize });
    mockSendTabMessage.mockResolvedValue({
      url: 'https://example.com/seek-race',
      chunks: makeChunks(2, 'Text.'),
    });
    const p1 = startPlayback(1);
    await vi.waitFor(() => expect(playbackState.getState().status).toBe('playing'));
    blockNextContexts = true;
    const seek = skipToChunk(1);
    await vi.waitFor(() => expect(releaseContexts).toBeTypeOf('function'));
    const p2 = startPlayback(2);
    await vi.waitFor(() => expect(getActiveTab()).toBe(2));
    await vi.waitFor(() => expect(playbackState.getState().status).toBe('playing'));
    const stopsBefore = stopAttempts.length;
    releaseContexts([{}]);
    await seek;
    expect(stopAttempts).toHaveLength(stopsBefore);
    // A stale CHUNK_COMPLETE from attempt 1 must not complete attempt 2
    for (const l of listeners)
      l({ type: MSG.CHUNK_COMPLETE, chunkIndex: 0, attemptId: firstAttempt });
    await Promise.resolve();
    expect(playbackState.getState().currentChunkIndex).toBe(0);
    stopPlayback();
    await Promise.all([p1, p2]);
    expect(getActiveTab()).toBe(2);
  });

  it('does not let a stale initSession error classification abort a newer tab', async () => {
    let releaseLookup!: (v: unknown) => void;
    setupProvider({ config: { id: 'k' } });
    mockGetProvider.mockReturnValueOnce({
      listVoices: vi.fn().mockRejectedValue(new Error('Init failed')),
      synthesize: vi.fn(),
    });
    mockGetActiveProvider.mockImplementationOnce(async () => ({
      id: 'k',
      providerId: 'openai',
      name: 'OpenAI',
      apiKey: 'k',
    }));
    mockGetActiveProvider.mockImplementationOnce(
      () =>
        new Promise((r) => {
          releaseLookup = r;
        }),
    );
    const p1 = startPlayback(1);
    await vi.waitFor(() => expect(releaseLookup).toBeTypeOf('function'));
    mockSendTabMessage.mockResolvedValue({
      url: 'https://example.com/tab2',
      chunks: makeChunks(1, 'Tab 2.'),
    });
    setupProvider({
      config: { id: 'k2' },
      synthesize: vi.fn().mockResolvedValue({ audioData: new ArrayBuffer(1), format: 'mp3' }),
    });
    mockRuntimeSendMessage.mockResolvedValue({ ok: true });
    const p2 = startPlayback(2);
    await vi.waitFor(() => expect(playbackState.getState().status).toBe('playing'));
    releaseLookup({ id: 'k', providerId: 'openai', name: 'OpenAI', apiKey: 'k' });
    await p1;
    expect(playbackState.getState().status).toBe('playing');
    expect(getActiveTab()).toBe(2);
    stopPlayback();
    await p2;
  });

  it('transitions retry to error when offscreen decode fails and ignores stale seek errors', async () => {
    const synthesize = vi
      .fn()
      .mockRejectedValueOnce(new Error('Transient failure'))
      .mockResolvedValue({ audioData: new ArrayBuffer(1), format: 'mp3' });
    setupProvider({ config: { id: 'k' }, synthesize });
    mockSendTabMessage.mockResolvedValue({
      url: 'https://example.com/retry-decode',
      chunks: makeChunks(2, 'Hello.'),
    });
    await startPlayback(1, false, 0);
    expect(playbackState.getState().status).toBe('error');

    mockRuntimeSendMessage.mockImplementation(async (m: { type: string }) =>
      m.type === MSG.OFFSCREEN_PLAY ? { error: 'Decode failed' } : { ok: true },
    );
    await retryPlayback();
    expect(playbackState.getState().status).toBe('error');

    // A rejected seek on tab 1 after tab 2 starts must not fail tab 2
    let rejectStop!: (e: Error) => void;
    let blockStop = false;
    mockRuntimeSendMessage.mockImplementation(async (m: { type: string }) => {
      if (m.type === MSG.OFFSCREEN_STOP && blockStop) {
        blockStop = false;
        return new Promise((_, rej) => {
          rejectStop = rej;
        });
      }
      return { ok: true };
    });
    const p1 = startPlayback(1, false, 0);
    await vi.waitFor(() => expect(playbackState.getState().status).toBe('playing'));
    blockStop = true;
    const seek = skipToChunk(1);
    await vi.waitFor(() => expect(rejectStop).toBeTypeOf('function'));
    const p2 = startPlayback(2, false, 0);
    await vi.waitFor(() => expect(getActiveTab()).toBe(2));
    await vi.waitFor(() => expect(playbackState.getState().status).toBe('playing'));
    rejectStop(new Error('Offscreen stop failed'));
    await seek;
    expect(playbackState.getState().status).toBe('playing');
    expect(getActiveTab()).toBe(2);
    stopPlayback();
    await Promise.all([p1, p2]);
  });

  it('ignores stale worker completion, tolerates failed progress reads, and guards same-tab voice lookup failures', async () => {
    const { getProgress } = await import('@shared/storage');
    vi.mocked(getProgress).mockRejectedValueOnce(new Error('Storage unavailable'));
    let rejectVoices!: (e: Error) => void;
    let firstAttempt: number | undefined;
    const listeners = new Set<(m: unknown) => void>();
    mockRuntimeOnMessage.addListener.mockImplementation((l) => listeners.add(l));
    mockRuntimeOnMessage.removeListener.mockImplementation((l) => listeners.delete(l));
    mockRuntimeSendMessage.mockImplementation(async (m: { type: string; attemptId?: number }) => {
      if (m.type === MSG.OFFSCREEN_PLAY) firstAttempt ??= m.attemptId;
      return { ok: true };
    });
    const listVoices = vi
      .fn()
      .mockResolvedValueOnce([{ id: 'alloy', name: 'Alloy' }])
      .mockImplementationOnce(
        () =>
          new Promise((_, rej) => {
            rejectVoices = rej;
          }),
      );
    mockGetActiveProvider.mockResolvedValue({
      id: 'k',
      providerId: 'openai',
      name: 'OpenAI',
      apiKey: 'k',
    });
    mockGetSettings.mockResolvedValue({
      activeProviderGroup: 'openai',
      activeVoiceId: 'alloy',
      playback: { defaultSpeed: 1, defaultVolume: 1 },
    });
    mockGetProvider.mockReturnValue({
      name: 'OpenAI',
      listVoices,
      synthesize: vi.fn().mockResolvedValue({ audioData: new ArrayBuffer(1), format: 'mp3' }),
    });
    mockSendTabMessage.mockResolvedValue({
      url: 'https://example.com/guards',
      chunks: makeChunks(2, 'Hello.'),
    });

    const p = startPlayback(1);
    await vi.waitFor(() => expect(playbackState.getState().status).toBe('playing'));
    // Delayed CHUNK_COMPLETE with retired or missing workerId must be ignored
    for (const l of listeners) {
      l({
        type: MSG.CHUNK_COMPLETE,
        chunkIndex: 0,
        attemptId: firstAttempt,
        workerId: 'old-worker',
      });
      l({ type: MSG.CHUNK_COMPLETE, chunkIndex: 0, attemptId: firstAttempt });
    }
    await Promise.resolve();
    expect(playbackState.getState().currentChunkIndex).toBe(0);

    // A delayed voice lookup failure must not abort a newer same-tab seek
    const voiceReq = changeVoice('echo');
    await vi.waitFor(() => expect(rejectVoices).toBeTypeOf('function'));
    const seek = skipToChunk(1);
    await vi.waitFor(() => expect(playbackState.getState().currentChunkIndex).toBe(1));
    await vi.waitFor(() => expect(playbackState.getState().status).toBe('playing'));
    rejectVoices(new Error('Voice list failed'));
    await voiceReq;
    expect(playbackState.getState().status).toBe('playing');
    expect(playbackState.getState().currentChunkIndex).toBe(1);
    stopPlayback();
    await Promise.all([p, seek]);
  });
});
