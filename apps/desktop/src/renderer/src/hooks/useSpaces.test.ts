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
let readCurrentRoom: typeof import('../lib/currentRoom').readCurrentRoom;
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
  ({ joinRoom, readCurrentRoom, resetCurrentRoom } = await import('../lib/currentRoom'));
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
 * Rooms are stored ON the active space, not as a flat key — so a test that never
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

describe('useSpaces.editRooms — the active Space\'s room list', () => {
  it('saves the change and sends it while live', () => {
    const { result } = mount();
    act(() => result.current.editRooms(() => ROOMS));

    expect(result.current.rooms).toEqual(ROOMS);
    expect(stored().rooms).toEqual(ROOMS);
    expect(send).toHaveBeenCalledWith({ type: 'update-rooms', spaceId: 'space-1', rooms: ROOMS });
  });

  it('only saves a change made while not connected: the server\'s list wins on the next join', () => {
    const { result } = mount('reconnecting');
    act(() => result.current.editRooms(() => ROOMS));

    expect(stored().rooms).toEqual(ROOMS);
    expect(send).not.toHaveBeenCalled();
  });

  it('saves and sends nothing for a change that leaves the list as it was', () => {
    writeSetting('spaces', [{ id: 'space-1', name: 'Space One', rooms: ROOMS }]);
    const { result } = mount();
    saveSettings.mockClear();

    act(() => result.current.editRooms((rooms) => rooms));
    act(() => result.current.editRooms((rooms) => rooms.map((r) => ({ ...r }))));

    expect(saveSettings).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('builds each change on the last, even within one render', () => {
    const { result } = mount();
    act(() => {
      result.current.editRooms((rooms) => [...rooms, ROOMS[0]]);
      result.current.editRooms((rooms) => [...rooms, ROOMS[1]]);
    });

    expect(stored().rooms).toEqual(ROOMS);
    expect(send).toHaveBeenLastCalledWith({ type: 'update-rooms', spaceId: 'space-1', rooms: ROOMS });
  });

  it('writes into the Space that is active now', () => {
    const { result } = mount();
    act(() => result.current.switchSpace(OTHER.id));
    act(() => result.current.editRooms(() => ROOMS));

    expect(stored(OTHER.id).rooms).toEqual(ROOMS);
    expect(stored().rooms).toEqual([]);
  });
});

describe('useSpaces.editSpace — the record decides what is sent', () => {
  it('sends a rename to the Space it is connected to, and holds one for any other', () => {
    const { result } = mount();

    act(() => result.current.editSpace('space-1', { name: 'Den' }));
    expect(send).toHaveBeenCalledWith({ type: 'rename-space', spaceId: 'space-1', newSpaceName: 'Den' });
    expect(stored()).not.toHaveProperty('pending');

    send.mockClear();
    act(() => result.current.editSpace(OTHER.id, { name: 'Cellar' }));
    expect(send).not.toHaveBeenCalled();
    expect(stored(OTHER.id)).toMatchObject({ name: 'Cellar', pending: ['name'] });
  });

  it('holds a rename made while not connected', () => {
    const { result } = mount('reconnecting');
    act(() => result.current.editSpace('space-1', { name: 'Den' }));

    expect(send).not.toHaveBeenCalled();
    expect(stored()).toMatchObject({ name: 'Den', pending: ['name'] });
  });

  it('holds a banner set for a Space it is not connected to', () => {
    const { result } = mount();
    act(() => result.current.editSpace(OTHER.id, { bannerDataUrl: BANNER }));

    expect(send).not.toHaveBeenCalled();
    expect(stored(OTHER.id)).toMatchObject({ bannerDataUrl: BANNER, pending: ['bannerDataUrl'] });
  });

  it('saves this machine\'s connection settings without sending anything', () => {
    const { result } = mount();
    act(() => result.current.editSpace('space-1', { customSignalingUrl: 'ws://mine:1', joinSecret: 'shh' }));

    expect(stored()).toMatchObject({ customSignalingUrl: 'ws://mine:1', joinSecret: 'shh' });
    expect(send).not.toHaveBeenCalled();
  });

  it('claims ownership only of the Space it is connected to', () => {
    const { result } = mount();

    act(() => result.current.claimOwnership(OTHER.id));
    expect(send).not.toHaveBeenCalled();

    act(() => result.current.claimOwnership('space-1'));
    expect(send).toHaveBeenCalledWith({ type: 'claim-ownership' });
  });
});

/**
 * The record is the `spaces` setting and nothing else. A copy held beside it
 * fell behind whatever wrote the other: room edits reached the store alone, so
 * the next whole-array write carried the launch-time rooms back to disk.
 */
describe('useSpaces — the record has one copy', () => {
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
    const { result } = mount();
    act(() => result.current.editRooms(() => ROOMS));
    act(() => patchSpace('space-1', { bannerDataUrl: BANNER }));

    expect(stored()).toMatchObject({ rooms: ROOMS, bannerDataUrl: BANNER });
  });

  it('keeps this Space\'s room edit when another Space is deleted', () => {
    const { result } = mount();
    act(() => result.current.editRooms(() => ROOMS));
    act(() => result.current.deleteSpace(OTHER.id));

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
 * Joining opens a socket and rebuilds the mesh, so it has to stay something the
 * user does deliberately — leaving the active Space lands in the no-Space state
 * even when others remain, rather than dropping them into the next one along.
 */
describe('useSpaces.deleteSpace', () => {
  beforeEach(() => {
    writeSetting('spaces', [{ id: 'space-1', name: 'Space One', rooms: ROOMS }, OTHER]);
  });

  it('leaves the active Space, and its room, without joining the survivor', () => {
    const { result } = mount();
    act(() => void joinRoom('general'));

    act(() => result.current.deleteSpace('space-1'));

    expect(result.current.currentSpaceId).toBeNull();
    expect(readSetting('activeSpaceId')).toBeNull();
    expect(result.current.rooms).toEqual([]);
    expect(readCurrentRoom()).toBeNull();
    // Still there to be picked from the space menu — a no-Space state, not an empty one.
    expect(result.current.spaces.map((s) => s.id)).toEqual(['space-2']);
    expect(readSetting('spaces').map((s) => s.id)).toEqual(['space-2']);
  });

  it('leaves the last Space the same way', () => {
    const { result } = mount();

    act(() => result.current.deleteSpace('space-2'));
    act(() => result.current.deleteSpace('space-1'));

    expect(result.current.currentSpaceId).toBeNull();
    expect(readSetting('activeSpaceId')).toBeNull();
    expect(result.current.spaces).toEqual([]);
  });

  it('deleting a Space we are not in leaves the active one alone', () => {
    const { result } = mount();

    act(() => result.current.deleteSpace('space-2'));

    expect(result.current.currentSpaceId).toBe('space-1');
    expect(readSetting('activeSpaceId')).toBe('space-1');
    expect(result.current.rooms).toEqual(ROOMS);
  });
});

/**
 * The server keeps a userId's token binding after the Space leaves our list, so
 * a Space added back with a freshly minted token is refused as identity-conflict.
 */
describe('useSpaces — identity token across removing a Space', () => {
  it('adding a removed Space back presents the token it had', async () => {
    const { result } = mount();
    const before = ensureSpaceIdentityToken('space-1');

    act(() => result.current.deleteSpace('space-1'));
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
describe('useSpaces — the active Space stays joined', () => {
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
      signalingUrls: ['ws://localhost:8080'],
    });
  });

  it('joins nothing for an edit to another Space, a room list, or a room change', () => {
    const hook = joined();

    act(() => patchSpace(OTHER.id, { name: 'Cellar', customSignalingUrl: 'ws://elsewhere' }));
    act(() => hook.result.current.editRooms(() => ROOMS));
    act(() => void joinRoom('general'));

    expect(join).toHaveBeenCalledTimes(1);
  });

  it('rejoins when its server, backups or secret change', () => {
    joined();

    act(() => patchSpace('space-1', { customSignalingUrl: 'ws://own' }));
    act(() => patchSpace('space-1', { fallbackSignalingUrls: ['ws://backup'] }));
    act(() => patchSpace('space-1', { joinSecret: 'hunter2' }));

    expect(join.mock.calls.map(([p]) => [p.signalingUrls, p.joinSecret])).toEqual([
      [['ws://localhost:8080'], ''],
      [['ws://own'], ''],
      [['ws://own', 'ws://backup'], ''],
      [['ws://own', 'ws://backup'], 'hunter2'],
    ]);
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
