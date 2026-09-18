// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { readSettingsBackup, resetSettingsPatch, SETTINGS_BACKUP_KIND } from '@chickadee/shared';
import type { ConnectionStatus } from './useSignaling';

// The store reads window.chickadee at module load, so stub the bridge BEFORE the
// dynamic import. Same pattern as lib/settings.test.ts.
let useProfileSync: typeof import('./useProfileSync').useProfileSync;
let writeSetting: typeof import('../lib/settings').writeSetting;
let writeSettings: typeof import('../lib/settings').writeSettings;

beforeAll(async () => {
  window.chickadee = {
    settings: { userId: 'u-test' },
    saveSettings: vi.fn(),
  } as unknown as typeof window.chickadee;
  ({ useProfileSync } = await import('./useProfileSync'));
  ({ writeSetting, writeSettings } = await import('../lib/settings'));
});

beforeEach(() => writeSettings({ avatarDataUrl: null, accentColor: '', voicePreference: '' }));
// Unmounted, or a hook left behind would keep announcing into the next test.
afterEach(() => cleanup());

const AVATAR = 'data:image/webp;base64,AAAA';

function setup(status: ConnectionStatus = 'connected') {
  const send = vi.fn();
  const { result, rerender } = renderHook(({ s }: { s: ConnectionStatus }) => useProfileSync({ status: s, send }), {
    initialProps: { s: status },
  });
  return { send, result, rerender };
}

const backup = (settings: object): unknown => ({
  kind: SETTINGS_BACKUP_KIND,
  version: 1,
  exportedAt: '2026-09-18T00:00:00.000Z',
  settings,
});

describe('useProfileSync', () => {
  it('announces a written attribute once, and not again for the same value', () => {
    const { send, result } = setup();
    act(() => writeSetting('accentColor', '#ff6700'));
    act(() => writeSetting('accentColor', '#ff6700'));
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({ type: 'accent-state', accentColor: '#ff6700' });
    expect(result.current.localAccentColor).toBe('#ff6700');
  });

  it('Import reaches the Space: every attribute a backup carries is announced', () => {
    const { send, result } = setup();
    act(() =>
      writeSettings(readSettingsBackup(backup({ avatarDataUrl: AVATAR, accentColor: '#00ff00', voicePreference: 'uk-male' }))!),
    );
    expect(send).toHaveBeenCalledTimes(3);
    expect(send).toHaveBeenCalledWith({ type: 'avatar-state', avatarDataUrl: AVATAR });
    expect(send).toHaveBeenCalledWith({ type: 'accent-state', accentColor: '#00ff00' });
    expect(send).toHaveBeenCalledWith({ type: 'voice-state', voicePreference: 'uk-male' });
    expect(result.current.localAvatarUrl).toBe(AVATAR);
  });

  it('Reset announces the voice it resets and leaves the avatar and accent it preserves', () => {
    const { send } = setup();
    act(() => writeSettings({ avatarDataUrl: AVATAR, accentColor: '#00ff00', voicePreference: 'uk-male' }));
    send.mockClear();

    act(() => writeSettings(resetSettingsPatch()));
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({ type: 'voice-state', voicePreference: '' });
  });

  it('sends nothing while disconnected, and nothing on connecting: the join carries the profile', () => {
    const { send, result, rerender } = setup('reconnecting');
    act(() => writeSetting('avatarDataUrl', AVATAR));
    expect(result.current.localAvatarUrl).toBe(AVATAR);

    rerender({ s: 'connected' });
    expect(send).not.toHaveBeenCalled();
  });
});
