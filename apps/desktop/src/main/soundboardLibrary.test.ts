import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SoundboardGroup, SoundboardLibraryClip } from '@chickadee/shared';
import { MAX_ACTIVE_SOUNDBOARD_CLIPS, MAX_SOUNDBOARD_GROUPS_TOTAL, UNGROUPED_GROUP_ID } from '@chickadee/shared';
import { MAX_SYNCED_CACHE_BYTES, SYNCED_CLIP_TTL_MS } from './soundboardLibraryLogic';

/**
 * The library's glue, end to end: real files in a temp userData, with Electron,
 * the IPC registration and the transcode faked. soundboardLibraryLogic.test.ts proves
 * each rule; this proves what the handlers do with them, what reaches disk,
 * what reaches the renderer, which cache files go, and in what order.
 */

const env = vi.hoisted(() => ({
  userData: '',
  /** 'persist', 'push', 'unlink:<hash>' and 'transcode', in the order they happened. */
  events: [] as string[],
  /** Every channel sent to the renderer, with its payload. */
  sent: [] as [string, unknown][],
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  quit: [] as (() => void)[],
  /** Sizes `stat` reports by file name in place of the real ones: the cache budgets are hundreds of MB. */
  sizes: new Map<string, number>(),
  /** The dialog's pick, or null for a cancelled one. */
  picked: null as string[] | null,
  /** The save dialog's chosen path, or null for a cancelled one. */
  saved: null as string | null,
  /** Holds every transcode until released, so a test can edit the library mid-batch. */
  gate: null as Promise<void> | null,
  /** Every folder an export revealed. */
  revealed: [] as string[],
  /** Makes renameSync fail like a file another process holds. */
  locked: false,
  /** Holds every temp-file unlink until released. */
  tempUnlinkGate: null as Promise<void> | null,
}));

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return {
    ...actual,
    renameSync: (from: string, to: string) => {
      if (env.locked) throw Object.assign(new Error('locked'), { code: 'EBUSY' });
      actual.renameSync(from, to);
    },
  };
});

vi.mock('electron', () => ({
  app: {
    getPath: () => env.userData,
    getVersion: () => '1.0.0',
    on: (event: string, listener: () => void) => {
      if (event === 'will-quit') env.quit.push(listener);
    },
  },
  dialog: {
    showOpenDialog: async () => (env.picked ? { canceled: false, filePaths: env.picked } : { canceled: true, filePaths: [] }),
    showSaveDialog: async () => (env.saved ? { canceled: false, filePath: env.saved } : { canceled: true, filePath: undefined }),
  },
  shell: { showItemInFolder: (path: string) => env.revealed.push(path) },
}));

vi.mock('./fileTransfer', () => ({ autoSaveDir: () => env.userData }));

vi.mock('./ipcHandle', () => ({
  handleInvoke: (channel: string, handler: (...args: unknown[]) => unknown) => {
    env.handlers.set(channel, handler);
  },
}));

// Bytes derived from the source name and the cut, so one source always hashes
// the same and every distinct cut hashes differently: the two properties the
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

// A cache file's unlink joins the event log, so its order against persist and
// push shows; temp files are not events.
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  const { basename } = await import('node:path');
  return {
    ...actual,
    unlink: async (path: string) => {
      const hash = /([0-9a-f]{64})\.mp3$/.exec(path)?.[1];
      if (hash) env.events.push(`unlink:${hash}`);
      else if (env.tempUnlinkGate) {
        env.events.push('unlink-temp');
        await env.tempUnlinkGate;
      }
      return actual.unlink(path);
    },
    stat: async (path: string) => {
      const info = await actual.stat(path);
      const size = env.sizes.get(basename(path));
      return size === undefined ? info : Object.assign(Object.create(Object.getPrototypeOf(info) as object), info, { size });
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
/** The manifest as saved, less the version stamp every save adds. */
const readManifest = (): Library => {
  const { writtenBy: _writtenBy, ...library } = JSON.parse(readFileSync(manifestPath(), 'utf8')) as Library & { writtenBy?: string };
  return library;
};

const pushes: Library[] = [];

/**
 * A fresh main process per test: a new temp userData holding `seed` (a library,
 * or raw file text) plus a cache file for every hash the seed references, then
 * `prepare` (to shape the cache further), then configureSoundboard() and its
 * startup sweep. Events start empty.
 */
async function setup(seed?: Library | string, prepare?: () => void) {
  env.userData = mkdtempSync(join(tmpdir(), 'chickadee-sb-'));
  env.events = [];
  env.sent = [];
  env.handlers.clear();
  env.quit = [];
  env.sizes.clear();
  env.picked = null;
  env.saved = null;
  env.gate = null;
  env.tempUnlinkGate = null;
  env.revealed = [];
  pushes.length = 0;
  mkdirSync(join(env.userData, 'soundboard-cache'), { recursive: true });
  if (seed !== undefined) {
    // As this build writes it, stamp included, so a load has nothing to rewrite.
    writeFileSync(manifestPath(), typeof seed === 'string' ? seed : JSON.stringify({ ...seed, writtenBy: '1.0.0' }));
    if (typeof seed !== 'string') {
      for (const c of seed.clips) {
        writeFileSync(cacheFile(c.hash), 'audio');
        if (c.trim) writeFileSync(cacheFile(c.trim.original.hash), 'audio');
      }
    }
  }
  prepare?.();

  vi.resetModules();
  const lib = await import('./soundboardLibrary');
  const { setMainWindow } = await import('./mainWindow');
  setMainWindow({
    isDestroyed: () => false,
    webContents: {
      send: (channel: string, payload: unknown) => {
        env.sent.push([channel, payload]);
        if (channel !== MANIFEST_CHANGED) return;
        env.events.push('push');
        pushes.push(payload as Library);
      },
    },
  } as never);
  await lib.configureSoundboard();
  const loadEvents = env.events;
  env.events = [];
  return { loadEvents, lib };
}

async function invoke<T = unknown>(channel: string, ...args: unknown[]): Promise<T> {
  const handler = env.handlers.get(channel);
  if (!handler) throw new Error(`no handler for ${channel}`);
  return (await handler({}, ...args)) as T;
}

const list = (): Promise<Library> => invoke<Library>('chickadee:soundboard-list-library');

const edit = (change: unknown): Promise<unknown> => invoke('chickadee:soundboard-edit', change);

afterEach(() => {
  env.locked = false;
  rmSync(env.userData, { recursive: true, force: true });
});

describe('library edits', () => {
  const A = h('a');
  const B = h('b');

  // Every edit that changes something: exactly one persist, then one push, and
  // what reached disk is what the renderer was sent.
  it.each([
    [{ type: 'create-group', name: 'Party' }, (lib: Library) => lib.groups.some((g) => g.name === 'Party')],
    [{ type: 'rename-group', id: 'g1', name: 'Renamed' }, (lib: Library) => lib.groups[0]!.name === 'Renamed'],
    [{ type: 'reorder-group', id: 'g2', beforeId: 'g1' }, (lib: Library) => lib.groups[0]!.id === 'g2'],
    [{ type: 'rename-clip', hash: A, name: 'Airhorn' }, (lib: Library) => lib.clips[0]!.name === 'Airhorn'],
    [{ type: 'move-clip', hash: A, groupId: 'g2', beforeHash: null }, (lib: Library) => lib.clips.find((c) => c.hash === A)!.groupId === 'g2'],
    [{ type: 'set-clip-icon', hashes: [A], icon: 'bell' }, (lib: Library) => lib.clips[0]!.icon === 'bell'],
    [{ type: 'set-clip-color', hashes: [A], color: '#ff6700' }, (lib: Library) => lib.clips[0]!.color === '#ff6700'],
    [{ type: 'set-clip-shared', hash: A, shared: true }, (lib: Library) => lib.clips[0]!.shared],
  ] as const)('%o persists once, then pushes the same library once', async (change, changed) => {
    await setup({ clips: [clip(A, 'g1'), clip(B, 'g2')], groups: [group('g1'), group('g2')] });

    await edit(change);

    expect(env.events).toEqual(['persist', 'push']);
    expect(changed(readManifest())).toBe(true);
    expect(pushes[0]).toEqual(readManifest());
  });

  it('refuses a group past the total-group ceiling without writing', async () => {
    const groups = Array.from({ length: MAX_SOUNDBOARD_GROUPS_TOTAL }, (_, i) => group(`g${i}`));
    await setup({ clips: [], groups });

    const result = await edit({ type: 'create-group', name: 'One more' });

    expect(result).toEqual({ ok: false, error: 'too-many-groups' });
    expect(env.events).toEqual([]);
  });

  it('refuses one more active clip at the cap without writing', async () => {
    const full = clips(MAX_ACTIVE_SOUNDBOARD_CLIPS, 'g1', true, 'on');
    await setup({ clips: [...full, clip(A, 'g1')], groups: [group('g1')] });

    const result = await edit({ type: 'set-clip-shared', hash: A, shared: true });

    expect(result).toEqual({ ok: false, error: 'too-many-active-clips' });
    expect(env.events).toEqual([]);
  });

  it.each([
    ['nothing at all', null],
    ['an unknown edit', { type: 'explode' }],
    ['a bad hash', { type: 'rename-clip', hash: 'not-a-hash', name: 'Name' }],
    ['a bad hash', { type: 'remove-clip', hash: 'not-a-hash' }],
    ['a bad hash', { type: 'set-clip-icon', hash: 'not-a-hash', icon: 'bell' }],
    ['a non-string group', { type: 'move-clip', hash: A, groupId: 7, beforeHash: null }],
    ['a non-string target', { type: 'move-clip', hash: A, groupId: 'g2', beforeHash: 7 }],
    ['a non-string id', { type: 'reorder-group', id: 7, beforeId: null }],
    ['a non-string id', { type: 'delete-group', id: 7 }],
    ['a non-boolean flag', { type: 'set-clip-shared', hash: A, shared: 'yes' }],
    ['a non-boolean flag', { type: 'set-group-shared', id: 'g1', shared: 'yes' }],
  ] as const)('refuses %s (%o) and writes nothing', async (_what, change) => {
    await setup({ clips: [clip(A, 'g1')], groups: [group('g1'), group('g2')] });

    expect(await edit(change)).toEqual({ ok: false, error: 'invalid' });
    expect(env.events).toEqual([]);
  });

  // A write is a space-wide fan-out on the renderer's side, so an edit that
  // leaves the library as it was must not produce one.
  it.each([
    ['moving an unknown clip', { type: 'move-clip', hash: h('9'), groupId: 'g2', beforeHash: null }],
    ['moving a clip onto itself', { type: 'move-clip', hash: A, groupId: 'g1', beforeHash: A }],
    ['reordering an unknown group', { type: 'reorder-group', id: 'nope', beforeId: null }],
    ['reordering a group before itself', { type: 'reorder-group', id: 'g1', beforeId: 'g1' }],
    ['deleting an unknown group', { type: 'delete-group', id: 'nope' }],
    ['sharing an unknown clip', { type: 'set-clip-shared', hash: h('9'), shared: true }],
  ] as const)('writes and pushes nothing for an edit that changes nothing: %s', async (_what, change) => {
    await setup({ clips: [clip(A, 'g1')], groups: [group('g1'), group('g2')] });

    await edit(change);

    expect(env.events).toEqual([]);
  });
});

describe('group activation', () => {
  it('swaps a full board from the END of group order, leaving a base group at the top on', async () => {
    const base = clips(5, 'base', true, 'base');
    const bank1 = clips(20, 'bank1', true, 'bank1');
    const bank2 = clips(20, 'bank2', false, 'bank2');
    await setup({ clips: [...base, ...bank1, ...bank2], groups: [group('base'), group('bank1'), group('bank2')] });

    const result = await edit({ type: 'set-group-shared', id: 'bank2', shared: true });

    const lib = readManifest();
    const activeIn = (id: string): number => lib.clips.filter((c) => c.groupId === id && c.shared).length;
    expect([activeIn('base'), activeIn('bank1'), activeIn('bank2')]).toEqual([5, 0, 20]);
    expect(result).toEqual({ ok: true, skipped: 0 });
    expect(env.events).toEqual(['persist', 'push']);
  });

  it('fills a group larger than the cap and reports what did not fit', async () => {
    const big = clips(MAX_ACTIVE_SOUNDBOARD_CLIPS + 2, 'big', false, 'big');
    await setup({ clips: big, groups: [group('big')] });

    const result = await edit({ type: 'set-group-shared', id: 'big', shared: true });

    expect(result).toEqual({ ok: true, skipped: 2 });
    expect(readManifest().clips.filter((c) => c.shared)).toHaveLength(MAX_ACTIVE_SOUNDBOARD_CLIPS);
  });

  it('switches a whole group off', async () => {
    await setup({ clips: clips(3, 'g1', true, 'g1'), groups: [group('g1')] });

    await edit({ type: 'set-group-shared', id: 'g1', shared: false });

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

    await edit({ type: 'delete-group', id: 'g1' });

    expect(readManifest()).toEqual({ clips: [], groups: [] });
    expect(existsSync(cacheFile(CUT))).toBe(false);
    expect(existsSync(cacheFile(ORIGINAL))).toBe(false);
  });

  it('any other group moves its clips to the first survivor and deletes no file', async () => {
    await setup({ clips: [trimmed], groups: [group('g0'), group('g1')] });

    await edit({ type: 'delete-group', id: 'g1' });

    expect(readManifest().clips.map((c) => c.groupId)).toEqual(['g0']);
    expect(env.events.filter((e) => e.startsWith('unlink'))).toEqual([]);
    expect(existsSync(cacheFile(CUT))).toBe(true);
  });

  // The manifest is the source of truth and an unlink is best effort, so the
  // renderer hears about the edit before any file goes.
  it.each([
    ['removing a clip', { type: 'remove-clip', hash: CUT }],
    ['deleting the last group', { type: 'delete-group', id: 'g1' }],
  ] as const)('commits before it deletes files: %s', async (_what, change) => {
    await setup({ clips: [trimmed], groups: [group('g1')] });

    await edit(change);

    expect(env.events).toEqual(['persist', 'push', `unlink:${CUT}`, `unlink:${ORIGINAL}`]);
  });

  it('a clip takes its files but keeps one another entry still references', async () => {
    // The trimmed clip's original is also a clip of its own: the source re-added.
    await setup({ clips: [trimmed, clip(ORIGINAL, 'g1')], groups: [group('g1')] });

    await edit({ type: 'remove-clip', hash: CUT });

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

  it('refuses a network or device path before opening it', async () => {
    await setup({ clips: [], groups: [group('g1')] });

    const result = await invoke<{ errors: string[] }>(
      'chickadee:soundboard-add-files-from-paths',
      ['\\\\host\\share\\horn.wav', '//host/share/horn.wav', '\\\\?\\C:\\x\\horn.wav', 'horn.wav'],
      'g1',
    );

    expect(result.errors).toEqual(Array(4).fill('horn.wav: not a file on this PC'));
    expect(readManifest().clips).toEqual([]);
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
    await edit({ type: 'delete-group', id: 'g2' });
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

describe('race hunt findings', () => {
  it('S4: a pick whose bytes are already cached as a peer clip keeps its file through a Clear synced sounds mid-ingest', async () => {
    const HORN = sha('ingest:air-horn.wav');
    await setup({ clips: [], groups: [group('g1')] }, () => writeFileSync(cacheFile(HORN), 'ingest:air-horn.wav'));
    let release!: () => void;
    env.tempUnlinkGate = new Promise<void>((resolve) => {
      release = resolve;
    });

    const batch = invoke('chickadee:soundboard-add-files-from-paths', ['C:/x/air-horn.wav'], 'g1');
    await vi.waitFor(() => expect(env.events).toContain('unlink-temp'));
    await invoke('chickadee:soundboard-clear-synced');
    release();
    await batch;

    expect(readManifest().clips.map((c) => c.hash)).toEqual([HORN]);
    expect(existsSync(cacheFile(HORN))).toBe(true);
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
  const library = (): Library => ({ clips: [clip(h('a'), 'g1')], groups: [group('g1')] });
  const backup = (): string => `${manifestPath()}.bak`;

  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    ['an unreadable manifest', 'not json'],
    ['a pre-group manifest (a bare array)', '[]'],
  ])('starts %s from the first-run library and sets the file aside', async (_what, text) => {
    const { loadEvents } = await setup(text);

    expect(await list()).toEqual({ clips: [], groups: [{ id: UNGROUPED_GROUP_ID, name: 'Ungrouped' }] });
    expect(loadEvents).toEqual([]);
    expect(existsSync(manifestPath())).toBe(false);
    const aside = readdirSync(env.userData).filter((name) => name.includes('.damaged-'));
    expect(aside.map((name) => readFileSync(join(env.userData, name), 'utf8'))).toEqual([text]);
  });

  it('backs up each good load', async () => {
    await setup(library());
    expect(JSON.parse(readFileSync(backup(), 'utf8'))).toEqual({ ...library(), writtenBy: '1.0.0' });
  });

  it('restores a damaged manifest from the last good load', async () => {
    await setup('not json', () => {
      writeFileSync(backup(), JSON.stringify(library()));
      writeFileSync(cacheFile(h('a')), 'audio');
    });

    expect(await list()).toEqual(library());
    expect(readManifest()).toEqual(library());
  });

  it('saves nothing over a manifest it could not move aside, since it may be whole and only locked', async () => {
    env.locked = true;
    await setup('not json');

    await edit({ type: 'create-group', name: 'Party' });

    expect((await list()).groups.some((g) => g.name === 'Party')).toBe(true);
    expect(env.events).toEqual(['push']);
    expect(readFileSync(manifestPath(), 'utf8')).toBe('not json');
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
    const { loadEvents } = await setup({ clips: [clip(h('a'), 'g1'), clip(h('b'), 'g1')], groups: [group('g1')] }, () =>
      rmSync(cacheFile(h('a'))),
    );

    expect((await list()).clips.map((c) => c.hash)).toEqual([h('b')]);
    expect(loadEvents).toEqual(['persist', 'push']);
    expect(readManifest().clips.map((c) => c.hash)).toEqual([h('b')]);
  });
});

describe('cache', () => {
  const OWN = h('a');
  const RECEIVED = sha('clip-bytes');
  const DAY = 24 * 60 * 60 * 1000;
  const MB = 1024 * 1024;
  const own = (): Library => ({ clips: [clip(OWN, 'g1')], groups: [group('g1')] });

  const cachePath = (name: string): string => join(env.userData, 'soundboard-cache', name);
  const listCache = (): string[] => readdirSync(join(env.userData, 'soundboard-cache')).sort();
  const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
  const sentOn = (channel: string): unknown[] => env.sent.filter(([c]) => c === channel).map(([, p]) => p);

  function age(name: string, days: number): void {
    const at = new Date(Date.now() - days * DAY);
    utimesSync(cachePath(name), at, at);
  }

  /** A file in the cache, last used `days` ago. */
  function place(name: string, data = 'audio', days = 0): void {
    writeFileSync(cachePath(name), data);
    age(name, days);
  }

  async function receive(hash: string, text: string): Promise<void> {
    expect(await invoke('chickadee:soundboard-cache-begin-write', hash)).toBe(true);
    await invoke('chickadee:soundboard-cache-write-chunk', hash, bytes(text.slice(0, 4)));
    await invoke('chickadee:soundboard-cache-write-chunk', hash, bytes(text.slice(4)));
    await invoke('chickadee:soundboard-cache-end-write', hash);
  }

  afterEach(() => {
    vi.useRealTimers();
    for (const listener of env.quit) listener();
  });

  it('answers a batch of probes index-aligned, junk as absent, at most 256 at once', async () => {
    await setup(own());

    expect(await invoke('chickadee:soundboard-cache-has-many', [OWN, h('9'), 'junk', 7])).toEqual([true, false, false, false]);
    expect(await invoke('chickadee:soundboard-cache-has-many', 'junk')).toEqual([]);
    expect(await invoke<boolean[]>('chickadee:soundboard-cache-has-many', Array(300).fill(OWN))).toHaveLength(256);
  });

  it('reads a clip and marks it used, since last use is what eviction goes by', async () => {
    await setup(own(), () => age(`${OWN}.mp3`, 10));
    const before = statSync(cacheFile(OWN)).mtimeMs;

    const read = await invoke<Uint8Array>('chickadee:soundboard-cache-read', OWN);

    expect(new TextDecoder().decode(read)).toBe('audio');
    await vi.waitFor(() => expect(statSync(cacheFile(OWN)).mtimeMs).toBeGreaterThan(before));
    expect(await invoke('chickadee:soundboard-cache-read', h('9'))).toBeNull();
    expect(await invoke('chickadee:soundboard-cache-read', '../soundboard-manifest.json')).toBeNull();
  });

  it('lands a received clip under its hash once verified, and tells the renderer', async () => {
    await setup(own());

    await receive(RECEIVED, 'clip-bytes');

    expect(readFileSync(cacheFile(RECEIVED), 'utf8')).toBe('clip-bytes');
    expect(listCache()).toEqual([`${OWN}.mp3`, `${RECEIVED}.mp3`].sort());
    expect(sentOn('chickadee:soundboard-cache-added')).toEqual([RECEIVED]);
  });

  it('refuses bytes that do not match their hash, leaving nothing behind', async () => {
    await setup(own());
    const claimed = h('7');
    await invoke('chickadee:soundboard-cache-begin-write', claimed);
    await invoke('chickadee:soundboard-cache-write-chunk', claimed, bytes('clip-bytes'));

    await expect(invoke('chickadee:soundboard-cache-end-write', claimed)).rejects.toThrow();

    expect(listCache()).toEqual([`${OWN}.mp3`]);
    expect(sentOn('chickadee:soundboard-cache-added')).toEqual([]);
  });

  it('opens one write per clip, and none for a clip already cached or a junk hash', async () => {
    await setup(own());

    expect(await invoke('chickadee:soundboard-cache-begin-write', OWN)).toBe(false);
    expect(await invoke('chickadee:soundboard-cache-begin-write', 'junk')).toBe(false);
    expect(await invoke('chickadee:soundboard-cache-begin-write', RECEIVED)).toBe(true);
    expect(await invoke('chickadee:soundboard-cache-begin-write', RECEIVED)).toBe(false);
  });

  it('an aborted write leaves no .part and frees its hash', async () => {
    await setup(own());
    await invoke('chickadee:soundboard-cache-begin-write', RECEIVED);
    await invoke('chickadee:soundboard-cache-write-chunk', RECEIVED, bytes('clip'));

    await invoke('chickadee:soundboard-cache-abort-write', RECEIVED);

    expect(listCache()).toEqual([`${OWN}.mp3`]);
    await receive(RECEIVED, 'clip-bytes');
    expect(existsSync(cacheFile(RECEIVED))).toBe(true);
  });

  it('a reload ends a write the last renderer left open, so the clip can arrive again', async () => {
    const { lib } = await setup(own());
    await invoke('chickadee:soundboard-cache-begin-write', RECEIVED);
    await invoke('chickadee:soundboard-cache-write-chunk', RECEIVED, bytes('clip'));

    await lib.abortClipWrites();

    expect(listCache()).toEqual([`${OWN}.mp3`]);
    await receive(RECEIVED, 'clip-bytes');
    expect(existsSync(cacheFile(RECEIVED))).toBe(true);
  });

  it('refuses a chunk for no open write, and a chunk that is not bytes', async () => {
    await setup(own());

    await expect(invoke('chickadee:soundboard-cache-write-chunk', RECEIVED, bytes('clip'))).rejects.toThrow();
    await expect(invoke('chickadee:soundboard-cache-end-write', RECEIVED)).rejects.toThrow();
    await invoke('chickadee:soundboard-cache-begin-write', RECEIVED);
    await expect(invoke('chickadee:soundboard-cache-write-chunk', RECEIVED, 'clip')).rejects.toThrow();
  });

  it('a disk error fails the chunk that meets it and every one after', async () => {
    await setup(own());
    await invoke('chickadee:soundboard-cache-begin-write', RECEIVED);
    rmSync(join(env.userData, 'soundboard-cache'), { recursive: true });

    await expect(invoke('chickadee:soundboard-cache-write-chunk', RECEIVED, bytes('clip'))).rejects.toThrow();
    await expect(invoke('chickadee:soundboard-cache-write-chunk', RECEIVED, bytes('clip'))).rejects.toThrow();
  });

  it('counts own and synced clips apart, ignoring debris and foreign files', async () => {
    await setup(own(), () => place(`${h('5')}.mp3`, 'x'.repeat(10)));
    place(`${RECEIVED}.mp3.part`, 'arriving');
    place('notes.txt', 'mine');

    expect(await invoke('chickadee:soundboard-storage-stats')).toEqual({ ownBytes: 5, syncedBytes: 10, syncedCount: 1 });
  });

  it('Clear synced sounds takes peer clips only, and tells the renderer', async () => {
    await setup(own(), () => place(`${h('5')}.mp3`, 'x'.repeat(10)));
    place(`${RECEIVED}.mp3.part`, 'arriving');
    place('notes.txt', 'mine');

    expect(await invoke('chickadee:soundboard-clear-synced')).toEqual({ ownBytes: 5, syncedBytes: 0, syncedCount: 0 });

    expect(listCache()).toEqual([`${OWN}.mp3`, `${RECEIVED}.mp3.part`, 'notes.txt'].sort());
    expect(sentOn('chickadee:soundboard-cache-cleared')).toHaveLength(1);
  });

  it('sweeps stale peer clips and crash debris at startup, and keeps own clips however old', async () => {
    const STALE = h('5');
    const FRESH = h('6');
    const ttlDays = SYNCED_CLIP_TTL_MS / DAY;

    await setup(own(), () => {
      age(`${OWN}.mp3`, 400);
      place(`${STALE}.mp3`, 'audio', ttlDays + 1);
      place(`${FRESH}.mp3`, 'audio', ttlDays - 1);
      place('.tmp-1234.mp3', 'tmp');
      place(`${h('7')}.mp3.part`, 'torn');
      place('notes.txt', 'mine', 400);
    });

    expect(listCache()).toEqual([`${OWN}.mp3`, `${FRESH}.mp3`, 'notes.txt'].sort());
  });

  // With no manifest to say which clips are ours, any of them might be.
  it('evicts no clip at startup while the manifest is damaged, though crash debris still goes', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    await setup('not json', () => {
      place(`${OWN}.mp3`, 'audio', SYNCED_CLIP_TTL_MS / DAY + 1);
      place('.tmp-1234.mp3', 'tmp');
    });
    quiet.mockRestore();

    expect(listCache()).toEqual([`${OWN}.mp3`]);
  });

  // The byte cap and Clear synced sounds evict only from this partition.
  it('counts every cached clip as its own while the manifest is damaged, so Clear synced sounds keeps them', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    await setup('not json', () => place(`${OWN}.mp3`, 'audio'));
    quiet.mockRestore();

    expect(await invoke('chickadee:soundboard-storage-stats')).toEqual({ ownBytes: 5, syncedBytes: 0, syncedCount: 0 });
    await invoke('chickadee:soundboard-clear-synced');
    expect(listCache()).toEqual([`${OWN}.mp3`]);
  });

  it('an accepted clip brings peer clips back under their cap, coldest first, never own ones', async () => {
    const COLD = h('5');
    const WARM = h('6');
    await setup(own(), () => {
      place(`${COLD}.mp3`, 'audio', 2);
      place(`${WARM}.mp3`, 'audio', 1);
      env.sizes.set(`${OWN}.mp3`, MAX_SYNCED_CACHE_BYTES);
      env.sizes.set(`${COLD}.mp3`, MAX_SYNCED_CACHE_BYTES / 2);
      env.sizes.set(`${WARM}.mp3`, MAX_SYNCED_CACHE_BYTES / 2 - 2 * MB);
      env.sizes.set(`${RECEIVED}.mp3`, 4 * MB);
    });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

    await receive(RECEIVED, 'clip-bytes');
    expect(existsSync(cacheFile(COLD))).toBe(true);
    await vi.advanceTimersByTimeAsync(2_000);

    await vi.waitFor(() => expect(existsSync(cacheFile(COLD))).toBe(false));
    expect(listCache()).toEqual([`${OWN}.mp3`, `${WARM}.mp3`, `${RECEIVED}.mp3`].sort());
  });

  it('quitting drops an open write and its .part', async () => {
    await setup(own());
    await invoke('chickadee:soundboard-cache-begin-write', RECEIVED);
    await invoke('chickadee:soundboard-cache-write-chunk', RECEIVED, bytes('clip'));

    for (const listener of env.quit) listener();

    await vi.waitFor(() => expect(listCache()).toEqual([`${OWN}.mp3`]));
  });
});

describe('export', () => {
  const A = h('a');
  const B = h('b');
  const exportClips = (request: unknown) => invoke('chickadee:soundboard-export', request);

  it('copies into a fresh numbered root beside an earlier export, and reveals it', async () => {
    await setup({ clips: [clip(A, 'g1', false, 'Horn')], groups: [group('g1')] });
    const out = join(env.userData, 'out');
    mkdirSync(join(out, 'My sounds'), { recursive: true });
    env.picked = [out];

    expect(await exportClips({ kind: 'own' })).toEqual({ exported: 1, skipped: 0 });
    expect(readFileSync(join(out, 'My sounds (2)', 'g1', 'Horn.mp3'), 'utf8')).toBe('audio');
    expect(readdirSync(join(out, 'My sounds'))).toEqual([]);
    expect(env.revealed).toEqual([join(out, 'My sounds (2)')]);
  });

  it('counts a synced clip that is not on disk as skipped, and leaves no folder when nothing copied', async () => {
    await setup({ clips: [clip(A, 'g1')], groups: [group('g1')] });
    const out = join(env.userData, 'out');
    mkdirSync(out);
    env.picked = [out];
    const synced = { kind: 'synced', owners: [{ name: 'Alex', clips: [{ hash: B, name: 'Bruh', group: 'Memes' }] }] };

    expect(await exportClips(synced)).toEqual({ exported: 0, skipped: 1 });
    expect(readdirSync(out)).toEqual([]);
    expect(env.revealed).toEqual([]);
  });

  it('saves one clip to the chosen path and reveals it', async () => {
    await setup({ clips: [clip(A, 'g1', false, 'Horn')], groups: [group('g1')] });
    const dest = join(env.userData, 'Horn.mp3');
    env.saved = dest;

    expect(await exportClips({ kind: 'clip', hash: A })).toEqual({ exported: 1, skipped: 0 });
    expect(readFileSync(dest, 'utf8')).toBe('audio');
    expect(env.revealed).toEqual([dest]);
  });

  it('returns null for a cancelled save or an unknown clip, writing nothing', async () => {
    await setup({ clips: [clip(A, 'g1')], groups: [group('g1')] });
    expect(await exportClips({ kind: 'clip', hash: A })).toBeNull();
    env.saved = join(env.userData, 'out.mp3');
    expect(await exportClips({ kind: 'clip', hash: B })).toBeNull();
    expect(existsSync(env.saved)).toBe(false);
    expect(env.revealed).toEqual([]);
  });

  it('returns null on cancel or with nothing to export, writing nothing', async () => {
    await setup({ clips: [clip(A, 'g1')], groups: [group('g1'), group('g2')] });
    expect(await exportClips({ kind: 'own' })).toBeNull();
    env.picked = [env.userData];
    expect(await exportClips({ kind: 'group', groupId: 'g2' })).toBeNull();
    expect(existsSync(join(env.userData, 'My sounds'))).toBe(false);
  });
});
