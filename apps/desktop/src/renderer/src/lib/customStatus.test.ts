import { describe, expect, it } from 'vitest';
import {
  MAX_RECENT_STATUSES,
  formatStatusExpiry,
  formatStatusLine,
  isStatusExpired,
  nearestExpiryChoice,
  parseStatusCommand,
  pushRecentStatus,
  removeRecentStatus,
  resolveExpiryTimestamp,
  resolveRecentStatuses,
} from './customStatus';

const GAMEPAD = String.fromCodePoint(0x1f3ae);
const SLEEP = String.fromCodePoint(0x1f634);

describe('resolveExpiryTimestamp', () => {
  it('offsets from now for the duration presets', () => {
    const now = Date.parse('2026-08-24T10:00:00Z');
    expect(resolveExpiryTimestamp('30m', now)).toBe(now + 30 * 60_000);
    expect(resolveExpiryTimestamp('4h', now)).toBe(now + 4 * 60 * 60_000);
  });

  it('returns null for never', () => {
    expect(resolveExpiryTimestamp('never', Date.now())).toBeNull();
  });

  it('resolves "today" to the LOCAL end of day, not now + 24h', () => {
    const now = new Date(2026, 7, 24, 10, 0, 0).getTime();
    const end = resolveExpiryTimestamp('today', now)!;
    const asDate = new Date(end);
    expect(asDate.getHours()).toBe(23);
    expect(asDate.getMinutes()).toBe(59);
    expect(asDate.getDate()).toBe(24);
    expect(end - now).toBeLessThan(24 * 60 * 60_000);
  });

  it('keeps "today" on the same day late at night — minutes away, not tomorrow', () => {
    const now = new Date(2026, 7, 24, 23, 50, 0).getTime();
    const end = resolveExpiryTimestamp('today', now)!;
    expect(new Date(end).getDate()).toBe(24);
    expect(end - now).toBeLessThan(11 * 60_000);
  });

  it('handles a month boundary', () => {
    const now = new Date(2026, 7, 31, 22, 0, 0).getTime();
    const end = resolveExpiryTimestamp('today', now)!;
    const asDate = new Date(end);
    expect(asDate.getMonth()).toBe(7);
    expect(asDate.getDate()).toBe(31);
  });
});

describe('formatStatusExpiry', () => {
  const now = Date.parse('2026-08-24T10:00:00Z');

  it('renders hours and minutes', () => {
    expect(formatStatusExpiry(now + 3 * 60 * 60_000, now)).toBe('3h');
    expect(formatStatusExpiry(now + 24 * 60_000, now)).toBe('24m');
    expect(formatStatusExpiry(now + 90 * 60_000, now)).toBe('1h');
  });

  it('floors sub-minute remainders rather than showing 0m', () => {
    expect(formatStatusExpiry(now + 30_000, now)).toBe('<1m');
  });

  it('renders nothing for no deadline or a passed one', () => {
    expect(formatStatusExpiry(null, now)).toBe('');
    expect(formatStatusExpiry(now - 1, now)).toBe('');
    expect(formatStatusExpiry(now, now)).toBe('');
  });
});

describe('isStatusExpired', () => {
  const now = 1_000_000;
  it('treats null as never expiring', () => {
    expect(isStatusExpired(null, now)).toBe(false);
  });
  it('is inclusive at the deadline', () => {
    expect(isStatusExpired(now, now)).toBe(true);
    expect(isStatusExpired(now + 1, now)).toBe(false);
  });
});

describe('nearestExpiryChoice', () => {
  const now = new Date(2026, 7, 24, 10, 0, 0).getTime();

  it('maps null to never', () => {
    expect(nearestExpiryChoice(null, now)).toBe('never');
  });

  it('picks the closest preset and never returns never for a real deadline', () => {
    expect(nearestExpiryChoice(now + 29 * 60_000, now)).toBe('30m');
    expect(nearestExpiryChoice(now + 4 * 60 * 60_000, now)).toBe('4h');
    // 13:59 today is far closer to end-of-day than to +30m.
    expect(nearestExpiryChoice(resolveExpiryTimestamp('today', now), now)).toBe('today');
  });
});

describe('pushRecentStatus', () => {
  const a = { emoji: GAMEPAD, text: 'ranked' };
  const b = { emoji: SLEEP, text: 'sleeping' };
  const c = { emoji: '', text: 'brb' };

  it('adds most-recent-first', () => {
    expect(pushRecentStatus([a], b)).toEqual([b, a]);
  });

  it('moves an existing status to the front instead of duplicating it', () => {
    expect(pushRecentStatus([a, b, c], b)).toEqual([b, a, c]);
  });

  it('treats emoji and text together as the identity', () => {
    const sameTextDifferentEmoji = { emoji: SLEEP, text: 'ranked' };
    expect(pushRecentStatus([a], sameTextDifferentEmoji)).toEqual([sameTextDifferentEmoji, a]);
  });

  it('caps the list at MAX_RECENT_STATUSES', () => {
    const many = Array.from({ length: MAX_RECENT_STATUSES + 3 }, (_, i) => ({
      emoji: '',
      text: `s${i}`,
    }));
    const result = many.reduce((list, s) => pushRecentStatus(list, s), [] as typeof many);
    expect(result).toHaveLength(MAX_RECENT_STATUSES);
    expect(result[0]!.text).toBe(`s${many.length - 1}`);
  });

  it('never mutates the input', () => {
    const list = [a];
    pushRecentStatus(list, b);
    expect(list).toEqual([a]);
  });
});

describe('removeRecentStatus', () => {
  const a = { emoji: GAMEPAD, text: 'ranked' };
  const b = { emoji: SLEEP, text: 'sleeping' };
  const c = { emoji: '', text: 'brb' };

  it('drops only the matching entry', () => {
    expect(removeRecentStatus([a, b, c], b)).toEqual([a, c]);
  });

  it('matches on emoji AND text together, like the dedupe key', () => {
    expect(removeRecentStatus([a, b], { emoji: SLEEP, text: 'ranked' })).toEqual([a, b]);
  });

  it('is a no-op for a status that is not in the list', () => {
    expect(removeRecentStatus([a], c)).toEqual([a]);
    expect(removeRecentStatus([], a)).toEqual([]);
  });

  it('never mutates the input', () => {
    const list = [a, b];
    removeRecentStatus(list, a);
    expect(list).toEqual([a, b]);
  });
});

describe('resolveRecentStatuses', () => {
  it('drops malformed entries one by one, and a list that is not a list', () => {
    const brb = { emoji: '', text: 'brb' };
    expect(resolveRecentStatuses([brb, { emoji: 'x', text: '' }, null, 'brb'])).toEqual([brb]);
    expect(resolveRecentStatuses('brb')).toEqual([]);
  });
});

describe('formatStatusLine', () => {
  it('joins both halves, or renders whichever exists alone', () => {
    expect(formatStatusLine(GAMEPAD, 'ranked')).toBe(`${GAMEPAD} ranked`);
    expect(formatStatusLine(GAMEPAD, '')).toBe(GAMEPAD);
    expect(formatStatusLine('', 'brb')).toBe('brb');
    expect(formatStatusLine('', '')).toBe('');
  });
});

describe('parseStatusCommand', () => {
  it('splits a leading emoji from the text', () => {
    expect(parseStatusCommand('🎮 Playing Valorant')).toEqual({ emoji: '🎮', text: 'Playing Valorant' });
    expect(parseStatusCommand('  🎮Playing  ')).toEqual({ emoji: '🎮', text: 'Playing' });
  });

  it('takes an emoji alone, or text alone', () => {
    expect(parseStatusCommand('🎮')).toEqual({ emoji: '🎮', text: '' });
    expect(parseStatusCommand('brb 🎮')).toEqual({ emoji: '', text: 'brb 🎮' });
  });

  it('is null when nothing is left', () => {
    expect(parseStatusCommand('')).toBeNull();
    expect(parseStatusCommand('   ')).toBeNull();
  });

  it('clamps long text', () => {
    expect(parseStatusCommand('x'.repeat(500))!.text.length).toBeLessThan(500);
  });
});
