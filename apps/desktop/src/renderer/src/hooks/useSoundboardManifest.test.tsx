// @vitest-environment jsdom
import type { BridgeStub } from '../lib/bridgeStub';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import type { SoundboardGroup, SoundboardLibraryClip } from '@chickadee/shared';
import { createLocalPeer, type SetMirror } from '../lib/localPeer';
import { writeSettings } from '../lib/settings';
import { useSoundboardManifest } from './useSoundboardManifest';

// The seal has its own suites; a transparent stand-in keeps the manifest readable and the send synchronous.
vi.mock('../lib/spaceCipher', async () => {
  const { useEffect } = await import('react');
  return {
    useSealedMirror: (setMirror: SetMirror, _kind: string, value: unknown) =>
      useEffect(() => setMirror('soundboard-manifest-state', { box: JSON.stringify(value) }), [setMirror, value]),
  };
});

/** The clips a manifest send, or a join, carried. */
const clipsOf = (box: string | undefined): { hash: string; color?: string }[] => JSON.parse(box ?? '[]');

/**
 * Pins the NEGATIVE invariant the broadcast debounce exists for, through the
 * Local Peer that holds it. A manifest send fans out to every member of the Space
 * and re-plans sync on each of them, and toggling clips one at a time is a burst
 * by nature. Everything LOCAL still lands on the click, which is what makes the
 * delay safe, so the join is asserted to carry a change at once in the same breath.
 */

type Library = { clips: SoundboardLibraryClip[]; groups: SoundboardGroup[] };

const GROUPS: SoundboardGroup[] = [{ id: 'cat', name: 'Party' }];

const clip = (hash: string, shared: boolean): SoundboardLibraryClip => ({
  hash,
  name: `clip-${hash}`,
  durationMs: 1000,
  sizeBytes: 1000,
  groupId: 'cat',
  shared,
});

/**
 * Captured from onLibraryChanged, so a test can push a mutation like main does.
 * The mirror connects once per file and outlives each test's stub.
 */
let pushLibrary: (lib: Library) => void = () => {};

beforeEach(() => {
  vi.useFakeTimers();
  window.chickadee = {
    soundboard: {
      listLibrary: () => Promise.resolve({ clips: [], groups: GROUPS }),
      onLibraryChanged: (cb: (lib: Library) => void) => {
        pushLibrary = cb;
        return () => {};
      },
    },
  } satisfies BridgeStub as unknown as typeof window.chickadee;
});
afterEach(() => {
  vi.useRealTimers();
});

async function setup() {
  writeSettings({ soundboardColorSource: 'clip' });
  const send = vi.fn();
  const peer = createLocalPeer(send);
  renderHook(() => useSoundboardManifest({ setMirror: peer.set, enabled: true, customEnabled: true }));
  // The mirror is module-level, so each test starts from an empty library.
  change([]);
  // Flush the mount's listLibrary() promise and the initial empty broadcast.
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  send.mockClear();
  return { send, peer };
}

/** One library mutation, as main's manifest-changed push delivers it. */
function change(clips: SoundboardLibraryClip[]): void {
  act(() => pushLibrary({ clips, groups: GROUPS }));
}

describe('useSoundboardManifest', () => {
  it('coalesces a burst of activations into ONE space-wide send', async () => {
    const { send } = await setup();

    change([clip('a', true)]);
    change([clip('a', true), clip('b', true)]);
    change([clip('a', true), clip('b', true), clip('c', true)]);
    expect(send).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(clipsOf(send.mock.calls[0][0].box).map((c) => c.hash)).toEqual(['a', 'b', 'c']);
  });

  it('sends NOTHING when a toggle is undone inside the window', async () => {
    const { send } = await setup();

    change([clip('a', true)]);
    change([clip('a', false)]);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(send).not.toHaveBeenCalled();
  });

  // Deferring the join too would let a reconnect landing inside the window
  // advertise a manifest the user has already changed.
  it('carries a change in the next join at once, without waiting for the debounce', async () => {
    const { send, peer } = await setup();

    change([clip('a', true)]);
    expect(clipsOf(peer.open().joinFields.soundboardBox).map((c) => c.hash)).toEqual(['a']);
    expect(send).not.toHaveBeenCalled();
  });

  it('still sends a second time for a change made after the first settled', async () => {
    const { send } = await setup();

    change([clip('a', true)]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    change([clip('a', true), clip('b', true)]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(send).toHaveBeenCalledTimes(2);
  });

  // The signature guard predates the debounce and must survive it: most library
  // mutations don't change what is advertised at all.
  it('never sends for a mutation that leaves the advertised manifest identical', async () => {
    const { send } = await setup();

    change([clip('a', true), clip('b', false)]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    send.mockClear();

    // Reordering an inactive clip: same advertised bytes, so nothing to say.
    change([clip('b', false), clip('a', true)]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(send).not.toHaveBeenCalled();
  });

  // Position colours are SETTINGS-driven while everything else here is manifest-driven,
  // so this is the one advertised field a library mutation cannot carry. Drop
  // `positionColors` from the meta memo's deps and this is the only test that fails.
  it('re-broadcasts when only the position colours change, with the library untouched', async () => {
    const { send } = await setup();

    change([clip('a', true)]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(clipsOf(send.mock.calls[0][0].box)[0]).not.toHaveProperty('color');
    send.mockClear();

    act(() => writeSettings({ soundboardColorSource: 'position', soundboardPositionColors: ['#8b5cf6'] }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(clipsOf(send.mock.calls[0][0].box)[0]).toMatchObject({ color: '#8b5cf6' });
  });
});
