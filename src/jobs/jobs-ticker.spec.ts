import { describe, expect, it } from 'vitest';
import { useRedis } from './job-queue';
import { retryDelayMs } from './jobs-ticker';

describe('jobs', () => {
  it('backs off exponentially, capped at an hour', () => {
    expect(retryDelayMs(30_000, 1)).toBe(30_000);
    expect(retryDelayMs(30_000, 3)).toBe(120_000);
    expect(retryDelayMs(30_000, 20)).toBe(3600_000);
  });
  it('uses Redis only when it is configured', () => {
    expect(useRedis({ REDIS_URL: 'redis://r' } as NodeJS.ProcessEnv)).toBe(true);
    expect(useRedis({} as NodeJS.ProcessEnv)).toBe(false);
  });
});
