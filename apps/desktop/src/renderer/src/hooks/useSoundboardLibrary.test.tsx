// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import type { SoundboardEditResult, SoundboardGroup, SoundboardLibraryClip } from '@chickadee/shared';
import { MAX_ACTIVE_SOUNDBOARD_CLIPS } from '@chickadee/shared';
import { useSoundboardLibrary, type SoundboardLibrary } from './useSoundboardLibrary';

/**
 * Pins the NEGATIVE invariant the broadcast debounce exists for. A manifest send
 * fans out to every member of the Space and re-plans sync on each of them, and
 * toggling clips one at a time is a burst by nature. Everything LOCAL still
 * lands on the click, which is what makes the delay safe, so the join-payload
 * ref is asserted to be immediate in the same breath.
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

/** Captured from onLibraryChanged, so a test can push a mutation like main does. */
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
  } as unknown as typeof window.chickadee;
});
afterEach(() => {
  vi.useRealTimers();
});

async function setup(positionColors: readonly string[] | null = null) {
  const send = vi.fn();
  const setSoundboardClips = vi.fn();
  const { result, rerender } = renderHook(
    (colors: readonly string[] | null) =>
      useSoundboardLibrary({ send, setSoundboardClips, enabled: true, customEnabled: true, positionColors: colors }),
    { initialProps: positionColors },
  );
  // Flush the mount's listLibrary() promise and the initial empty broadcast.
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  send.mockClear();
  setSoundboardClips.mockClear();
  return { send, setSoundboardClips, result, rerender };
}

/** One library mutation, as main's manifest-changed push delivers it. */
function change(clips: SoundboardLibraryClip[]): void {
  act(() => pushLibrary({ clips, groups: GROUPS }));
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

  // Position colours are SETTINGS-driven while everything else here is manifest-driven,
  // so this is the one advertised field a library mutation cannot carry. Drop
  // `positionColors` from the meta memo's deps and this is the only test that fails.
  it('re-broadcasts when only the position colours change, with the library untouched', async () => {
    const { send, rerender } = await setup(null);

    change([clip('a', true)]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(send.mock.calls[0][0].clips[0]).not.toHaveProperty('color');
    send.mockClear();

    rerender(['#8b5cf6']);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0].clips[0]).toMatchObject({ color: '#8b5cf6' });
  });
});

describe('useSoundboardLibrary — edits', () => {
  /** Answers every library edit the way main would, recording each call. */
  function answerEdits(result: SoundboardEditResult): unknown[][] {
    const calls: unknown[][] = [];
    const answer = (...args: unknown[]): Promise<SoundboardEditResult> => {
      calls.push(args);
      return Promise.resolve(result);
    };
    Object.assign(window.chickadee!.soundboard, { edit: answer });
    return calls;
  }

  async function mount({ enabled = true, customEnabled = true } = {}) {
    const { result } = renderHook(() =>
      useSoundboardLibrary({ send: vi.fn(), setSoundboardClips: vi.fn(), enabled, customEnabled, positionColors: null }),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    return result;
  }

  async function run(result: { current: SoundboardLibrary }, edit: (library: SoundboardLibrary) => void): Promise<void> {
    await act(async () => {
      edit(result.current);
      await vi.advanceTimersByTimeAsync(0);
    });
  }

  const CAP = `All ${MAX_ACTIVE_SOUNDBOARD_CLIPS} active-clip slots are in use. Deactivate or remove a sound first.`;

  it.each([
    ['a group past the ceiling', (l: SoundboardLibrary) => l.createGroup('Party'), { ok: false, error: 'too-many-groups' }, "You've reached the group limit."],
    ['an empty group name', (l: SoundboardLibrary) => l.createGroup(' '), { ok: false, error: 'invalid' }, 'Enter a group name.'],
    ['a refused group rename', (l: SoundboardLibrary) => l.renameGroup('g', ''), { ok: false, error: 'invalid' }, 'Enter a group name.'],
    ['one clip past the cap', (l: SoundboardLibrary) => l.setClipShared('h', true), { ok: false, error: 'too-many-active-clips' }, CAP],
    ['a group that did not fit', (l: SoundboardLibrary) => l.setGroupShared('g', true), { ok: true, skipped: 3 }, `3 clips could not be activated due to the ${MAX_ACTIVE_SOUNDBOARD_CLIPS}-clip limit.`],
    ['one clip that did not fit', (l: SoundboardLibrary) => l.setGroupShared('g', true), { ok: true, skipped: 1 }, `1 clip could not be activated due to the ${MAX_ACTIVE_SOUNDBOARD_CLIPS}-clip limit.`],
    ['a refused clip rename', (l: SoundboardLibrary) => l.renameClip('h', ''), { ok: false, error: 'invalid' }, 'Enter a sound name.'],
    ['a refused icon', (l: SoundboardLibrary) => l.setClipIcon('h', null), { ok: false, error: 'invalid' }, "Couldn't set that icon."],
    ['a refused colour', (l: SoundboardLibrary) => l.setClipColor('h', null), { ok: false, error: 'invalid' }, "Couldn't set that color."],
  ] as const)('says why for %s', async (_what, edit, answer, notice) => {
    answerEdits(answer);
    const result = await mount();

    await run(result, edit);

    expect(result.current.actionError).toBe(notice);
  });

  it.each([
    ['a clip switch refused as malformed', (l: SoundboardLibrary) => l.setClipShared('h', true), { ok: false, error: 'invalid' }],
    ['a group that fit whole', (l: SoundboardLibrary) => l.setGroupShared('g', true), { ok: true, skipped: 0 }],
    ['a rename that landed', (l: SoundboardLibrary) => l.renameClip('h', 'Horn'), { ok: true }],
  ] as const)('says nothing for %s', async (_what, edit, answer) => {
    answerEdits(answer);
    const result = await mount();

    await run(result, edit);

    expect(result.current.actionError).toBeNull();
  });

  it('asks main for nothing while the soundboard is off', async () => {
    const calls = answerEdits({ ok: true });
    const result = await mount({ enabled: false });

    await run(result, (l) => {
      l.createGroup('Party');
      l.renameGroup('g', 'Party');
      l.deleteGroup('g');
      l.reorderGroup('g', null);
      l.setGroupShared('g', true);
      l.setClipShared('h', true);
      l.moveClip('h', 'g', null);
      l.renameClip('h', 'Horn');
      l.setClipIcon('h', null);
      l.setClipColor('h', null);
      l.removeClip('h');
    });

    expect(calls).toEqual([]);
  });

  it('adds files only with custom sounds on, one pick at a time, reporting every failure', async () => {
    let finish!: (result: { errors: string[] }) => void;
    const addFiles = vi.fn(() => new Promise<{ errors: string[] }>((resolve) => (finish = resolve)));
    Object.assign(window.chickadee!.soundboard, { addFiles });

    const off = await mount({ customEnabled: false });
    await run(off, (l) => l.addFiles('g'));
    expect(addFiles).not.toHaveBeenCalled();

    const result = await mount();
    await run(result, (l) => l.addFiles('g'));
    expect(result.current.isAddingFiles).toBe(true);
    await run(result, (l) => l.addFiles('g'));
    expect(addFiles).toHaveBeenCalledTimes(1);

    await act(async () => {
      finish({ errors: ['a.wav: bad', 'b.wav: bad'] });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.isAddingFiles).toBe(false);
    expect(result.current.addError).toBe('a.wav: bad\nb.wav: bad');
  });
});
