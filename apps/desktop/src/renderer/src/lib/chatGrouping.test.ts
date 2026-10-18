import { describe, expect, it } from 'vitest';
import { CHAT_GROUP_GAP_MS } from './chatTypes';
import { decideGrouping, formatClock, formatDaySeparator, formatFullTimestamp } from './chatGrouping';

// A fixed local noon, so day-boundary cases don't depend on the runner's clock.
const noon = new Date(2026, 7, 22, 12, 0, 0).getTime();
const msg = (userId: string, at: number, replyTo?: string): { userId: string; at: number; replyTo?: string } => ({
  userId,
  at,
  replyTo,
});

describe('decideGrouping', () => {
  it('starts a group and a separator for the first message', () => {
    expect(decideGrouping(null, msg('a', noon))).toEqual({ startsGroup: true, daySeparator: noon });
  });

  it('continues a group for the same sender within the gap', () => {
    const cur = msg('a', noon + CHAT_GROUP_GAP_MS - 1);
    expect(decideGrouping(msg('a', noon), cur)).toEqual({ startsGroup: false, daySeparator: null });
  });

  it('breaks the group once the gap is exceeded', () => {
    const cur = msg('a', noon + CHAT_GROUP_GAP_MS + 1);
    expect(decideGrouping(msg('a', noon), cur)).toEqual({ startsGroup: true, daySeparator: null });
  });

  it('treats the gap boundary itself as still grouped', () => {
    const cur = msg('a', noon + CHAT_GROUP_GAP_MS);
    expect(decideGrouping(msg('a', noon), cur).startsGroup).toBe(false);
  });

  it('breaks the group when the sender changes', () => {
    expect(decideGrouping(msg('a', noon), msg('b', noon + 1000))).toEqual({
      startsGroup: true,
      daySeparator: null,
    });
  });

  it('breaks the group for a reply, so its chip has a header', () => {
    expect(decideGrouping(msg('a', noon), msg('a', noon + 1000, 'x:1'))).toEqual({
      startsGroup: true,
      daySeparator: null,
    });
  });

  it('emits a separator and breaks the group across a local-day boundary', () => {
    const beforeMidnight = new Date(2026, 7, 22, 23, 59, 0).getTime();
    const afterMidnight = new Date(2026, 7, 23, 0, 1, 0).getTime();
    expect(decideGrouping(msg('a', beforeMidnight), msg('a', afterMidnight))).toEqual({
      startsGroup: true,
      daySeparator: afterMidnight,
    });
  });

  it('ignores a backwards timestamp jump instead of faking a separator', () => {
    // Timestamps are per-receiver clocks, and a persisted log can be replayed
    // beside live messages: a backwards jump must not render "Yesterday"
    // mid-conversation or split an otherwise continuous run.
    const earlier = new Date(2026, 7, 21, 12, 0, 0).getTime();
    expect(decideGrouping(msg('a', noon), msg('a', earlier))).toEqual({
      startsGroup: false,
      daySeparator: null,
    });
  });

  it('still breaks on sender change even with a backwards jump', () => {
    const earlier = noon - 60_000;
    expect(decideGrouping(msg('a', noon), msg('b', earlier)).startsGroup).toBe(true);
  });
});

describe('formatDaySeparator', () => {
  it('labels today and yesterday', () => {
    expect(formatDaySeparator(noon, noon)).toBe('Today');
    const yesterday = new Date(2026, 7, 21, 9, 0, 0).getTime();
    expect(formatDaySeparator(yesterday, noon)).toBe('Yesterday');
  });

  it('falls back to a date for anything older', () => {
    const older = new Date(2026, 7, 1, 9, 0, 0).getTime();
    const label = formatDaySeparator(older, noon);
    expect(label).not.toBe('Today');
    expect(label).not.toBe('Yesterday');
    // Locale-dependent formatting, so assert it named the right day, not an exact string.
    expect(label).toMatch(/2026/);
  });

  it('handles a month boundary for yesterday', () => {
    const firstOfMonth = new Date(2026, 8, 1, 0, 30, 0).getTime();
    const lastOfPrevMonth = new Date(2026, 7, 31, 23, 30, 0).getTime();
    expect(formatDaySeparator(lastOfPrevMonth, firstOfMonth)).toBe('Yesterday');
  });
});

describe('clocks', () => {
  const evening = new Date(2026, 7, 22, 18, 5, 0).getTime();

  it('follows the chosen clock, whatever the locale', () => {
    expect(formatClock(evening, '24h')).toMatch(/18.05/);
    expect(formatClock(evening, '12h')).toMatch(/06.05|6.05/);
    expect(formatFullTimestamp(evening, '24h')).toMatch(/18.05/);
    expect(formatFullTimestamp(evening, '12h')).not.toMatch(/18.05/);
  });
});
