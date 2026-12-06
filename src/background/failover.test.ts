import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  markFailed,
  isHealthy,
  getHealth,
  getAllHealth,
  clearHealth,
  resetAllHealth,
  getCooldownDuration,
} from './failover';
import { ApiError } from '@shared/api-error';

describe('failover', () => {
  beforeEach(() => {
    resetAllHealth();
    vi.useRealTimers();
  });

  it.each([
    [429, undefined, 60_000],
    [403, undefined, 300_000],
    [500, undefined, 30_000],
    [0, undefined, 30_000],
    [429, 120_000, 120_000],
  ] as const)(
    'computes cooldown for status %s (retryAfter=%s) as %s ms',
    (status, retryAfter, expected) => {
      vi.useFakeTimers();
      const now = Date.now();
      vi.setSystemTime(now);
      const err = new ApiError('err', status, 'mimo', true, retryAfter);
      expect(getCooldownDuration(err)).toBe(expected);
      markFailed('config-1', err);
      expect(getHealth('config-1')).toMatchObject({
        status: 'cooldown',
        cooldownUntil: now + expected,
        failCount: 1,
        lastError: { message: 'err', status, timestamp: now },
      });
    },
  );

  it('marks 401 as permanently failed and increments failCount across failures', () => {
    markFailed('bad-key', new ApiError('unauthorized', 401, 'mimo', false));
    expect(getHealth('bad-key')).toMatchObject({ status: 'failed', cooldownUntil: undefined });
    expect(isHealthy('bad-key')).toBe(false);

    markFailed('flaky', new ApiError('err1', 500, 'mimo', true));
    markFailed('flaky', new ApiError('err2', 500, 'mimo', true));
    markFailed('flaky', new ApiError('err3', 500, 'mimo', true));
    expect(getHealth('flaky').failCount).toBe(3);
    expect(isHealthy('flaky')).toBe(false);
  });

  it('auto-expires cooldowns, resets failCount/cooldownUntil, and tracks unknown configs as healthy', () => {
    vi.useFakeTimers();
    expect(isHealthy('unknown')).toBe(true);
    markFailed('c1', new ApiError('rate limited', 429, 'mimo', true));
    expect(isHealthy('c1')).toBe(false);
    vi.advanceTimersByTime(60_001);
    expect(isHealthy('c1')).toBe(true);
    expect(getHealth('c1')).toMatchObject({
      status: 'healthy',
      failCount: 0,
      cooldownUntil: undefined,
    });
  });

  it('lists, clears, and resets health records while expiring stale cooldowns', () => {
    vi.useFakeTimers();
    markFailed('a', new ApiError('err', 500, 'mimo', true));
    markFailed('b', new ApiError('err', 429, 'mimo', true));
    expect(getAllHealth()).toMatchObject({ a: { status: 'cooldown' }, b: { status: 'cooldown' } });

    vi.advanceTimersByTime(30_001);
    expect(getAllHealth().a.status).toBe('healthy');

    clearHealth('b');
    expect(isHealthy('b')).toBe(true);

    markFailed('a', new ApiError('err', 500, 'mimo', true));
    resetAllHealth();
    expect(isHealthy('a')).toBe(true);
    expect(getAllHealth().a.status).toBe('healthy');
  });
});
