// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NonMirrorMessage, Room, SpaceInfo } from '@chickadee/shared';
import { resetPresence, writePresence } from '../lib/presence';
import type { ConnectionStatus, JoinParams } from './useSignaling';

// The settings store reads window.chickadee at module load, so the bridge is
// stubbed before the dynamic import (jsdom's localStorage is unusable here).
let useSpaces: typeof import('./useSpaces').useSpaces;
let readSetting: typeof import('../lib/settings').readSetting;
let writeSetting: typeof import('../lib/settings').writeSetting;
let patchSpace: typeof import('../lib/spaceRecord').patchSpace;
let ensureSpaceIdentityToken: typeof import('../lib/spaceRecord').ensureSpaceIdentityToken;
let joinRoom: typeof import('../lib/currentRoom').joinRoom;
let createRoom: typeof import('../lib/rooms').createRoom;
let deleteSpace: typeof import('../lib/spaces').deleteSpace;
let resetCurrentRoom: typeof import('../lib/currentRoom').resetCurrentRoom;
const saveSettings = vi.fn();

beforeAll(async () => {
  window.chickadee = {
    settings: { userId: 'u-test', signalingUrl: 'ws://localhost:8080' },
    saveSettings,
    signalingUrl: 'ws://localhost:8080',
  } as unknown as typeof window.chickadee;
  ({ useSpaces } = await import('./useSpaces'));
  ({ readSetting, writeSetting } = await import('../lib/settings'));
  ({ patchSpace, ensureSpaceIdentityToken } = await import('../lib/spaceRecord'));
  ({ joinRoom, resetCurrentRoom } = await import('../lib/currentRoom'));
  ({ createRoom } = await import('../lib/rooms'));
  ({ deleteSpace } = await import('../lib/spaces'));
});

const ROOMS: Room[] = [
  { id: 'general', label: 'General', icon: 'hash' },
  { id: 'gaming', label: 'Gaming', icon: 'gamepad' },
];
const OTHER: SpaceInfo = { id: 'space-2', name: 'Attic', rooms: [] };
const BANNER = 'data:image/webp;base64,AAA';

const send = vi.fn<(msg: NonMirrorMessage) => void>();
const join = vi.fn<(params: JoinParams) => void>();
const leave = vi.fn();
const signaling = (verifySpace = vi.fn().mockResolvedValue('exists')) => ({ send, verifySpace, join, leave });

const mount = (status: ConnectionStatus = 'connected') => {
  writePresence((s) => ({ ...s, status }));
  return renderHook(() => useSpaces(signaling(), 'u-test'));
};

const stored = (id = 'space-1'): SpaceInfo => readSetting('spaces').find((s) => s.id === id)!;

/**
 * Rooms are stored ON the active space, not as a flat key, so a test that never
 * activates one is writing into nothing.
 */
beforeEach(() => {
  resetPresence();
  writePresence((s) => ({ ...s, status: 'connected' }));
  writeSetting('spaces', [{ id: 'space-1', name: 'Space One', rooms: [] }, OTHER]);
  writeSetting('activeSpaceId', 'space-1');
  saveSettings.mockClear();
  send.mockClear();
  join.mockClear();
  leave.mockClear();
  resetCurrentRoom();
});
afterEach(cleanup);

describe('useSpaces: room sends', () => {
  it('forwards what lib/rooms emits to signaling.send, and stops when unmounted', () => {
    const { unmount } = mount();
    act(() => void createRoom({ label: 'Raid', icon: 'hash' }));
    expect(send).toHaveBeenCalledWith({ type: 'update-rooms', spaceId: 'space-1', rooms: stored().rooms });

    send.mockClear();
    unmount();
    createRoom({ label: 'Other', icon: 'hash' });
    expect(send).not.toHaveBeenCalled();
  });
});

/**
 * The record is the `spaces` setting and nothing else. A copy held beside it
 * fell behind whatever wrote the other: room edits reached the store alone, so
 * the next whole-array write carried the launch-time rooms back to disk.
 */
describe('useSpaces: the record has one copy', () => {
  it('reads the rooms of the Space the record says is active', () => {
    writeSetting('spaces', [{ id: 'space-1', name: 'Space One', rooms: [ROOMS[0]] }]);
    const { result } = mount();
    expect(result.current.rooms).toEqual([ROOMS[0]]);
  });

  it('shows a write made to the record from outside the hook', () => {
    const { result } = mount();
    act(() => patchSpace('space-1', { name: 'Renamed' }));
    expect(result.current.spaces[0].name).toBe('Renamed');
  });

  it('keeps a room edit through a later Space patch, on disk', () => {
    mount();
    act(() => void patchSpace('space-1', { rooms: ROOMS }));
    act(() => patchSpace('space-1', { bannerDataUrl: BANNER }));

    expect(stored()).toMatchObject({ rooms: ROOMS, bannerDataUrl: BANNER });
  });

  it('keeps this Space\'s room edit when another Space is deleted', () => {
    mount();
    act(() => void patchSpace('space-1', { rooms: ROOMS }));
    act(() => deleteSpace(OTHER.id));

    expect(readSetting('spaces')).toEqual([{ id: 'space-1', name: 'Space One', rooms: ROOMS }]);
  });

  it('keeps a change made while addSpace awaits verifySpace', async () => {
    let resolve!: (r: 'exists') => void;
    const verify = vi.fn(() => new Promise<'exists'>((r) => { resolve = r; }));
    const { result } = renderHook(() => useSpaces(signaling(verify), 'u-test'));

    let adding!: Promise<unknown>;
    act(() => {
      adding = result.current.addSpace('space-new', 'join');
    });
    act(() => patchSpace('space-1', { bannerDataUrl: BANNER }));
    await act(async () => {
      resolve('exists');
      await adding;
    });

    expect(stored().bannerDataUrl).toBe(BANNER);
    expect(result.current.currentSpaceId).toBe('space-new');
  });
});

/**
 * The server keeps a userId's token binding after the Space leaves our list, so
 * a Space added back with a freshly minted token is refused as identity-conflict.
 */
describe('useSpaces: identity token across removing a Space', () => {
  it('adding a removed Space back presents the token it had', async () => {
    const { result } = mount();
    const before = ensureSpaceIdentityToken('space-1');

    act(() => deleteSpace('space-1'));
    await act(async () => {
      await result.current.addSpace('space-1', 'join');
    });

    expect(ensureSpaceIdentityToken('space-1')).toBe(before);
    expect(stored().identityToken).toBe(before);
  });
});

/**
 * `signaling.join` opens a new socket and rebuilds the whole mesh, so the Space
 * rejoins only when its own connection params change.
 */
describe('useSpaces: the active Space stays joined', () => {
  beforeEach(() => writeSetting('displayName', 'Ada'));

  const joined = () => renderHook(() => useSpaces(signaling(), 'u-test'));

  it('joins the active Space once it has a name', () => {
    joined();

    expect(join).toHaveBeenCalledTimes(1);
    expect(join.mock.calls[0][0]).toMatchObject({
      spaceId: 'space-1',
      userId: 'u-test',
      joinSecret: '',
      identityToken: ensureSpaceIdentityToken('space-1'),
    });
    expect(join.mock.calls[0][0].signalingUrls()).toEqual(['ws://localhost:8080']);
  });

  it('joins nothing for an edit to another Space, a room list, or a room change', () => {
    joined();

    act(() => patchSpace(OTHER.id, { name: 'Cellar', customSignalingUrl: 'ws://elsewhere' }));
    act(() => void createRoom({ label: 'Raid', icon: 'hash' }));
    act(() => void joinRoom('general'));

    expect(join).toHaveBeenCalledTimes(1);
  });

  // The owner's edit reaches every member at once, so a rejoin would drop the whole Space's calls.
  it('joins nothing for a change to its backup servers, which the walk reads as it goes', () => {
    joined();

    act(() => patchSpace('space-1', { fallbackSignalingUrls: ['ws://backup'] }));

    expect(join).toHaveBeenCalledTimes(1);
    expect(join.mock.calls[0][0].signalingUrls()).toEqual(['ws://localhost:8080', 'ws://backup']);
  });

  it('rejoins when its server or secret change', () => {
    joined();

    act(() => patchSpace('space-1', { customSignalingUrl: 'ws://own' }));
    act(() => patchSpace('space-1', { joinSecret: 'hunter2' }));

    expect(join.mock.calls.map(([p]) => p.joinSecret)).toEqual(['', '', 'hunter2']);
    expect(join.mock.calls[1][0].signalingUrls()).toEqual(['ws://own']);
  });

  it('joins nothing for a rename: the name travels as a mirror', () => {
    joined();
    act(() => writeSetting('displayName', 'Ada Lovelace'));
    expect(join).toHaveBeenCalledTimes(1);
  });

  it('leaves with no Space, and with no name', () => {
    joined();
    act(() => writeSetting('activeSpaceId', null));
    expect(leave).toHaveBeenCalledTimes(1);

    act(() => writeSetting('activeSpaceId', 'space-1'));
    act(() => writeSetting('displayName', ''));
    expect(leave).toHaveBeenCalledTimes(2);
  });
});
