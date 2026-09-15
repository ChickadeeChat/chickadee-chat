// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Room, SpaceInfo } from '@chickadee/shared';

// The settings store reads window.chickadee at module load, so the bridge is
// stubbed before the dynamic import (jsdom's localStorage is unusable here).
let useSpaces: typeof import('./useSpaces').useSpaces;
let store: typeof import('../lib/settings').store;
const saveSettings = vi.fn();

beforeAll(async () => {
  window.chickadee = {
    settings: { userId: 'u-test', signalingUrl: 'ws://localhost:8080' },
    saveSettings,
    signalingUrl: 'ws://localhost:8080',
  } as unknown as typeof window.chickadee;
  ({ useSpaces } = await import('./useSpaces'));
  ({ store } = await import('../lib/settings'));
});

const ROOMS: Room[] = [
  { id: 'general', label: 'General', icon: 'hash' },
  { id: 'gaming', label: 'Gaming', icon: 'gamepad' },
];

const mount = () =>
  renderHook(() => useSpaces(vi.fn(), vi.fn().mockResolvedValue('exists'), 'u-test'));

/**
 * Rooms are stored ON the active space, not as a flat key — so a test that never
 * activates one is writing into nothing.
 */
beforeEach(() => {
  saveSettings.mockClear();
  store.setSpaces([{ id: 'space-1', name: 'Space One', rooms: [] } as never]);
  store.setActiveSpaceId('space-1');
});

describe('useSpaces.updateRooms — the single writer for room persistence', () => {
  it('writes state and disk together', () => {
    const { result } = mount();
    act(() => result.current.updateRooms(ROOMS));

    expect(result.current.rooms).toEqual(ROOMS);
    expect(store.getRooms()).toEqual(ROOMS);
  });

  it('a later write fully replaces the list rather than merging', () => {
    const { result } = mount();
    act(() => result.current.updateRooms(ROOMS));
    act(() => result.current.updateRooms([ROOMS[0]]));

    expect(result.current.rooms).toEqual([ROOMS[0]]);
    expect(store.getRooms()).toEqual([ROOMS[0]]);
  });

  it('an empty list is a real value, not a no-op', () => {
    const { result } = mount();
    act(() => result.current.updateRooms(ROOMS));
    act(() => result.current.updateRooms([]));

    expect(result.current.rooms).toEqual([]);
    expect(store.getRooms()).toEqual([]);
  });

  /** Identity is stable so effects keyed on it (the rooms-updated sync) don't re-run. */
  it('keeps a stable identity across re-renders', () => {
    const { result, rerender } = mount();
    const first = result.current.updateRooms;
    rerender();
    expect(result.current.updateRooms).toBe(first);
  });

  it('a fresh mount reads the rooms back from the store', () => {
    const { result } = mount();
    act(() => result.current.updateRooms(ROOMS));

    const second = mount();
    expect(second.result.current.rooms).toEqual(ROOMS);
  });
});

describe('useSpaces — persistence surface', () => {
  it('seeds from the store on mount', () => {
    store.setRooms([ROOMS[0]]);
    const { result } = mount();
    expect(result.current.rooms).toEqual([ROOMS[0]]);
  });

  it('every room write reaches the persisted settings', () => {
    const { result } = mount();
    saveSettings.mockClear();
    act(() => result.current.updateRooms(ROOMS));
    expect(saveSettings).toHaveBeenCalled();
  });
});

/**
 * A `welcome` on a fresh space-join can carry an owner, a banner, a UI accent
 * and a renamed Space at once, so every per-Space patcher fires in one batch.
 * updateSpaceSettings used to map a closure-captured `spaces` and replace the
 * whole array, discarding whichever siblings had already been queued — in state
 * and, because it writes through in the same call, on disk too.
 */
describe('useSpaces — per-Space patches compose within one batch', () => {
  it('a rename batched with an owner, banner and accent keeps all four', () => {
    const { result } = mount();

    act(() => {
      result.current.updateSpaceOwnerId('space-1', 'u-owner');
      result.current.updateSpaceBanner('space-1', 'data:image/webp;base64,AAA');
      result.current.updateSpaceUiAccent('space-1', '#ff6700');
      result.current.updateSpaceSettings('space-1', 'Renamed', '', '');
    });

    const space = result.current.spaces.find((s) => s.id === 'space-1')!;
    expect(space.name).toBe('Renamed');
    expect(space.ownerId).toBe('u-owner');
    expect(space.bannerDataUrl).toBe('data:image/webp;base64,AAA');
    expect(space.uiAccentColor).toBe('#ff6700');

    // Disk has to agree: the clobber wrote the stale array straight through.
    const persisted = store.getSpaces().find((s) => s.id === 'space-1')!;
    expect(persisted.name).toBe('Renamed');
    expect(persisted.ownerId).toBe('u-owner');
    expect(persisted.bannerDataUrl).toBe('data:image/webp;base64,AAA');
    expect(persisted.uiAccentColor).toBe('#ff6700');
  });

  it('holds in the other order too, so no caller has to know the safe one', () => {
    const { result } = mount();

    act(() => {
      result.current.updateSpaceSettings('space-1', 'Renamed', '', '');
      result.current.updateSpaceModeration('space-1', { locked: true });
      result.current.updateSpaceOwnerId('space-1', 'u-owner');
    });

    const space = result.current.spaces.find((s) => s.id === 'space-1')!;
    expect(space.name).toBe('Renamed');
    expect(space.locked).toBe(true);
    expect(space.ownerId).toBe('u-owner');
  });
});

/**
 * Joining opens a socket and rebuilds the mesh, so it has to stay something the
 * user does deliberately — leaving the active Space lands in the no-Space state
 * even when others remain, rather than dropping them into the next one along.
 */
describe('useSpaces.deleteSpace', () => {
  const OTHER: SpaceInfo = { id: 'space-2', name: 'Attic', rooms: [] };

  beforeEach(() => {
    store.setSpaces([{ id: 'space-1', name: 'Space One', rooms: ROOMS }, OTHER]);
    store.setActiveSpaceId('space-1');
  });

  it('leaves the active Space without joining the survivor', () => {
    const clearRoom = vi.fn();
    const { result } = renderHook(() =>
      useSpaces(clearRoom, vi.fn().mockResolvedValue('exists'), 'u-test'),
    );

    act(() => result.current.deleteSpace('space-1'));

    expect(result.current.currentSpaceId).toBeNull();
    expect(store.getActiveSpaceId()).toBeNull();
    expect(result.current.rooms).toEqual([]);
    expect(clearRoom).toHaveBeenCalled();
    // Still there to be picked from the space menu — a no-Space state, not an empty one.
    expect(result.current.spaces.map((s) => s.id)).toEqual(['space-2']);
    expect(store.getSpaces().map((s) => s.id)).toEqual(['space-2']);
  });

  it('leaves the last Space the same way', () => {
    const { result } = mount();

    act(() => result.current.deleteSpace('space-2'));
    act(() => result.current.deleteSpace('space-1'));

    expect(result.current.currentSpaceId).toBeNull();
    expect(store.getActiveSpaceId()).toBeNull();
    expect(result.current.spaces).toEqual([]);
  });

  it('deleting a Space we are not in leaves the active one alone', () => {
    const { result } = mount();

    act(() => result.current.deleteSpace('space-2'));

    expect(result.current.currentSpaceId).toBe('space-1');
    expect(store.getActiveSpaceId()).toBe('space-1');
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
    let before = '';
    act(() => {
      before = result.current.ensureSpaceIdentityToken('space-1');
    });

    act(() => result.current.deleteSpace('space-1'));
    await act(async () => {
      await result.current.addSpace('space-1', 'join');
    });

    let after = '';
    act(() => {
      after = result.current.ensureSpaceIdentityToken('space-1');
    });
    expect(after).toBe(before);
    expect(store.getSpaces().find((s) => s.id === 'space-1')!.identityToken).toBe(before);
  });
});

describe('useSpaces.setPendingSpaceName', () => {
  it('marks an unsent rename in state and on disk', () => {
    const { result } = mount();

    act(() => result.current.setPendingSpaceName('space-1', 'Attic'));

    expect(result.current.spaces.find((s) => s.id === 'space-1')!.pendingName).toBe('Attic');
    expect(store.getSpaces().find((s) => s.id === 'space-1')!.pendingName).toBe('Attic');
  });

  it('DELETES the key on null rather than writing undefined into the settings JSON', () => {
    const { result } = mount();

    act(() => result.current.setPendingSpaceName('space-1', 'Attic'));
    act(() => result.current.setPendingSpaceName('space-1', null));

    const persisted = store.getSpaces().find((s) => s.id === 'space-1')!;
    expect('pendingName' in persisted).toBe(false);
  });
});
