// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Room, SpaceInfo } from '@chickadee/shared';

// The settings store reads window.chickadee at module load, so the bridge is
// stubbed before the dynamic import (jsdom's localStorage is unusable here).
let useSpaces: typeof import('./useSpaces').useSpaces;
let readSetting: typeof import('../lib/settings').readSetting;
let writeSetting: typeof import('../lib/settings').writeSetting;
let patchSpace: typeof import('../lib/spaceRecord').patchSpace;
let ensureSpaceIdentityToken: typeof import('../lib/spaceRecord').ensureSpaceIdentityToken;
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
});

const ROOMS: Room[] = [
  { id: 'general', label: 'General', icon: 'hash' },
  { id: 'gaming', label: 'Gaming', icon: 'gamepad' },
];
const OTHER: SpaceInfo = { id: 'space-2', name: 'Attic', rooms: [] };
const BANNER = 'data:image/webp;base64,AAA';

const mount = () =>
  renderHook(() => useSpaces(vi.fn(), vi.fn().mockResolvedValue('exists'), 'u-test'));

const stored = (id = 'space-1'): SpaceInfo => readSetting('spaces').find((s) => s.id === id)!;

/**
 * Rooms are stored ON the active space, not as a flat key — so a test that never
 * activates one is writing into nothing.
 */
beforeEach(() => {
  writeSetting('spaces', [{ id: 'space-1', name: 'Space One', rooms: [] }]);
  writeSetting('activeSpaceId', 'space-1');
  saveSettings.mockClear();
});

describe('useSpaces.updateRooms — the active Space\'s room list, in its record', () => {
  it('writes the record, and the hook reads it back', () => {
    const { result } = mount();
    act(() => result.current.updateRooms(ROOMS));

    expect(result.current.rooms).toEqual(ROOMS);
    expect(stored().rooms).toEqual(ROOMS);
    expect(saveSettings).toHaveBeenCalled();
  });

  it('a later write fully replaces the list rather than merging', () => {
    const { result } = mount();
    act(() => result.current.updateRooms(ROOMS));
    act(() => result.current.updateRooms([ROOMS[0]]));

    expect(result.current.rooms).toEqual([ROOMS[0]]);
    expect(stored().rooms).toEqual([ROOMS[0]]);
  });

  it('an empty list is a real value, not a no-op', () => {
    const { result } = mount();
    act(() => result.current.updateRooms(ROOMS));
    act(() => result.current.updateRooms([]));

    expect(result.current.rooms).toEqual([]);
    expect(stored().rooms).toEqual([]);
  });

  /** Identity is stable so effects keyed on it (the rooms-updated sync) don't re-run. */
  it('keeps a stable identity across re-renders', () => {
    const { result, rerender } = mount();
    const first = result.current.updateRooms;
    rerender();
    expect(result.current.updateRooms).toBe(first);
  });

  it('writes into the Space that is active now, not the one it was created under', () => {
    writeSetting('spaces', [{ id: 'space-1', name: 'Space One', rooms: [] }, OTHER]);
    const { result } = mount();
    act(() => result.current.switchSpace(OTHER.id));
    act(() => result.current.updateRooms(ROOMS));

    expect(stored(OTHER.id).rooms).toEqual(ROOMS);
    expect(stored().rooms).toEqual([]);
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
    act(() => result.current.updateRooms(ROOMS));
    act(() => patchSpace('space-1', { bannerDataUrl: BANNER }));

    expect(stored()).toMatchObject({ rooms: ROOMS, bannerDataUrl: BANNER });
  });

  it('keeps this Space\'s room edit when another Space is deleted', () => {
    writeSetting('spaces', [{ id: 'space-1', name: 'Space One', rooms: [] }, OTHER]);
    const { result } = mount();
    act(() => result.current.updateRooms(ROOMS));
    act(() => result.current.deleteSpace(OTHER.id));

    expect(readSetting('spaces')).toEqual([{ id: 'space-1', name: 'Space One', rooms: ROOMS }]);
  });

  it('keeps a change made while addSpace awaits verifySpace', async () => {
    let resolve!: (r: 'exists') => void;
    const verify = vi.fn(() => new Promise<'exists'>((r) => { resolve = r; }));
    const { result } = renderHook(() => useSpaces(vi.fn(), verify, 'u-test'));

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
    writeSetting('activeSpaceId', 'space-1');
  });

  it('leaves the active Space without joining the survivor', () => {
    const clearRoom = vi.fn();
    const { result } = renderHook(() =>
      useSpaces(clearRoom, vi.fn().mockResolvedValue('exists'), 'u-test'),
    );

    act(() => result.current.deleteSpace('space-1'));

    expect(result.current.currentSpaceId).toBeNull();
    expect(readSetting('activeSpaceId')).toBeNull();
    expect(result.current.rooms).toEqual([]);
    expect(clearRoom).toHaveBeenCalled();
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
