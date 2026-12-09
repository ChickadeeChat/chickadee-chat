// @vitest-environment jsdom
import type { BridgeStub } from '../lib/bridgeStub';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { renderHook, act, cleanup } from '@testing-library/react';
import { resetSettingsPatch, SETTINGS_BACKUP_KIND, type CustomStatus, type StatusBody } from '@chickadee/shared';
import type { SetMirror } from '../lib/localPeer';
import { newSpaceKey, openBytes, peerAad, spaceLineKey } from '../lib/chatCrypto';
import { PEER_BOXES } from '../lib/peerBoxes';

// The settings store reads window.chickadee at module load, so the bridge has to
// be stubbed BEFORE the dynamic import (jsdom's localStorage is unusable here).
// Same pattern as lib/settings.test.ts.
let mod: typeof import('./useCustomStatus');
let writeSettings: typeof import('../lib/settings').writeSettings;
let useSetting: typeof import('./useSetting').useSetting;
let importSettings: typeof import('../lib/settingsBackup').importSettings;
const saveSettings = vi.fn();

beforeAll(async () => {
  window.chickadee = {
    settings: { userId: 'u-test' },
    saveSettings,
  } satisfies BridgeStub as unknown as typeof window.chickadee;
  mod = await import('./useCustomStatus');
  ({ writeSettings } = await import('../lib/settings'));
  ({ useSetting } = await import('./useSetting'));
  ({ importSettings } = await import('../lib/settingsBackup'));
});

const GAMEPAD = String.fromCodePoint(0x1f3ae);
const STATUS: CustomStatus = { emoji: GAMEPAD, text: 'ranked' };
const SPACE = 'space-1';
const KEY = newSpaceKey();
const SPACES = [{ id: SPACE, name: 'Space', rooms: [], spaceKey: KEY }];

/** A stored status with an exact deadline, which no preset can express. */
const storeStatus = (status: CustomStatus, expiresAt: number | null): void =>
  writeSettings({ customStatusEmoji: status.emoji, customStatusText: status.text, customStatusExpiresAt: expiresAt });

/** Waits until the last status-state set opens, as a member of the Space opens it, to `body`. */
const expectSent = (send: Mock, body: StatusBody): Promise<void> =>
  vi.waitFor(async () => {
    const box = (send.mock.lastCall?.[0] as { box?: string } | undefined)?.box ?? '';
    const bytes = await openBytes(await spaceLineKey(KEY, SPACE), peerAad('status', SPACE, 'u-test'), box);
    expect(bytes && PEER_BOXES.status.decode(bytes)).toEqual(body);
  });

beforeEach(() => {
  vi.useFakeTimers();
  // The store is a module-level singleton, so every test starts from the same presence.
  writeSettings({
    status: 'online',
    customStatusEmoji: '',
    customStatusText: '',
    customStatusExpiresAt: null,
    spaces: SPACES,
    activeSpaceId: SPACE,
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
      };
    },
    { initialProps: { f: focused } },
  );
  return { send, result, rerender };
}

describe('useCustomStatus: sealing both halves together', () => {
  it('seals the enum AND the custom status on a presence change', async () => {
    const { send, result } = setup();
    act(() => storeStatus(STATUS, null));
    act(() => result.current.applyStatus('dnd'));
    await expectSent(send, { status: 'dnd', customStatus: STATUS, playing: null });
  });

  it('seals the current enum alongside a new custom status', async () => {
    const { send, result } = setup();
    act(() => result.current.applyStatus('away'));
    act(() => storeStatus(STATUS, null));
    await expectSent(send, { status: 'away', customStatus: STATUS, playing: null });
  });

  it('announces a change once, and nothing for a render that changed nothing', async () => {
    const { send, result, rerender } = setup();
    act(() => storeStatus(STATUS, null));
    await expectSent(send, { status: 'online', customStatus: STATUS, playing: null });
    send.mockClear();

    act(() => result.current.applyStatus('dnd'));
    await expectSent(send, { status: 'dnd', customStatus: STATUS, playing: null });
    // App re-renders often; each must not re-send presence.
    rerender({ f: true });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('sends no box without the Space key, and seals once the key arrives', async () => {
    writeSettings({ spaces: [{ id: SPACE, name: 'Space', rooms: [] }] });
    const { send } = setup();
    expect(send).toHaveBeenLastCalledWith({ type: 'status-state', box: '' });
    act(() => writeSettings({ spaces: SPACES }));
    await expectSent(send, { status: 'online', customStatus: null, playing: null });
  });
});

const backup = (settings: object): unknown => ({
  kind: SETTINGS_BACKUP_KIND,
  version: 1,
  exportedAt: '2026-09-18T00:00:00.000Z',
  settings,
});

describe('useCustomStatus: writes from outside the hook', () => {
  it('Reset reaches the live status and the room, keeping the custom status it preserves', async () => {
    const { send, result } = setup();
    act(() => storeStatus(STATUS, null));
    act(() => result.current.applyStatus('dnd'));
    await expectSent(send, { status: 'dnd', customStatus: STATUS, playing: null });
    send.mockClear();

    act(() => writeSettings(resetSettingsPatch()));
    expect(result.current.selfStatus).toBe('online');
    await expectSent(send, { status: 'online', customStatus: STATUS, playing: null });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('Import reaches the live custom status and the room', async () => {
    const { send, result } = setup();
    act(() => result.current.applyStatus('away'));
    await expectSent(send, { status: 'away', customStatus: null, playing: null });
    send.mockClear();

    act(() => {
      importSettings(JSON.stringify(backup({ customStatusEmoji: GAMEPAD, customStatusText: 'ranked' })));
    });
    expect(result.current.customStatus).toEqual(STATUS);
    await expectSent(send, { status: 'away', customStatus: STATUS, playing: null });
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe('useCustomStatus: expiry auto-clear', () => {
  it('clears immediately when the persisted deadline is already past', async () => {
    const { send, result } = setup();
    act(() => storeStatus(STATUS, Date.now() - 1));
    // The apply itself writes the status; the effect then finds it expired.
    expect(result.current.customStatus).toBeNull();
    expect(result.current.customStatusExpiresAt).toBeNull();
    await expectSent(send, { status: 'online', customStatus: null, playing: null });
  });

  it('clears when the timer fires, and re-announces the cleared state', async () => {
    const { send, result } = setup();
    act(() => storeStatus(STATUS, Date.now() + 30_000));
    expect(result.current.customStatus).toEqual(STATUS);
    await expectSent(send, { status: 'online', customStatus: STATUS, playing: null });

    act(() => {
      vi.advanceTimersByTime(30_001);
    });
    expect(result.current.customStatus).toBeNull();
    await expectSent(send, { status: 'online', customStatus: null, playing: null });
  });

  it('never clears a status with no deadline', () => {
    const { result } = setup();
    act(() => storeStatus(STATUS, null));
    act(() => {
      vi.advanceTimersByTime(60 * 60_000);
    });
    expect(result.current.customStatus).toEqual(STATUS);
  });

  it('catches a deadline missed while the timer was not running (OS sleep) on focus gain', () => {
    const { result, rerender } = setup(false);
    act(() => storeStatus(STATUS, Date.now() + 60_000));
    expect(result.current.customStatus).toEqual(STATUS);

    // Jump the clock WITHOUT running timers, what a suspended machine does.
    vi.setSystemTime(Date.now() + 120_000);
    expect(result.current.customStatus).toEqual(STATUS);

    act(() => rerender({ f: true }));
    expect(result.current.customStatus).toBeNull();
  });
});
