import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MSG, type ExtensionMessage } from '@shared/messages';
import { routeMessage } from './message-router';

const orch = vi.hoisted(() => ({
  startPlayback: vi.fn(),
  failPlayback: vi.fn(),
  retryPlayback: vi.fn().mockResolvedValue(undefined),
  changeVoice: vi.fn().mockResolvedValue(undefined),
  ensureContentScript: vi.fn().mockResolvedValue(undefined),
  stopPlayback: vi.fn(),
  pausePlayback: vi.fn(),
  resumePlayback: vi.fn(),
  skipForward: vi.fn(),
  skipBackward: vi.fn(),
  skipToChunk: vi.fn(),
  setSpeed: vi.fn(),
  setVolume: vi.fn(),
  getActiveTab: vi.fn(),
  getCurrentAttempt: vi.fn().mockReturnValue(1),
  isCurrentAttempt: vi.fn().mockReturnValue(true),
  handlePlaybackProgress: vi.fn().mockReturnValue(true),
}));
const failover = vi.hoisted(() => ({
  markFailed: vi.fn(),
  getAllHealth: vi.fn(),
  clearHealth: vi.fn(),
}));
const mockTabs = { query: vi.fn(), sendMessage: vi.fn(), create: vi.fn() };
const mockRuntime = {
  sendMessage: vi.fn(),
  openOptionsPage: vi.fn(),
  getURL: (p: string) => 'chrome-extension://test/' + p,
};

vi.mock('./orchestrator', () => orch);
vi.mock('./failover', () => failover);
vi.mock('@providers/registry', () => ({ getProvider: vi.fn() }));
vi.mock('@shared/storage', () => ({ getProviders: vi.fn() }));
vi.stubGlobal('chrome', { tabs: mockTabs, runtime: mockRuntime });

const send = (message: ExtensionMessage) =>
  new Promise<unknown>((resolve) => routeMessage(message, {}, resolve));

describe('routeMessage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('handles MSG.PLAY with and without an active tab, selection flag, and async errors', async () => {
    mockTabs.query.mockResolvedValue([]);
    expect(await send({ type: MSG.PLAY })).toEqual({ error: 'No active tab' });

    mockTabs.query.mockResolvedValue([{ id: 42 }]);
    orch.startPlayback.mockResolvedValue(undefined);
    expect(await send({ type: MSG.PLAY })).toEqual({ ok: true });
    expect(orch.startPlayback).toHaveBeenCalledWith(42, undefined, undefined, undefined);

    expect(await send({ type: MSG.PLAY, fromSelection: true })).toEqual({ ok: true });
    expect(orch.startPlayback).toHaveBeenCalledWith(42, true, undefined, undefined);

    orch.startPlayback
      .mockRejectedValueOnce(new Error('No provider'))
      .mockRejectedValueOnce('string-error');
    expect(await send({ type: MSG.PLAY })).toEqual({ ok: true });
    orch.getCurrentAttempt.mockReturnValueOnce(1).mockReturnValueOnce(2);
    expect(await send({ type: MSG.PLAY })).toEqual({ ok: true });
    await Promise.resolve();
    expect(orch.failPlayback).toHaveBeenCalledTimes(1);
  });

  it('handles MSG.STOP with and without an active tab', async () => {
    orch.getActiveTab.mockReturnValue(null);
    expect(await send({ type: MSG.STOP })).toEqual({ ok: true });
    expect(orch.stopPlayback).toHaveBeenCalled();

    orch.getActiveTab.mockReturnValue(42);
    mockTabs.sendMessage.mockResolvedValue(undefined);
    await send({ type: MSG.STOP });
    expect(mockTabs.sendMessage).toHaveBeenCalledWith(42, { type: MSG.STOP });
  });

  it.each<[ExtensionMessage, keyof typeof orch, unknown[]]>([
    [{ type: MSG.PAUSE }, 'pausePlayback', []],
    [{ type: MSG.RESUME }, 'resumePlayback', []],
    [{ type: MSG.SET_SPEED, speed: 1.5 }, 'setSpeed', [1.5]],
    [{ type: MSG.SET_VOLUME, volume: 0.8 }, 'setVolume', [0.8]],
    [{ type: MSG.SKIP_FORWARD }, 'skipForward', []],
    [{ type: MSG.SKIP_BACKWARD }, 'skipBackward', []],
    [{ type: MSG.SEEK_TO_CHUNK, chunkIndex: 5 }, 'skipToChunk', [5]],
  ])('dispatches %j to %s', async (msg, fn, args) => {
    orch[fn].mockResolvedValue?.(undefined);
    expect(await send(msg)).toEqual({ ok: true });
    expect(orch[fn]).toHaveBeenCalledWith(...args);
  });

  it('relays playback progress, handles health queries, and rejects unknown messages', async () => {
    expect(await send({ type: 'UNKNOWN_TYPE' } as never)).toEqual({
      error: 'Unknown message type',
    });

    orch.getActiveTab.mockReturnValue(42);
    mockTabs.sendMessage.mockResolvedValue(undefined);
    expect(
      await send({ type: MSG.PLAYBACK_PROGRESS, currentTime: 1.5, duration: 3, chunkIndex: 2 }),
    ).toEqual({ ok: true });
    expect(orch.handlePlaybackProgress).toHaveBeenCalledWith(1.5, 3, 2, undefined, undefined);
    expect(mockTabs.sendMessage).toHaveBeenCalledWith(
      42,
      expect.objectContaining({ type: MSG.PLAYBACK_PROGRESS, chunkIndex: 2 }),
    );
    orch.isCurrentAttempt.mockReturnValueOnce(false);
    mockTabs.sendMessage.mockClear();
    expect(await send({ type: MSG.CHUNK_COMPLETE, chunkIndex: 2, attemptId: 1 })).toEqual({
      ok: true,
    });
    expect(mockTabs.sendMessage).not.toHaveBeenCalled();

    const health = { 'config-1': { status: 'healthy', failCount: 0 } };
    failover.getAllHealth.mockReturnValue(health);
    expect(await send({ type: MSG.GET_PROVIDER_HEALTH })).toEqual(health);
    expect(await send({ type: MSG.RESET_PROVIDER_HEALTH, configId: 'config-1' })).toEqual({
      ok: true,
    });
    expect(failover.clearHealth).toHaveBeenCalledWith('config-1');
  });

  it('returns the provider failure reason from a real synthesis test', async () => {
    const { getProvider } = await import('@providers/registry');
    vi.mocked(getProvider).mockReturnValue({
      listVoices: vi.fn().mockResolvedValue([{ id: 'alloy', name: 'Alloy' }]),
      synthesize: vi.fn().mockRejectedValue(new Error('Account quota exhausted')),
    } as never);
    expect(
      await send({
        type: MSG.TEST_KEY,
        config: { id: 'key', providerId: 'openai', name: 'My key', apiKey: 'fixture' },
      }),
    ).toEqual({ ok: false, error: 'Account quota exhausted' });
  });

  it('opens setup in the background for an in-page request', async () => {
    mockTabs.create.mockResolvedValue({});
    expect(await send({ type: MSG.OPEN_SETUP })).toEqual({ ok: true });
    expect(mockTabs.create).toHaveBeenCalledWith({
      url: 'chrome-extension://test/src/onboarding/index.html',
    });
  });
});
