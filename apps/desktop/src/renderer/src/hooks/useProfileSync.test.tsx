// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { resetSettingsPatch, SETTINGS_BACKUP_KIND } from '@chickadee/shared';
import type { SetMirror } from '../lib/localPeer';

// The store reads window.chickadee at module load, so stub the bridge BEFORE the
// dynamic import. Same pattern as lib/settings.test.ts.
let useProfileSync: typeof import('./useProfileSync').useProfileSync;
let writeSetting: typeof import('../lib/settings').writeSetting;
let writeSettings: typeof import('../lib/settings').writeSettings;
let importSettings: typeof import('../lib/settingsBackup').importSettings;

beforeAll(async () => {
  window.chickadee = {
    settings: { userId: 'u-test' },
    saveSettings: vi.fn(),
  } as unknown as typeof window.chickadee;
  ({ useProfileSync } = await import('./useProfileSync'));
  ({ writeSetting, writeSettings } = await import('../lib/settings'));
  ({ importSettings } = await import('../lib/settingsBackup'));
});

beforeEach(() => writeSettings({ avatarDataUrl: null, accentColor: '', voicePreference: '', displayName: '' }));
// Unmounted, or a hook left behind would keep setting mirrors from the next test's writes.
afterEach(() => cleanup());

const AVATAR = 'data:image/webp;base64,AAAA';

/** Each mirror the hook sets, recorded as the message it goes out as. */
function setup() {
  const send = vi.fn();
  const setMirror = ((type: string, payload: object) => send({ type, ...payload })) as SetMirror;
  const { result } = renderHook(() => useProfileSync({ setMirror }));
  return { send, result };
}

const backup = (settings: object): unknown => ({
  kind: SETTINGS_BACKUP_KIND,
  version: 1,
  exportedAt: '2026-09-18T00:00:00.000Z',
  settings,
});

describe('useProfileSync', () => {
  // The join is built from what is set, so the stored profile has to be set
  // before any socket opens, not only when it is next written.
  it('sets every attribute from what is stored, on mount', () => {
    const { send } = setup();
    expect(send.mock.calls.map(([m]) => m)).toEqual([
      { type: 'avatar-state', avatarDataUrl: null },
      { type: 'voice-state', voicePreference: '' },
      { type: 'accent-state', accentColor: '' },
      { type: 'name-state', displayName: '' },
    ]);
  });

  it('sets a written attribute once, and not again for the same value', () => {
    const { send, result } = setup();
    send.mockClear();
    act(() => writeSetting('accentColor', '#ff6700'));
    act(() => writeSetting('accentColor', '#ff6700'));
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({ type: 'accent-state', accentColor: '#ff6700' });
    expect(result.current.localAccentColor).toBe('#ff6700');
  });

  it('Import reaches the Space: every attribute a backup carries is set', () => {
    const { send, result } = setup();
    send.mockClear();
    act(() => {
      importSettings(JSON.stringify(backup({ avatarDataUrl: AVATAR, accentColor: '#00ff00', voicePreference: 'uk-male' })));
    });
    expect(send).toHaveBeenCalledTimes(3);
    expect(send).toHaveBeenCalledWith({ type: 'avatar-state', avatarDataUrl: AVATAR });
    expect(send).toHaveBeenCalledWith({ type: 'accent-state', accentColor: '#00ff00' });
    expect(send).toHaveBeenCalledWith({ type: 'voice-state', voicePreference: 'uk-male' });
    expect(result.current.localAvatarUrl).toBe(AVATAR);
  });

  it('Reset sets the voice it resets and leaves the avatar and accent it preserves', () => {
    const { send } = setup();
    act(() => writeSettings({ avatarDataUrl: AVATAR, accentColor: '#00ff00', voicePreference: 'uk-male' }));
    send.mockClear();

    act(() => writeSettings(resetSettingsPatch()));
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({ type: 'voice-state', voicePreference: '' });
  });
});
