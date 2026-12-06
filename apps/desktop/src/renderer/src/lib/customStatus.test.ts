import { describe, expect, it } from 'vitest';
import {
  formatStatusExpiry,
  formatStatusLine,
  isStatusExpired,
  nearestExpiryChoice,
  parseStatusCommand,
  resolveExpiryTimestamp,
  statusLineOf,
} from './customStatus';

const GAMEPAD = String.fromCodePoint(0x1f3ae);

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

  it('keeps "today" on the same day late at night: minutes away, not tomorrow', () => {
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

describe('statusLineOf', () => {
  const custom = { emoji: GAMEPAD, text: 'ranked' };

  it('shows whichever came last, and keeps the other for the tooltip', () => {
    expect(statusLineOf(custom, { name: 'Hades', leads: true })).toEqual({ emoji: '', text: 'Playing Hades', game: true, other: `${GAMEPAD} ranked` });
    expect(statusLineOf(custom, { name: 'Hades', leads: false })).toEqual({ emoji: GAMEPAD, text: 'ranked', game: false, other: 'Playing Hades' });
  });

  it('shows a game that no longer leads when there is no custom status', () => {
    expect(statusLineOf(null, { name: 'Hades', leads: false })).toEqual({ emoji: '', text: 'Playing Hades', game: true, other: '' });
    expect(statusLineOf(null, null)).toEqual({ emoji: '', text: '', game: false, other: '' });
  });
});
