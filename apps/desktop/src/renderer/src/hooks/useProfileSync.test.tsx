// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { resetSettingsPatch, SETTINGS_BACKUP_KIND } from '@chickadee/shared';
import type { SetMirror } from '../lib/localPeer';
import { newSpaceKey, openBytes, peerAad, spaceLineKey } from '../lib/chatCrypto';
import { PEER_BOXES, type PeerBoxKind } from '../lib/peerBoxes';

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

const SPACE = 'space-1';
const KEY = newSpaceKey();

beforeEach(() =>
  writeSettings({
    avatarDataUrl: null,
    accentColor: '',
    voicePreference: '',
    displayName: '',
    spaces: [{ id: SPACE, name: 'Space', rooms: [], spaceKey: KEY }],
    activeSpaceId: SPACE,
  }),
);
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

const setsOf = (send: Mock, kind: PeerBoxKind) => send.mock.calls.filter(([m]) => m.type === PEER_BOXES[kind].mirror);

/** Waits until the last box set for `kind` opens, as a member of the Space opens it, to `fields`. */
const expectSealed = (send: Mock, kind: PeerBoxKind, fields: object): Promise<void> =>
  vi.waitFor(async () => {
    const box = (setsOf(send, kind).at(-1)?.[0] as { box?: string } | undefined)?.box ?? '';
    const bytes = await openBytes(await spaceLineKey(KEY, SPACE), peerAad(kind, SPACE, 'u-test'), box);
    expect(bytes && PEER_BOXES[kind].decode(bytes)).toEqual(fields);
  });

const backup = (settings: object): unknown => ({
  kind: SETTINGS_BACKUP_KIND,
  version: 1,
  exportedAt: '2026-09-18T00:00:00.000Z',
  settings,
});

describe('useProfileSync', () => {
  // The join is built from what is set, so the stored profile has to be set
  // before any socket opens, not only when it is next written.
  it('sets every attribute from what is stored, on mount, an unset one as no box', () => {
    const { send } = setup();
    expect(send.mock.calls.map(([m]) => m)).toEqual([
      { type: 'avatar-state', box: '' },
      { type: 'voice-state', box: '' },
      { type: 'accent-state', box: '' },
      { type: 'name-state', box: '' },
    ]);
  });

  it('seals a written attribute once, and not again for the same value', async () => {
    const { send, result } = setup();
    send.mockClear();
    act(() => writeSetting('accentColor', '#ff6700'));
    act(() => writeSetting('accentColor', '#ff6700'));
    await expectSealed(send, 'accent', { accentColor: '#ff6700' });
    expect(send).toHaveBeenCalledTimes(1);
    expect(result.current.localAccentColor).toBe('#ff6700');
  });

  it('Import reaches the Space: every attribute a backup carries is sealed', async () => {
    const { send, result } = setup();
    send.mockClear();
    act(() => {
      importSettings(JSON.stringify(backup({ avatarDataUrl: AVATAR, accentColor: '#00ff00', voicePreference: 'uk-male' })));
    });
    await expectSealed(send, 'avatar', { avatarDataUrl: AVATAR });
    await expectSealed(send, 'accent', { accentColor: '#00ff00' });
    await expectSealed(send, 'voice', { voicePreference: 'uk-male' });
    expect(send).toHaveBeenCalledTimes(3);
    expect(result.current.localAvatarUrl).toBe(AVATAR);
  });

  it('Reset sets the voice it resets and leaves the avatar and accent it preserves', async () => {
    const { send } = setup();
    act(() => writeSettings({ avatarDataUrl: AVATAR, accentColor: '#00ff00', voicePreference: 'uk-male' }));
    await expectSealed(send, 'voice', { voicePreference: 'uk-male' });
    send.mockClear();

    act(() => writeSettings(resetSettingsPatch()));
    expect(send.mock.calls.map(([m]) => m)).toEqual([{ type: 'voice-state', box: '' }]);
  });

  it('seals nothing with no Space, and seals for the Space once one is active', async () => {
    writeSettings({ activeSpaceId: null, displayName: 'Ada' });
    const { send } = setup();
    expect(send).not.toHaveBeenCalled();
    act(() => writeSetting('activeSpaceId', SPACE));
    await expectSealed(send, 'name', { displayName: 'Ada' });
  });

  it("clears a box on reaching a Space without a key, even by way of no Space, so the last Space's box never rides its join", async () => {
    writeSettings({ displayName: 'Ada', spaces: [{ id: SPACE, name: 'Space', rooms: [], spaceKey: KEY }, { id: 'space-2', name: 'Other', rooms: [] }] });
    const { send } = setup();
    await expectSealed(send, 'name', { displayName: 'Ada' });
    act(() => writeSetting('activeSpaceId', null));
    act(() => writeSetting('activeSpaceId', 'space-2'));
    expect(setsOf(send, 'name').at(-1)?.[0]).toEqual({ type: 'name-state', box: '' });
  });

  // deleteSpace drops the record before switchSpace(null) closes the socket, so the key reads as gone while the Space is still live.
  it.fails('empties our name box on the live socket of the active Space we leave or delete, so its members see Someone leave', async () => {
    writeSettings({ displayName: 'Ada' });
    const { deleteSpace } = await import('../lib/spaces');
    const { readSetting } = await import('../lib/settings');
    const sent: { type: string; box?: string; active: string | null }[] = [];
    const setMirror = ((type: string, payload: object) => void sent.push({ type, ...payload, active: readSetting('activeSpaceId') })) as SetMirror;
    renderHook(() => useProfileSync({ setMirror }));
    await vi.waitFor(() => expect(sent.some((m) => m.type === 'name-state' && m.box)).toBe(true));
    sent.length = 0;

    act(() => deleteSpace(SPACE));

    expect(readSetting('activeSpaceId')).toBeNull();
    expect(sent.filter((m) => m.type === 'name-state' && m.active === SPACE)).toEqual([]);
  });
});
