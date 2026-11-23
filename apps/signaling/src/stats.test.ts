import { afterEach, describe, expect, it, vi } from 'vitest';
import { countStat, formatStats, observeConnections, startStatsLog } from './stats';

afterEach(() => vi.useRealTimers());

describe('stats', () => {
  it('formats a known snapshot', () => {
    expect(
      formatStats({
        joins: 5, roomJoins: 7, relinks: 2, rejectCapacity: 1, rejectPerIp: 3, rejectRateLimit: 4, rejectSecret: 6, rejectOutdated: 10, rejectIdentity: 11, rejectNotHosted: 12, rejectSpaceFull: 13, rejectConnRate: 14,
        peakConnections: 9, lastConnections: 8,
      }),
    ).toBe('[stats] 1h joins=5 roomJoins=7 relinks=2 rejected capacity=1 perIp=3 rateLimit=4 secret=6 outdated=10 identity=11 notHosted=12 spaceFull=13 connRate=14 connections now=8 peak=9');
  });

  it('prints each hour, then resets counters and restarts the peak at the last count', () => {
    vi.useFakeTimers();
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const stop = startStatsLog();
    countStat('joins');
    countStat('joins');
    observeConnections(5);
    observeConnections(2);
    vi.advanceTimersByTime(3_600_000);
    expect(log).toHaveBeenLastCalledWith(expect.stringContaining('joins=2'));
    expect(log).toHaveBeenLastCalledWith(expect.stringContaining('now=2 peak=5'));
    vi.advanceTimersByTime(3_600_000);
    expect(log).toHaveBeenLastCalledWith(expect.stringContaining('joins=0'));
    expect(log).toHaveBeenLastCalledWith(expect.stringContaining('now=2 peak=2'));
    stop();
    log.mockRestore();
  });
});
