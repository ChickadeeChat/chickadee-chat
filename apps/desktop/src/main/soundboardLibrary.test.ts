import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SoundboardGroup, SoundboardLibraryClip } from '@chickadee/shared';
import { MAX_ACTIVE_SOUNDBOARD_CLIPS, MAX_SOUNDBOARD_GROUPS_TOTAL, UNGROUPED_GROUP_ID } from '@chickadee/shared';

/**
 * The library's glue, end to end: real files in a temp userData, with Electron,
 * the IPC registration and ffmpeg faked. soundboardLibraryLogic.test.ts proves
 * each rule; this proves what the handlers do with them — what reaches disk,
 * what reaches the renderer, which cache files go, and in what order.
 */

const env = vi.hoisted(() => ({
  userData: '',
  /** 'persist', 'push', 'unlink:<hash>' and 'transcode', in the order they happened. */
  events: [] as string[],
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  /** What the startup sweep reports as missing from the cache. */
  missing: [] as string[],
  /** The dialog's pick, or null for a cancelled one. */
  picked: null as string[] | null,
  /** Holds every transcode until released, so a test can edit the library mid-batch. */
  gate: null as Promise<void> | null,
}));

vi.mock('electron', () => ({
  app: { getPath: () => env.userData, on: () => {} },
  dialog: {
    showOpenDialog: async () => (env.picked ? { canceled: false, filePaths: env.picked } : { canceled: true, filePaths: [] }),
  },
}));

vi.mock('./ipcHandle', () => ({
  handleInvoke: (channel: string, handler: (...args: unknown[]) => unknown) => {
    env.handlers.set(channel, handler);
  },
}));

// Bytes derived from the source name and the cut, so one source always hashes
// the same and every distinct cut hashes differently — the two properties the
// content-addressed library relies on.
vi.mock('./soundboardTranscode', async () => {
  const { writeFile } = await import('node:fs/promises');
  const { basename } = await import('node:path');
  return {
    transcodeClip: async (input: string, output: string, profile: unknown) => {
      env.events.push('transcode');
      if (env.gate) await env.gate;
      const cut = typeof profile === 'object' && profile !== null ? (profile as { startMs: number; endMs: number }) : null;
      await writeFile(output, cut ? `cut:${basename(input)}:${cut.startMs}-${cut.endMs}` : `ingest:${basename(input)}`);
      return { outputPath: output, durationMs: cut ? cut.endMs - cut.startMs : 1000 };
    },
  };
});

vi.mock('./atomicWrite', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./atomicWrite')>();
  return {
    atomicWriteFileSync: (path: string, data: string) => {
      env.events.push('persist');
      actual.atomicWriteFileSync(path, data);
    },
  };
});

vi.mock('./soundboardCache', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./soundboardCache')>();
  return {
    ...actual,
    sweepCache: async () => env.missing,
    removeCachedClip: async (hash: string) => {
      env.events.push(`unlink:${hash}`);
      await actual.removeCachedClip(hash);
    },
  };
});

type Library = { clips: SoundboardLibraryClip[]; groups: SoundboardGroup[] };

const MANIFEST_CHANGED = 'chickadee:soundboard-manifest-changed';

/** A valid content hash from one hex character. */
const h = (c: string): string => c.repeat(64);

const sha = (text: string): string => createHash('sha256').update(text).digest('hex');

const group = (id: string): SoundboardGroup => ({ id, name: id });

const clip = (hash: string, groupId: string, shared = false, name = `Clip ${hash.slice(0, 4)}`): SoundboardLibraryClip => ({
  hash,
  name,
  durationMs: 4000,
  sizeBytes: 1000,
  groupId,
  shared,
});

/** `count` clips in `groupId`, their hashes distinct across groups via `prefix`. */
function clips(count: number, groupId: string, shared: boolean, prefix: string): SoundboardLibraryClip[] {
  return Array.from({ length: count }, (_, i) => clip(sha(`${prefix}${i}`), groupId, shared));
}

const manifestPath = (): string => join(env.userData, 'soundboard-manifest.json');
const cacheFile = (hash: string): string => join(env.userData, 'soundboard-cache', `${hash}.mp3`);
const readManifest = (): Library => JSON.parse(readFileSync(manifestPath(), 'utf8')) as Library;

const pushes: Library[] = [];

/**
 * A fresh main process per test: a new temp userData holding `seed` (a library,
 * or raw file text) plus a cache file for every hash the seed references, then
 * configureSoundboard() and the startup sweep settled. Events start empty.
 */
async function setup(seed?: Library | string) {
  env.userData = mkdtempSync(join(tmpdir(), 'chickadee-sb-'));
  env.events = [];
  env.handlers.clear();
  env.picked = null;
  env.gate = null;
  pushes.length = 0;
  mkdirSync(join(env.userData, 'soundboard-cache'), { recursive: true });
  if (seed !== undefined) {
    writeFileSync(manifestPath(), typeof seed === 'string' ? seed : JSON.stringify(seed));
    if (typeof seed !== 'string') {
      for (const c of seed.clips) {
        writeFileSync(cacheFile(c.hash), 'audio');
        if (c.trim) writeFileSync(cacheFile(c.trim.original.hash), 'audio');
      }
    }
  }

  vi.resetModules();
  const lib = await import('./soundboardLibrary');
  lib.setSoundboardMainWindow({
    isDestroyed: () => false,
    webContents: {
      send: (channel: string, payload: unknown) => {
        if (channel !== MANIFEST_CHANGED) return;
        env.events.push('push');
        pushes.push(payload as Library);
      },
    },
  } as never);
  lib.configureSoundboard();
  await settle();
  const loadEvents = env.events;
  env.events = [];
  return { loadEvents };
}

/** Lets the fire-and-forget startup sweep, and anything else queued, run. */
async function settle(): Promise<void> {
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
}

async function invoke<T = unknown>(channel: string, ...args: unknown[]): Promise<T> {
  const handler = env.handlers.get(channel);
  if (!handler) throw new Error(`no handler for ${channel}`);
  return (await handler({}, ...args)) as T;
}

const list = (): Promise<Library> => invoke<Library>('chickadee:soundboard-list-library');

afterEach(() => {
  rmSync(env.userData, { recursive: true, force: true });
});

describe('library edits', () => {
  const A = h('a');
  const B = h('b');

  // Every edit that changes something: exactly one persist, then one push, and
  // what reached disk is what the renderer was sent.
  it.each([
    ['create-group', ['chickadee:soundboard-create-group', 'Party'], (lib: Library) => lib.groups.some((g) => g.name === 'Party')],
    ['rename-group', ['chickadee:soundboard-rename-group', 'g1', 'Renamed'], (lib: Library) => lib.groups[0]!.name === 'Renamed'],
    ['reorder-group', ['chickadee:soundboard-reorder-group', 'g2', 'g1'], (lib: Library) => lib.groups[0]!.id === 'g2'],
    ['rename-clip', ['chickadee:soundboard-rename-clip', A, 'Airhorn'], (lib: Library) => lib.clips[0]!.name === 'Airhorn'],
    ['move-clip', ['chickadee:soundboard-move-clip', A, 'g2', null], (lib: Library) => lib.clips.find((c) => c.hash === A)!.groupId === 'g2'],
    ['set-clip-icon', ['chickadee:soundboard-set-clip-icon', A, 'bell'], (lib: Library) => lib.clips[0]!.icon === 'bell'],
    ['set-clip-color', ['chickadee:soundboard-set-clip-color', A, '#ff6700'], (lib: Library) => lib.clips[0]!.color === '#ff6700'],
    ['set-clip-shared', ['chickadee:soundboard-set-clip-shared', A, true], (lib: Library) => lib.clips[0]!.shared],
  ] as const)('%s persists once, then pushes the same library once', async (_name, [channel, ...args], changed) => {
    await setup({ clips: [clip(A, 'g1'), clip(B, 'g2')], groups: [group('g1'), group('g2')] });

    await invoke(channel, ...args);

    expect(env.events).toEqual(['persist', 'push']);
    expect(changed(readManifest())).toBe(true);
    expect(pushes[0]).toEqual(readManifest());
  });

  it('refuses a group past the total-group ceiling without writing', async () => {
    const groups = Array.from({ length: MAX_SOUNDBOARD_GROUPS_TOTAL }, (_, i) => group(`g${i}`));
    await setup({ clips: [], groups });

    const result = await invoke<{ ok: boolean; error?: string }>('chickadee:soundboard-create-group', 'One more');

    expect(result).toMatchObject({ ok: false, error: 'too-many-groups' });
    expect(env.events).toEqual([]);
  });

  it('refuses one more active clip at the cap without writing', async () => {
    const full = clips(MAX_ACTIVE_SOUNDBOARD_CLIPS, 'g1', true, 'on');
    await setup({ clips: [...full, clip(A, 'g1')], groups: [group('g1')] });

    const result = await invoke<{ ok: boolean; error?: string }>('chickadee:soundboard-set-clip-shared', A, true);

    expect(result).toEqual({ ok: false, error: 'too-many-active-clips' });
    expect(env.events).toEqual([]);
  });

  it.each([
    ['a bad hash', 'chickadee:soundboard-rename-clip', ['not-a-hash', 'Name']],
    ['a bad hash', 'chickadee:soundboard-remove-clip', ['not-a-hash']],
    ['a bad hash', 'chickadee:soundboard-set-clip-icon', ['not-a-hash', 'bell']],
    ['a non-string group', 'chickadee:soundboard-move-clip', [A, 7, null]],
    ['a non-string target', 'chickadee:soundboard-move-clip', [A, 'g2', 7]],
    ['a non-string id', 'chickadee:soundboard-reorder-group', [7, null]],
    ['a non-string id', 'chickadee:soundboard-delete-group', [7]],
    ['a non-boolean flag', 'chickadee:soundboard-set-clip-shared', [A, 'yes']],
    ['a non-boolean flag', 'chickadee:soundboard-set-group-shared', ['g1', 'yes']],
  ] as const)('writes and pushes nothing for %s (%s)', async (_what, channel, args) => {
    await setup({ clips: [clip(A, 'g1')], groups: [group('g1'), group('g2')] });

    await invoke(channel, ...args);

    expect(env.events).toEqual([]);
  });

  // A write is a space-wide fan-out on the renderer's side, so an edit that
  // leaves the library as it was must not produce one.
  it.each([
    ['moving an unknown clip', 'chickadee:soundboard-move-clip', [h('9'), 'g2', null]],
    ['moving a clip onto itself', 'chickadee:soundboard-move-clip', [A, 'g1', A]],
    ['reordering an unknown group', 'chickadee:soundboard-reorder-group', ['nope', null]],
    ['reordering a group before itself', 'chickadee:soundboard-reorder-group', ['g1', 'g1']],
    ['deleting an unknown group', 'chickadee:soundboard-delete-group', ['nope']],
    ['sharing an unknown clip', 'chickadee:soundboard-set-clip-shared', [h('9'), true]],
  ] as const)('writes and pushes nothing for an edit that changes nothing: %s', async (_what, channel, args) => {
    await setup({ clips: [clip(A, 'g1')], groups: [group('g1'), group('g2')] });

    await invoke(channel, ...args);

    expect(env.events).toEqual([]);
  });
});

describe('group activation', () => {
  it('swaps a full board from the END of group order, leaving a base group at the top on', async () => {
    const base = clips(5, 'base', true, 'base');
    const bank1 = clips(20, 'bank1', true, 'bank1');
    const bank2 = clips(20, 'bank2', false, 'bank2');
    await setup({ clips: [...base, ...bank1, ...bank2], groups: [group('base'), group('bank1'), group('bank2')] });

    const result = await invoke('chickadee:soundboard-set-group-shared', 'bank2', true);

    const lib = readManifest();
    const activeIn = (id: string): number => lib.clips.filter((c) => c.groupId === id && c.shared).length;
    expect([activeIn('base'), activeIn('bank1'), activeIn('bank2')]).toEqual([5, 0, 20]);
    expect(result).toEqual({ ok: true, skipped: 0 });
    expect(env.events).toEqual(['persist', 'push']);
  });

  it('fills a group larger than the cap and reports what did not fit', async () => {
    const big = clips(MAX_ACTIVE_SOUNDBOARD_CLIPS + 2, 'big', false, 'big');
    await setup({ clips: big, groups: [group('big')] });

    const result = await invoke('chickadee:soundboard-set-group-shared', 'big', true);

    expect(result).toEqual({ ok: true, skipped: 2 });
    expect(readManifest().clips.filter((c) => c.shared)).toHaveLength(MAX_ACTIVE_SOUNDBOARD_CLIPS);
  });

  it('switches a whole group off', async () => {
    await setup({ clips: clips(3, 'g1', true, 'g1'), groups: [group('g1')] });

    await invoke('chickadee:soundboard-set-group-shared', 'g1', false);

    expect(readManifest().clips.every((c) => !c.shared)).toBe(true);
  });
});

describe('deleting', () => {
  const CUT = h('c');
  const ORIGINAL = h('0');
  const trimmed: SoundboardLibraryClip = {
    ...clip(CUT, 'g1'),
    trim: { startMs: 0, endMs: 1000, original: { hash: ORIGINAL, durationMs: 4000, sizeBytes: 1000 } },
  };

  it('the last group takes its clips and their files with it, trim originals included', async () => {
    await setup({ clips: [trimmed], groups: [group('g1')] });

    await invoke('chickadee:soundboard-delete-group', 'g1');

    expect(readManifest()).toEqual({ clips: [], groups: [] });
    expect(existsSync(cacheFile(CUT))).toBe(false);
    expect(existsSync(cacheFile(ORIGINAL))).toBe(false);
  });

  it('any other group moves its clips to the first survivor and deletes no file', async () => {
    await setup({ clips: [trimmed], groups: [group('g0'), group('g1')] });

    await invoke('chickadee:soundboard-delete-group', 'g1');

    expect(readManifest().clips.map((c) => c.groupId)).toEqual(['g0']);
    expect(env.events.filter((e) => e.startsWith('unlink'))).toEqual([]);
    expect(existsSync(cacheFile(CUT))).toBe(true);
  });

  // The manifest is the source of truth and an unlink is best effort, so the
  // renderer hears about the edit before any file goes.
  it.each([
    ['removing a clip', 'chickadee:soundboard-remove-clip', [CUT], [`unlink:${CUT}`, `unlink:${ORIGINAL}`]],
    ['deleting the last group', 'chickadee:soundboard-delete-group', ['g1'], [`unlink:${CUT}`, `unlink:${ORIGINAL}`]],
  ] as const)('commits before it deletes files: %s', async (_what, channel, args, unlinks) => {
    await setup({ clips: [trimmed], groups: [group('g1')] });

    await invoke(channel, ...args);

    expect(env.events).toEqual(['persist', 'push', ...unlinks]);
  });

  it('a clip takes its files but keeps one another entry still references', async () => {
    // The trimmed clip's original is also a clip of its own: the source re-added.
    await setup({ clips: [trimmed, clip(ORIGINAL, 'g1')], groups: [group('g1')] });

    await invoke('chickadee:soundboard-remove-clip', CUT);

    expect(readManifest().clips.map((c) => c.hash)).toEqual([ORIGINAL]);
    expect(existsSync(cacheFile(CUT))).toBe(false);
    expect(existsSync(cacheFile(ORIGINAL))).toBe(true);
    expect(pushes.at(-1)!.clips.map((c) => c.hash)).toEqual([ORIGINAL]);
  });
});

describe('ingest', () => {
  const HORN = sha('ingest:air-horn.wav');

  it('adds a picked sound, reporting an unsupported file and a sound already in the library', async () => {
    await setup({ clips: [], groups: [group('g1')] });

    const first = await invoke<{ errors: string[] }>('chickadee:soundboard-add-files-from-paths', ['C:/x/air-horn.wav', 'C:/x/notes.txt'], 'g1');
    const again = await invoke<{ errors: string[] }>('chickadee:soundboard-add-files-from-paths', ['C:/x/air-horn.wav'], 'g1');

    expect(first.errors).toEqual(['notes.txt: unsupported file type']);
    expect(again.errors).toEqual(['Air Horn: already in your library.']);
    expect(readManifest().clips).toEqual([
      { hash: HORN, name: 'Air Horn', durationMs: 1000, sizeBytes: 'ingest:air-horn.wav'.length, groupId: 'g1', shared: true },
    ]);
    expect(existsSync(cacheFile(HORN))).toBe(true);
  });

  it('lands a clip inactive once the active cap is reached, rather than refusing it', async () => {
    await setup({ clips: clips(MAX_ACTIVE_SOUNDBOARD_CLIPS, 'g1', true, 'on'), groups: [group('g1')] });

    const result = await invoke<{ errors: string[] }>('chickadee:soundboard-add-files-from-paths', ['C:/x/air-horn.wav'], 'g1');

    expect(result.errors).toEqual([]);
    expect(readManifest().clips.find((c) => c.hash === HORN)!.shared).toBe(false);
  });

  it('lands a clip inactive in a group the user switched off', async () => {
    await setup({ clips: [clip(h('a'), 'g1', false)], groups: [group('g1')] });

    await invoke('chickadee:soundboard-add-files-from-paths', ['C:/x/air-horn.wav'], 'g1');

    expect(readManifest().clips.find((c) => c.hash === HORN)!.shared).toBe(false);
  });

  // Transcoding a batch takes seconds, and the manager is usable meanwhile.
  it.each([
    ['the first surviving group', [group('g1'), group('g2')], [group('g1')], 'g1'],
    ['the first-run group when none is left', [group('g2')], [{ id: UNGROUPED_GROUP_ID, name: 'Ungrouped' }], UNGROUPED_GROUP_ID],
  ] as const)('lands a batch whose group is deleted mid-batch in %s', async (_what, groups, after, landing) => {
    await setup({ clips: [], groups: [...groups] });
    let release!: () => void;
    env.gate = new Promise<void>((resolve) => {
      release = resolve;
    });

    const batch = invoke('chickadee:soundboard-add-files-from-paths', ['C:/x/a.wav', 'C:/x/b.wav'], 'g2');
    await vi.waitFor(() => expect(env.events).toContain('transcode'));
    await invoke('chickadee:soundboard-delete-group', 'g2');
    release();
    await batch;

    expect(readManifest().groups).toEqual(after);
    expect(readManifest().clips.map((c) => c.groupId)).toEqual([landing, landing]);
  });

  it('commits a whole batch once', async () => {
    await setup({ clips: [], groups: [group('g1')] });

    await invoke('chickadee:soundboard-add-files-from-paths', ['C:/x/a.wav', 'C:/x/b.wav', 'C:/x/c.wav'], 'g1');

    expect(readManifest().clips).toHaveLength(3);
    expect(env.events.filter((e) => e === 'persist' || e === 'push')).toEqual(['persist', 'push']);
  });

  it('ingests the dialog pick into the group it was opened for, and a cancelled pick changes nothing', async () => {
    await setup({ clips: [], groups: [group('g1'), group('g2')] });

    await invoke('chickadee:soundboard-add-files', 'g2');
    expect(env.events).toEqual([]);

    env.picked = ['C:/x/air-horn.wav'];
    await invoke('chickadee:soundboard-add-files', 'g2');
    expect(readManifest().clips.map((c) => c.groupId)).toEqual(['g2']);
  });
});

describe('trim', () => {
  const SOURCE = h('5');
  const cutOf = (from: string, startMs: number, endMs: number): string => sha(`cut:${from}.mp3:${startMs}-${endMs}`);

  it('cuts in place, keeping every user-set field, and re-trims from the original', async () => {
    const source = { ...clip(SOURCE, 'g1', true, 'Horn'), icon: 'bell' as const, color: '#112233' };
    await setup({ clips: [source], groups: [group('g1')] });

    expect(await invoke('chickadee:soundboard-trim-clip', SOURCE, { startMs: 500, endMs: 2500 })).toEqual({ ok: true });
    const first = cutOf(SOURCE, 500, 2500);
    expect(readManifest().clips).toEqual([
      {
        ...source,
        hash: first,
        durationMs: 2000,
        sizeBytes: `cut:${SOURCE}.mp3:500-2500`.length,
        trim: { startMs: 500, endMs: 2500, original: { hash: SOURCE, durationMs: 4000, sizeBytes: 1000 } },
      },
    ]);
    // The source is now the original, so it stays.
    expect(existsSync(cacheFile(SOURCE))).toBe(true);

    await invoke('chickadee:soundboard-trim-clip', first, { startMs: 1000, endMs: 3000 });
    const second = cutOf(SOURCE, 1000, 3000);
    expect(readManifest().clips.map((c) => c.hash)).toEqual([second]);
    expect(existsSync(cacheFile(first))).toBe(false);
  });

  it('restores the full range with no transcode, deleting the cut', async () => {
    await setup({ clips: [clip(SOURCE, 'g1', true)], groups: [group('g1')] });
    await invoke('chickadee:soundboard-trim-clip', SOURCE, { startMs: 500, endMs: 2500 });
    const cut = cutOf(SOURCE, 500, 2500);
    env.events = [];

    expect(await invoke('chickadee:soundboard-trim-clip', cut, { startMs: 0, endMs: 4000 })).toEqual({ ok: true });

    expect(env.events).not.toContain('transcode');
    expect(readManifest().clips).toEqual([clip(SOURCE, 'g1', true)]);
    expect(existsSync(cacheFile(cut))).toBe(false);
  });
});

describe('loading', () => {
  it.each([
    ['an unreadable manifest', 'not json'],
    ['a pre-group manifest (a bare array)', '[]'],
  ])('starts %s from the first-run library and leaves the file alone', async (_what, text) => {
    const { loadEvents } = await setup(text);

    expect(await list()).toEqual({ clips: [], groups: [{ id: UNGROUPED_GROUP_ID, name: 'Ungrouped' }] });
    expect(loadEvents).toEqual([]);
    expect(readFileSync(manifestPath(), 'utf8')).toBe(text);
  });

  it('gives clips with no group left the first-run group back, and writes the repair', async () => {
    const { loadEvents } = await setup({ clips: [clip(h('a'), 'gone')], groups: [] });

    const repaired = { clips: [clip(h('a'), UNGROUPED_GROUP_ID)], groups: [{ id: UNGROUPED_GROUP_ID, name: 'Ungrouped' }] };
    expect(await list()).toEqual(repaired);
    expect(loadEvents).toContain('persist');
    expect(readManifest()).toEqual(repaired);
  });

  it('keeps zero groups when there are no clips, and does not rewrite a file already in shape', async () => {
    const { loadEvents } = await setup({ clips: [], groups: [] });

    expect(await list()).toEqual({ clips: [], groups: [] });
    expect(loadEvents).toEqual([]);
  });

  it('repairs rows whose cache file vanished, and persists and pushes the repair', async () => {
    env.missing = [h('a')];
    const { loadEvents } = await setup({ clips: [clip(h('a'), 'g1'), clip(h('b'), 'g1')], groups: [group('g1')] });
    env.missing = [];

    expect((await list()).clips.map((c) => c.hash)).toEqual([h('b')]);
    expect(loadEvents).toEqual(['persist', 'push']);
    expect(readManifest().clips.map((c) => c.hash)).toEqual([h('b')]);
  });
});
