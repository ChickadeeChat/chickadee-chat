// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, act, cleanup } from '@testing-library/react';
import { readSettingsBackup, resetSettingsPatch, SETTINGS_BACKUP_KIND, type CustomStatus } from '@chickadee/shared';
import type { SetMirror } from '../lib/localPeer';

// The settings store reads window.chickadee at module load, so the bridge has to
// be stubbed BEFORE the dynamic import (jsdom's localStorage is unusable here).
// Same pattern as lib/settings.test.ts.
let mod: typeof import('./useCustomStatus');
let writeSetting: typeof import('../lib/settings').writeSetting;
let writeSettings: typeof import('../lib/settings').writeSettings;
let useSetting: typeof import('./useSetting').useSetting;
const saveSettings = vi.fn();

beforeAll(async () => {
  window.chickadee = {
    settings: { userId: 'u-test' },
    saveSettings,
  } as unknown as typeof window.chickadee;
  mod = await import('./useCustomStatus');
  ({ writeSetting, writeSettings } = await import('../lib/settings'));
  ({ useSetting } = await import('./useSetting'));
});

const GAMEPAD = String.fromCodePoint(0x1f3ae);
const STATUS: CustomStatus = { emoji: GAMEPAD, text: 'ranked' };

beforeEach(() => {
  vi.useFakeTimers();
  // The store is a module-level singleton, so every test starts from the same presence.
  writeSettings({
    status: 'online',
    customStatusEmoji: '',
    customStatusText: '',
    customStatusExpiresAt: null,
    rememberRecentStatuses: true,
    recentCustomStatuses: [],
  });
  saveSettings.mockClear();
});
afterEach(() => {
  // Unmounted, or a hook left behind would keep following the store into the next test.
  cleanup();
  vi.useRealTimers();
});

/**
 * Render App's hook beside the leaves' readers (the status setting and our custom
 * status), with a spy that records each mirror set as the message it goes out as,
 * and the module writers alongside.
 */
function setup(focused = true) {
  const send = vi.fn();
  const setMirror = ((type: string, payload: object) => send({ type, ...payload })) as SetMirror;
  const { result, rerender } = renderHook(
    ({ f }: { f: boolean }) => {
      mod.useCustomStatus(setMirror, f);
      const [selfStatus, applyStatus] = useSetting('status');
      return {
        selfStatus,
        applyStatus,
        ...mod.useOwnCustomStatus(),
        applyCustomStatus: mod.applyCustomStatus,
        removeRecentStatus: mod.removeRecentStatus,
      };
    },
    { initialProps: { f: focused } },
  );
  return { send, result, rerender };
}

describe('useCustomStatus — sending both halves together', () => {
  it('sends the enum AND the custom status on a presence change', () => {
    const { send, result } = setup();
    act(() => result.current.applyCustomStatus(STATUS, null));
    send.mockClear();
    act(() => result.current.applyStatus('dnd'));
    expect(send).toHaveBeenCalledWith({
      type: 'status-state',
      status: 'dnd',
      customStatus: STATUS,
    });
  });

  it('sends the current enum alongside a new custom status', () => {
    const { send, result } = setup();
    act(() => result.current.applyStatus('away'));
    send.mockClear();
    act(() => result.current.applyCustomStatus(STATUS, null));
    expect(send).toHaveBeenCalledWith({
      type: 'status-state',
      status: 'away',
      customStatus: STATUS,
    });
  });

  it('announces a change once, and nothing for a render that changed nothing', () => {
    const { send, result, rerender } = setup();
    act(() => result.current.applyCustomStatus(STATUS, null));
    send.mockClear();

    act(() => result.current.applyStatus('dnd'));
    expect(send).toHaveBeenCalledTimes(1);
    // App re-renders often; each must not re-send presence.
    rerender({ f: true });
    expect(send).toHaveBeenCalledTimes(1);
  });
});

const backup = (settings: object): unknown => ({
  kind: SETTINGS_BACKUP_KIND,
  version: 1,
  exportedAt: '2026-09-18T00:00:00.000Z',
  settings,
});

describe('useCustomStatus — writes from outside the hook', () => {
  it('Reset reaches the live status and the room, keeping the custom status it preserves', () => {
    const { send, result } = setup();
    act(() => result.current.applyCustomStatus(STATUS, null));
    act(() => result.current.applyStatus('dnd'));
    send.mockClear();

    act(() => writeSettings(resetSettingsPatch()));
    expect(result.current.selfStatus).toBe('online');
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({ type: 'status-state', status: 'online', customStatus: STATUS });
  });

  it('Import reaches the live custom status and the room', () => {
    const { send, result } = setup();
    act(() => result.current.applyStatus('away'));
    send.mockClear();

    act(() => writeSettings(readSettingsBackup(backup({ customStatusEmoji: GAMEPAD, customStatusText: 'ranked' }))!));
    expect(result.current.customStatus).toEqual(STATUS);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({ type: 'status-state', status: 'away', customStatus: STATUS });
  });
});

describe('useCustomStatus — expiry auto-clear', () => {
  it('clears immediately when the persisted deadline is already past', () => {
    const { send, result } = setup();
    act(() => result.current.applyCustomStatus(STATUS, Date.now() - 1));
    // The apply itself writes the status; the effect then finds it expired.
    expect(result.current.customStatus).toBeNull();
    expect(result.current.customStatusExpiresAt).toBeNull();
    expect(send).toHaveBeenLastCalledWith({
      type: 'status-state',
      status: 'online',
      customStatus: null,
    });
  });

  it('clears when the timer fires, and re-announces the cleared state', () => {
    const { send, result } = setup();
    act(() => result.current.applyCustomStatus(STATUS, Date.now() + 30_000));
    expect(result.current.customStatus).toEqual(STATUS);
    send.mockClear();

    act(() => {
      vi.advanceTimersByTime(30_001);
    });
    expect(result.current.customStatus).toBeNull();
    expect(send).toHaveBeenCalledWith({
      type: 'status-state',
      status: 'online',
      customStatus: null,
    });
  });

  it('never clears a status with no deadline', () => {
    const { result } = setup();
    act(() => result.current.applyCustomStatus(STATUS, null));
    act(() => {
      vi.advanceTimersByTime(60 * 60_000);
    });
    expect(result.current.customStatus).toEqual(STATUS);
  });

  it('catches a deadline missed while the timer was not running (OS sleep) on focus gain', () => {
    const { result, rerender } = setup(false);
    act(() => result.current.applyCustomStatus(STATUS, Date.now() + 60_000));
    expect(result.current.customStatus).toEqual(STATUS);

    // Jump the clock WITHOUT running timers — what a suspended machine does.
    vi.setSystemTime(Date.now() + 120_000);
    expect(result.current.customStatus).toEqual(STATUS);

    act(() => rerender({ f: true }));
    expect(result.current.customStatus).toBeNull();
  });
});

describe('useCustomStatus — recents', () => {
  it('records applied statuses most-recent-first and skips clears', () => {
    const { result } = setup();
    const brb = { emoji: '', text: 'brb' };
    act(() => result.current.applyCustomStatus(STATUS, null));
    act(() => result.current.applyCustomStatus(brb, null));
    expect(result.current.recentStatuses).toEqual([brb, STATUS]);

    act(() => result.current.applyCustomStatus(null, null));
    expect(result.current.recentStatuses).toEqual([brb, STATUS]);
  });

  it('moves a re-used status to the front rather than duplicating it', () => {
    const { result } = setup();
    const brb = { emoji: '', text: 'brb' };
    act(() => result.current.applyCustomStatus(STATUS, null));
    act(() => result.current.applyCustomStatus(brb, null));
    act(() => result.current.applyCustomStatus(STATUS, null));
    expect(result.current.recentStatuses).toEqual([STATUS, brb]);
  });

  it('removes one recent without touching the applied status', () => {
    const { result } = setup();
    const brb = { emoji: '', text: 'brb' };
    act(() => result.current.applyCustomStatus(brb, null));
    act(() => result.current.applyCustomStatus(STATUS, null));

    act(() => result.current.removeRecentStatus(brb));
    expect(result.current.recentStatuses).toEqual([STATUS]);
    expect(result.current.customStatus).toEqual(STATUS);
  });

  it('stops recording — and forgets the stored list — when remembering is off', () => {
    const { result } = setup();
    const brb = { emoji: '', text: 'brb' };
    act(() => result.current.applyCustomStatus(brb, null));

    // Turning it off forgets whatever was already stored.
    act(() => writeSetting('rememberRecentStatuses', false));
    expect(result.current.recentStatuses).toEqual([]);

    // A status still applies normally; it just isn't remembered.
    act(() => result.current.applyCustomStatus(STATUS, null));
    expect(result.current.customStatus).toEqual(STATUS);
    expect(result.current.recentStatuses).toEqual([]);

    // Turning it back on starts from empty rather than resurrecting the old list.
    act(() => writeSetting('rememberRecentStatuses', true));
    expect(result.current.recentStatuses).toEqual([]);
    act(() => result.current.applyCustomStatus(brb, null));
    expect(result.current.recentStatuses).toEqual([brb]);
  });
});
