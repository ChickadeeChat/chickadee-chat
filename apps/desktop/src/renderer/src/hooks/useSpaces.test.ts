// @vitest-environment jsdom
import type { BridgeStub } from '../lib/bridgeStub';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NonMirrorMessage, SpaceRoom, SpaceInfo } from '@chickadee/shared';
import { newSpaceKey } from '../lib/chatCrypto';
import { resetPresence, writePresence } from '../lib/presence';
import type { ConnectionStatus, JoinParams } from './useSignaling';

// The settings store reads window.chickadee at module load, so the bridge is
// stubbed before the dynamic import (jsdom's localStorage is unusable here).
let useSpaces: typeof import('./useSpaces').useSpaces;
let readSetting: typeof import('../lib/settings').readSetting;
let writeSetting: typeof import('../lib/settings').writeSetting;
let patchSpace: typeof import('../lib/spaceRecord').patchSpace;
let joinRoom: typeof import('../lib/currentRoom').joinRoom;
let createRoom: typeof import('../lib/rooms').createRoom;
let deleteSpace: typeof import('../lib/spaces').deleteSpace;
let resetCurrentRoom: typeof import('../lib/currentRoom').resetCurrentRoom;
const saveSettings = vi.fn();

beforeAll(async () => {
  window.chickadee = {
    settings: { userId: 'u-test' },
    saveSettings,
  } satisfies BridgeStub as unknown as typeof window.chickadee;
  ({ useSpaces } = await import('./useSpaces'));
  ({ readSetting, writeSetting } = await import('../lib/settings'));
  ({ patchSpace } = await import('../lib/spaceRecord'));
  ({ joinRoom, resetCurrentRoom } = await import('../lib/currentRoom'));
  ({ createRoom } = await import('../lib/rooms'));
  ({ deleteSpace } = await import('../lib/spaces'));
});

const ROOMS: SpaceRoom[] = [
  { id: 'general', label: 'General', icon: 'hash' },
  { id: 'gaming', label: 'Gaming', icon: 'gamepad' },
];
const OTHER: SpaceInfo = { id: 'space-2', name: 'Attic', rooms: [] };
const BANNER = 'data:image/webp;base64,AAA';
const KEY = newSpaceKey();

const send = vi.fn<(msg: NonMirrorMessage) => void>();
const join = vi.fn<(params: JoinParams) => void>();
const leave = vi.fn();
const setMirror = vi.fn();
const signaling = () => ({ send, join, leave, setMirror });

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
  writeSetting('spaces', [{ id: 'space-1', name: 'Space One', rooms: [], spaceKey: KEY }, OTHER]);
  writeSetting('activeSpaceId', 'space-1');
  saveSettings.mockClear();
  send.mockClear();
  join.mockClear();
  leave.mockClear();
  resetCurrentRoom();
});
afterEach(cleanup);

describe('useSpaces: room sends', () => {
  it('forwards what lib/rooms emits to signaling.send, and stops when unmounted', async () => {
    const { unmount } = mount();
    act(() => void createRoom({ label: 'Raid', icon: 'hash' }));
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    const [room] = stored().rooms;
    expect(send).toHaveBeenCalledWith({ type: 'update-rooms', spaceId: 'space-1', rooms: [{ id: room!.id, box: room!.box, createdBy: 'u-test' }], rev: 0 });

    send.mockClear();
    unmount();
    createRoom({ label: 'Other', icon: 'hash' });
    await new Promise((resolve) => setTimeout(resolve, 20));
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

    expect(readSetting('spaces')).toEqual([{ id: 'space-1', name: 'Space One', rooms: ROOMS, spaceKey: KEY }]);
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
    patchSpace('space-1', { customSignalingUrl: 'ws://localhost:8080' });
    joined();

    expect(join).toHaveBeenCalledTimes(1);
    expect(join.mock.calls[0][0]).toMatchObject({
      spaceId: 'space-1',
      userId: 'u-test',
      joinSecret: '',
      prove: expect.any(Function),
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
    patchSpace('space-1', { customSignalingUrl: 'ws://localhost:8080' });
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

  it('joins nothing when the pin moves to the address it is connected on, and rejoins for one it is not', () => {
    patchSpace('space-1', { customSignalingUrl: 'ws://old' });
    joined();
    act(() => writePresence((s) => ({ ...s, endpoint: 'ws://new' })));

    act(() => patchSpace('space-1', { customSignalingUrl: 'ws://new' }));
    expect(join).toHaveBeenCalledTimes(1);

    act(() => patchSpace('space-1', { customSignalingUrl: 'ws://elsewhere' }));
    expect(join).toHaveBeenCalledTimes(2);
  });

  it('rejoins once when the active Space is marked hosted, and walks only loopback', () => {
    writeSetting('hostPort', 28_081);
    writeSetting('hostTls', { cert: 'CERT', key: 'KEY', fp: 'F'.repeat(43) });
    joined();

    act(() => patchSpace('space-1', { hosted: true, fallbackSignalingUrls: ['ws://backup'] }));

    expect(join).toHaveBeenCalledTimes(2);
    expect(join.mock.calls[1][0].signalingUrls()).toEqual([`wss://127.0.0.1:28081/?fp=${'F'.repeat(43)}`]);
  });

  it('walks the backups of a hosted Space once its ledger lists hosts, this PC still on loopback', () => {
    const own = 'F'.repeat(43);
    const box = `wss://203.0.113.7:28080/?fp=${'A'.repeat(43)}`;
    writeSetting('hostPort', 28_081);
    writeSetting('hostTls', { cert: 'CERT', key: 'KEY', fp: own });
    joined();

    act(() =>
      patchSpace('space-1', {
        hosted: true,
        fallbackSignalingUrls: [`wss://192.168.1.9:28081/?fp=${own}`, box],
        ledger: { gen: 0, rev: 1, hosts: [{ userId: 'A'.repeat(43), fp: 'A'.repeat(43) }], bans: [], switches: {}, sig: 's'.repeat(86) },
      }),
    );

    expect(join.mock.calls[1][0].signalingUrls()).toEqual([`wss://127.0.0.1:28081/?fp=${own}`, box]);
  });

  it('rejoins a hosted Space when the port changes, and an unhosted one not', () => {
    writeSetting('hostPort', 28_081);
    patchSpace('space-1', { hosted: true });
    joined();
    act(() => writeSetting('hostPort', 28_082));
    expect(join).toHaveBeenCalledTimes(2);

    act(() => patchSpace('space-1', { hosted: undefined }));
    expect(join).toHaveBeenCalledTimes(3);
    act(() => writeSetting('hostPort', 28_083));
    expect(join).toHaveBeenCalledTimes(3);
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
