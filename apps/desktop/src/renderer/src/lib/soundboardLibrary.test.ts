// @vitest-environment jsdom
import type { BridgeStub } from './bridgeStub';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  PersistedSettings,
  SoundboardEditResult,
  SoundboardGroup,
  SoundboardLibrary,
  SoundboardLibraryClip,
} from '@chickadee/shared';
import { MAX_ACTIVE_SOUNDBOARD_CLIPS } from '@chickadee/shared';

type Library = typeof import('./soundboardLibrary');

/**
 * The renderer's copy of the library and the edits made through it. Each test
 * loads a fresh module after stubbing the bridge, since the settings store it
 * gates on reads the bridge at load and the mirror connects only once.
 */

let push: (library: SoundboardLibrary) => void;
let edits: unknown[];
let answer: SoundboardEditResult;

async function load(settings: Partial<PersistedSettings> = {}, soundboard: Record<string, unknown> = {}): Promise<Library> {
  vi.resetModules();
  edits = [];
  answer = { ok: true };
  window.chickadee = {
    settings,
    saveSettings: vi.fn(),
    soundboard: {
      listLibrary: () => Promise.resolve({ clips: [], groups: [] }),
      onLibraryChanged: (receive: (library: SoundboardLibrary) => void) => {
        push = receive;
        return () => {};
      },
      edit: (change: unknown) => {
        edits.push(change);
        return Promise.resolve(answer);
      },
      ...soundboard,
    },
  } satisfies BridgeStub as unknown as typeof window.chickadee;
  return import('./soundboardLibrary');
}

const group = (id: string): SoundboardGroup => ({ id, name: id });

const clip = (hash: string, groupId: string, shared: boolean): SoundboardLibraryClip => ({
  hash,
  name: hash,
  durationMs: 1000,
  sizeBytes: 1000,
  groupId,
  shared,
});

async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('the library mirror', () => {
  it('lists main\'s library once, when its first reader subscribes', async () => {
    const listLibrary = vi.fn(() => Promise.resolve({ clips: [clip('a', 'g', true)], groups: [group('g')] }));
    const library = await load({}, { listLibrary });
    expect(listLibrary).not.toHaveBeenCalled();

    library.subscribeSoundboardLibrary(() => {});
    library.subscribeSoundboardLibrary(() => {});
    await settle();

    expect(listLibrary).toHaveBeenCalledTimes(1);
    expect(library.readSoundboardLibrary().clips.map((c) => c.hash)).toEqual(['a']);
  });

  it('takes each pushed library whole, with its active list in display order', async () => {
    const library = await load();
    library.subscribeSoundboardLibrary(() => {});
    await settle();

    push({ clips: [clip('b', 'g2', true), clip('a', 'g1', true), clip('c', 'g1', false)], groups: [group('g1'), group('g2')] });

    expect(library.readSoundboardLibrary().active.map((c) => c.hash)).toEqual(['a', 'b']);
  });

  // App's activeOwnHashes memo, and the pull behind it, key on this identity.
  it('keeps the library and its active list as they were when only the status changes', async () => {
    const library = await load();
    const listener = vi.fn();
    library.subscribeSoundboardLibrary(listener);
    await settle();
    push({ clips: [clip('a', 'g', true)], groups: [group('g')] });
    const before = library.readSoundboardLibrary();
    answer = { ok: false, error: 'invalid' };

    library.renameClip('a', '');
    await settle();

    expect(library.readSoundboardLibraryStatus().notice).toEqual({ text: 'Enter a sound name.', at: 'a' });
    expect(library.readSoundboardLibrary()).toBe(before);
    expect(listener).toHaveBeenCalled();
  });
});

describe('edits', () => {
  const CAP = {
    text: `${MAX_ACTIVE_SOUNDBOARD_CLIPS}-clip limit reached`,
    title: `All ${MAX_ACTIVE_SOUNDBOARD_CLIPS} active-clip slots are in use. Deactivate or remove a sound first.`,
  };

  it.each([
    ['a group past the ceiling', (l: Library) => l.createGroup('Party'), { ok: false, error: 'too-many-groups' }, { text: "You've reached the group limit." }],
    ['an empty group name', (l: Library) => l.createGroup(' '), { ok: false, error: 'invalid' }, { text: 'Enter a group name.' }],
    ['a refused group rename', (l: Library) => l.renameGroup('g', ''), { ok: false, error: 'invalid' }, { text: 'Enter a group name.', at: 'g' }],
    ['one clip past the cap', (l: Library) => l.setClipShared('h', true), { ok: false, error: 'too-many-active-clips' }, { ...CAP, at: 'h' }],
    ['a refused clip rename', (l: Library) => l.renameClip('h', ''), { ok: false, error: 'invalid' }, { text: 'Enter a sound name.', at: 'h' }],
    ['a refused icon', (l: Library) => l.setClipIcon(['h'], null), { ok: false, error: 'invalid' }, { text: "Couldn't set that icon.", at: 'h' }],
    ['a refused colour', (l: Library) => l.setClipColor(['h'], null), { ok: false, error: 'invalid' }, { text: "Couldn't set that color.", at: 'h' }],
  ] as const)('says why for %s', async (_what, run, result, notice) => {
    const library = await load();
    answer = result;

    run(library);
    await settle();

    expect(library.readSoundboardLibraryStatus().notice).toEqual(notice);
  });

  it.each([
    [3, '3 clips'],
    [1, '1 clip'],
  ] as const)('says under its row, with Settings open, that %i of a group did not fit', async (skipped, clips) => {
    const library = await load();
    const { openModal } = await import('./modals');
    const { readToasts } = await import('./toasts');
    openModal({ kind: 'settings', tab: 'soundboard' });
    answer = { ok: true, skipped };

    library.toggleGroup('g');
    await settle();

    expect(library.readSoundboardLibraryStatus().notice).toEqual({
      at: 'g',
      text: `${clips} skipped (${MAX_ACTIVE_SOUNDBOARD_CLIPS}-clip limit)`,
      title: `${clips} could not be activated due to the ${MAX_ACTIVE_SOUNDBOARD_CLIPS}-clip limit.`,
    });
    expect(readToasts()).toEqual([]);
  });

  it('says in a toast, with Settings closed, that a group did not fit, and nothing when it did', async () => {
    const library = await load();
    const { readToasts } = await import('./toasts');
    answer = { ok: true, skipped: 0 };
    library.toggleGroup('g');
    await settle();
    expect(readToasts()).toEqual([]);

    answer = { ok: true, skipped: 3 };
    library.toggleGroup('g');
    await settle();

    expect(library.readSoundboardLibraryStatus().notice).toBeNull();
    expect(readToasts()).toMatchObject([{ text: `3 clips skipped (${MAX_ACTIVE_SOUNDBOARD_CLIPS}-clip limit)`, info: true }]);
  });

  it.each([
    ['a clip switch refused as malformed', (l: Library) => l.setClipShared('h', true), { ok: false, error: 'invalid' }],
    ['a group that fit whole', (l: Library) => l.toggleGroup('g'), { ok: true, skipped: 0 }],
    ['a rename that landed', (l: Library) => l.renameClip('h', 'Horn'), { ok: true }],
  ] as const)('says nothing for %s', async (_what, run, result) => {
    const library = await load();
    answer = result;

    run(library);
    await settle();

    expect(library.readSoundboardLibraryStatus().notice).toBeNull();
  });

  it("anchors a refused edit of several clips at their group's row", async () => {
    const library = await load();
    library.subscribeSoundboardLibrary(() => {});
    await settle();
    push({ clips: [clip('h', 'g', false), clip('i', 'g', false)], groups: [group('g')] });
    answer = { ok: false, error: 'invalid' };

    library.setClipColor(['h', 'i'], null);
    await settle();

    expect(library.readSoundboardLibraryStatus().notice).toEqual({ text: "Couldn't set that color.", at: 'g' });
  });

  it('clears a notice after three seconds, a newer one restarting the clock', async () => {
    const library = await load();
    answer = { ok: false, error: 'invalid' };

    library.renameClip('h', '');
    await vi.advanceTimersByTimeAsync(2000);
    library.renameGroup('g', '');
    await vi.advanceTimersByTimeAsync(2000);
    expect(library.readSoundboardLibraryStatus().notice).toEqual({ text: 'Enter a group name.', at: 'g' });

    await vi.advanceTimersByTimeAsync(1000);
    expect(library.readSoundboardLibraryStatus().notice).toBeNull();
  });

  it('asks main for nothing while the soundboard is off', async () => {
    const library = await load({ soundboardEnabled: false });

    library.createGroup('Party');
    library.renameGroup('g', 'Party');
    library.deleteGroup('g');
    library.reorderGroup('g', null);
    library.toggleGroup('g');
    library.setClipShared('h', true);
    library.moveClip('h', 'g', null);
    library.renameClip('h', 'Horn');
    library.setClipIcon(['h'], null);
    library.setClipColor(['h'], null);
    library.removeClip('h');
    await settle();

    expect(edits).toEqual([]);
  });

  it('adds files only with custom sounds on, one pick at a time, reporting every failure', async () => {
    let finish!: (result: { errors: string[] }) => void;
    const addFiles = vi.fn(() => new Promise<{ errors: string[] }>((resolve) => (finish = resolve)));

    const off = await load({ soundboardCustomEnabled: false }, { addFiles });
    off.addFiles('g');
    expect(addFiles).not.toHaveBeenCalled();

    const library = await load({}, { addFiles });
    library.addFiles('g');
    expect(library.readSoundboardLibraryStatus().adding).toBe(true);
    library.addFiles('g');
    library.addFilesFromPaths(['C:/x/a.wav'], 'g');
    expect(addFiles).toHaveBeenCalledTimes(1);

    finish({ errors: ['a.wav: bad', 'b.wav: bad'] });
    await settle();
    expect(library.readSoundboardLibraryStatus()).toMatchObject({
      adding: false,
      addError: { groupId: 'g', lines: ['a.wav: bad', 'b.wav: bad'] },
    });

    await vi.advanceTimersByTimeAsync(10_000);
    expect(library.readSoundboardLibraryStatus().addError).not.toBeNull();

    library.clearAddError();
    expect(library.readSoundboardLibraryStatus().addError).toBeNull();
  });

  it('clears an import error when the next pick starts', async () => {
    const addFiles = vi.fn().mockResolvedValueOnce({ errors: ['a.wav: bad'] }).mockReturnValueOnce(new Promise(() => {}));
    const library = await load({}, { addFiles });
    library.addFiles('g');
    await settle();
    expect(library.readSoundboardLibraryStatus().addError).not.toBeNull();

    library.addFiles('g');

    expect(library.readSoundboardLibraryStatus()).toMatchObject({ adding: true, addError: null });
  });
});

describe('deleting a group', () => {
  const bindings: Partial<PersistedSettings> = {
    soundboardGroupHotkeys: { g1: 'F5', g2: 'F6' },
    soundboardGroupMidiNotes: { g1: 36, g2: 37 },
    soundboardCollapsedGroups: ['g1', 'g2'],
  };
  const saved = (): ReturnType<typeof vi.fn> =>
    (window.chickadee as unknown as { saveSettings: ReturnType<typeof vi.fn> }).saveSettings;

  // Whoever deleted it: the settings keyed by its id go with it.
  it('forgets the group\'s key, pad and collapsed state once main stops listing it', async () => {
    const library = await load(bindings);
    const { readSetting } = await import('./settings');
    library.subscribeSoundboardLibrary(() => {});
    await settle();
    push({ clips: [], groups: [group('g1'), group('g2')] });

    push({ clips: [], groups: [group('g2')] });

    expect(readSetting('soundboardGroupHotkeys')).toEqual({ g2: 'F6' });
    expect(readSetting('soundboardGroupMidiNotes')).toEqual({ g2: 37 });
    expect(readSetting('soundboardCollapsedGroups')).toEqual(['g2']);
    expect(saved()).toHaveBeenCalledTimes(1);
  });

  // Before main's first answer every group looks gone, and a group with nothing
  // bound has nothing to forget.
  it('forgets nothing on the first library, and writes nothing for a group with nothing bound', async () => {
    const library = await load(bindings, {
      listLibrary: () => Promise.resolve({ clips: [], groups: [group('g2'), group('g3')] }),
    });
    const { readSetting } = await import('./settings');
    library.subscribeSoundboardLibrary(() => {});
    await settle();

    push({ clips: [], groups: [group('g2')] });

    expect(readSetting('soundboardGroupHotkeys')).toEqual(bindings.soundboardGroupHotkeys);
    expect(saved()).not.toHaveBeenCalled();
  });
});

describe('panelAddTarget', () => {
  it('picks the first group in group order that holds an active clip', async () => {
    const library = await load();
    const lib = {
      clips: [clip('1', 'g3', true), clip('2', 'g2', true)],
      groups: [group('g1'), group('g2'), group('g3')],
    };
    expect(library.panelAddTarget(lib)).toBe('g2');
  });

  it('skips empty and fully inactive groups, and is undefined when none is on', async () => {
    const library = await load();
    const groups = [group('g1'), group('g2'), group('g3')];
    expect(library.panelAddTarget({ clips: [clip('1', 'g2', false), clip('2', 'g3', true)], groups })).toBe('g3');
    expect(library.panelAddTarget({ clips: [clip('1', 'g2', false)], groups })).toBeUndefined();
  });

  it('reads the live library when given none', async () => {
    const library = await load();
    library.subscribeSoundboardLibrary(() => {});
    await settle();
    push({ clips: [clip('1', 'g2', true)], groups: [group('g1'), group('g2')] });
    expect(library.panelAddTarget()).toBe('g2');
  });
});

// The one place the direction is decided, for the manager's button, the panel's
// chips and a group's key or pad alike.
describe('toggleGroup', () => {
  it.each([
    ['turns a fully inactive group on', 'off', true],
    ['turns a partly active group off', 'some', false],
    ['turns a fully active group off', 'all', false],
  ] as const)('%s', async (_what, id, shared) => {
    const library = await load();
    library.subscribeSoundboardLibrary(() => {});
    await settle();
    push({
      clips: [clip('1', 'off', false), clip('2', 'some', true), clip('3', 'some', false), clip('4', 'all', true)],
      groups: [group('off'), group('some'), group('all')],
    });

    library.toggleGroup(id);
    await settle();

    expect(edits).toEqual([{ type: 'set-group-shared', id, shared }]);
  });
});
