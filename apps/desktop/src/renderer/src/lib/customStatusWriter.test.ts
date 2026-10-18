// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearCustomStatus, setCustomStatus } from './customStatusWriter';
import { readSetting, writeSettings } from './settings';

const GAMEPAD = String.fromCodePoint(0x1f3ae);

describe('setCustomStatus', () => {
  const NOW = new Date('2026-10-18T12:00:00').getTime();
  const stored = () => [readSetting('customStatusEmoji'), readSetting('customStatusText'), readSetting('customStatusExpiresAt')];

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    writeSettings({ customStatusEmoji: GAMEPAD, customStatusText: 'ranked', customStatusExpiresAt: NOW + 5 * 60_000 });
  });
  afterEach(() => vi.useRealTimers());

  it('resolves a preset deadline from now', () => {
    setCustomStatus({ emoji: '', text: 'Lunch' }, '30m');
    expect(stored()).toEqual(['', 'Lunch', NOW + 30 * 60_000]);
  });

  it("keeps the deadline the status has on 'keep'", () => {
    setCustomStatus({ emoji: GAMEPAD, text: 'casual' }, 'keep');
    expect(stored()).toEqual([GAMEPAD, 'casual', NOW + 5 * 60_000]);
  });

  it('clears both halves and the deadline for a status that sanitizes to nothing, and on clear', () => {
    setCustomStatus({ emoji: 'not an emoji', text: '   ' }, '4h');
    expect(stored()).toEqual(['', '', null]);

    writeSettings({ customStatusText: 'Busy', customStatusExpiresAt: NOW + 60_000 });
    clearCustomStatus();
    expect(stored()).toEqual(['', '', null]);
  });
});
