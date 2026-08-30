// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import type { SoundboardCategory, SoundboardLibraryClip } from '@chickadee/shared';
import { useSoundboardLibrary } from './useSoundboardLibrary';

/**
 * Pins the NEGATIVE invariant the broadcast debounce exists for. A manifest send
 * is a `space-full` mirror, so the server answers each one with the whole
 * SpacePresence — avatar included — to every member of the Space; toggling clips
 * one at a time is a burst by nature. Everything LOCAL still lands on the click,
 * which is what makes the delay safe, so the join-payload ref is asserted to be
 * immediate in the same breath.
 */

type Library = { clips: SoundboardLibraryClip[]; categories: SoundboardCategory[] };

const CATEGORIES: SoundboardCategory[] = [{ id: 'cat', name: 'Party' }];

const clip = (hash: string, shared: boolean): SoundboardLibraryClip => ({
  hash,
  name: `clip-${hash}`,
  durationMs: 1000,
  sizeBytes: 1000,
  categoryId: 'cat',
  shared,
});

/** Captured from onLibraryChanged, so a test can push a mutation like main does. */
let pushLibrary: (lib: Library) => void = () => {};

beforeEach(() => {
  vi.useFakeTimers();
  window.chickadee = {
    soundboard: {
      listLibrary: () => Promise.resolve({ clips: [], categories: CATEGORIES }),
      onLibraryChanged: (cb: (lib: Library) => void) => {
        pushLibrary = cb;
        return () => {};
      },
    },
  } as unknown as typeof window.chickadee;
});
afterEach(() => {
  vi.useRealTimers();
});

async function setup() {
  const send = vi.fn();
  const setSoundboardClips = vi.fn();
  const { result } = renderHook(() =>
    useSoundboardLibrary({ send, setSoundboardClips, enabled: true, customEnabled: true }),
  );
  // Flush the mount's listLibrary() promise and the initial empty broadcast.
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  send.mockClear();
  setSoundboardClips.mockClear();
  return { send, setSoundboardClips, result };
}

/** One library mutation, as main's manifest-changed push delivers it. */
function change(clips: SoundboardLibraryClip[]): void {
  act(() => pushLibrary({ clips, categories: CATEGORIES }));
}

describe('useSoundboardLibrary — manifest broadcast', () => {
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
    expect(send.mock.calls[0][0].clips.map((c: { hash: string }) => c.hash)).toEqual(['a', 'b', 'c']);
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

  // The ref feeds the next join(); deferring it would let a reconnect landing
  // inside the window advertise a manifest the user has already changed.
  it('updates the join-payload ref immediately, without waiting for the debounce', async () => {
    const { send, setSoundboardClips } = await setup();

    change([clip('a', true)]);
    expect(setSoundboardClips).toHaveBeenCalledTimes(1);
    expect(setSoundboardClips.mock.calls[0][0].map((c: { hash: string }) => c.hash)).toEqual(['a']);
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
});
