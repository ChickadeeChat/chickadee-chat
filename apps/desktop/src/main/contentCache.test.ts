import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createContentCache } from './contentCache';

/**
 * The content cache at its own interface: real files in a temp userData with
 * only Electron's path faked, and a small policy passed in, so every retention
 * rule is driven by the parameters a caller supplies rather than by a caller's
 * constants.
 */

const env = vi.hoisted(() => ({
  userData: '',
  /** Holds every hash until released, so a test can act while a write is being verified. */
  hashGate: null as Promise<void> | null,
  hashing: 0,
  /** Hashes finished and async file writes finished: an add's last steps before it lands. */
  hashed: 0,
  written: 0,
  /** Holds the unlink of a cache file (not a temp) until released. */
  unlinkGate: null as Promise<void> | null,
  /** Makes a held unlink fail without deleting. */
  unlinkFails: false,
  unlinkHeld: 0,
}));

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...actual,
    unlink: async (file: string) => {
      if (env.unlinkGate && /[0-9a-f]{64}\.\w+$/.test(file)) {
        env.unlinkHeld++;
        await env.unlinkGate;
        if (env.unlinkFails) throw new Error('locked');
      }
      return actual.unlink(file);
    },
    writeFile: async (...args: Parameters<typeof actual.writeFile>) => {
      await actual.writeFile(...args);
      env.written++;
    },
  };
});

vi.mock('./soundboardHash', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./soundboardHash')>();
  return {
    sha256Hex: async (data: Uint8Array) => {
      env.hashing++;
      if (env.hashGate) await env.hashGate;
      const hash = await actual.sha256Hex(data);
      env.hashed++;
      return hash;
    },
  };
});

vi.mock('electron', () => ({ app: { getPath: () => env.userData } }));

const DAY = 24 * 60 * 60 * 1000;
const POLICY = { ttlMs: 10 * DAY, maxBytes: 100 };
const EXTS = ['.webp', '.gif'];

/** A valid content hash from one hex character. */
const h = (c: string): string => c.repeat(64);
const sha = (text: string): string => createHash('sha256').update(text).digest('hex');
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

const cacheDir = (): string => join(env.userData, 'test-cache');
const cachePath = (name: string): string => join(cacheDir(), name);
const listCache = (): string[] => readdirSync(cacheDir()).sort();

function age(name: string, days: number): void {
  const at = new Date(Date.now() - days * DAY);
  utimesSync(cachePath(name), at, at);
}

/** A file in the cache, last used `days` ago. */
function place(name: string, data = 'image', days = 0): void {
  writeFileSync(cachePath(name), data);
  age(name, days);
}

type Cache = ReturnType<typeof createContentCache>;
let caches: Cache[] = [];

function make(keep?: () => ReadonlySet<string> | 'all'): Cache {
  const cache = createContentCache('test-cache', EXTS, POLICY, keep);
  caches.push(cache);
  return cache;
}

async function receive(cache: Cache, hash: string, text: string, ext = '.webp'): Promise<void> {
  expect(cache.beginWrite(hash, ext)).toBe(true);
  await cache.writeChunk(hash, bytes(text.slice(0, 4)));
  await cache.writeChunk(hash, bytes(text.slice(4)));
  await cache.endWrite(hash);
}

const CACHED = h('a');
const RECEIVED = sha('image-bytes');

beforeEach(() => {
  env.userData = mkdtempSync(join(tmpdir(), 'chickadee-cc-'));
  env.hashGate = null;
  env.hashing = 0;
  env.hashed = 0;
  env.written = 0;
  env.unlinkGate = null;
  env.unlinkFails = false;
  env.unlinkHeld = 0;
  mkdirSync(cacheDir(), { recursive: true });
});

afterEach(() => {
  vi.useRealTimers();
  for (const cache of caches) cache.destroy();
  caches = [];
  rmSync(env.userData, { recursive: true, force: true });
});

describe('probing and reading', () => {
  it('answers a batch of probes index-aligned, junk as absent, at most 256 at once', async () => {
    const cache = make();
    place(`${CACHED}.webp`);

    expect(await cache.hasMany([CACHED, h('9'), 'junk', 7])).toEqual([true, false, false, false]);
    expect(await cache.hasMany('junk')).toEqual([]);
    expect(await cache.hasMany(Array(300).fill(CACHED))).toHaveLength(256);
  });

  it('probes by the extension a caller names, and never one the cache does not hold', async () => {
    const cache = make();
    place(`${CACHED}.webp`);
    const ref = (item: unknown): [unknown, unknown] => [(item as { hash: unknown }).hash, (item as { ext: unknown }).ext];

    const items = [
      { hash: CACHED, ext: '.webp' },
      { hash: CACHED, ext: '.gif' },
      { hash: CACHED, ext: '.png' },
      { hash: CACHED, ext: null },
    ];
    expect(await cache.hasMany(items, ref)).toEqual([true, false, false, false]);
  });

  it('reads a file and marks it used, since last use is what eviction goes by', async () => {
    const cache = make();
    place(`${CACHED}.webp`, 'image', 10);
    const before = statSync(cachePath(`${CACHED}.webp`)).mtimeMs;

    const read = await cache.read(CACHED, '.webp');

    expect(new TextDecoder().decode(read!)).toBe('image');
    await vi.waitFor(() => expect(statSync(cachePath(`${CACHED}.webp`)).mtimeMs).toBeGreaterThan(before));
    expect(await cache.read(CACHED, '.gif')).toBeNull();
    expect(await cache.read(CACHED, '.png')).toBeNull();
    expect(await cache.read(h('9'), '.webp')).toBeNull();
    expect(await cache.read('junk', '.webp')).toBeNull();
    expect(await cache.read('../chat-history', '.webp')).toBeNull();
  });
});

describe('storing our own bytes', () => {
  it('stores them under their hash, once however often they arrive', async () => {
    const cache = make();

    const first = await cache.put(bytes('pixels'), '.webp');
    const again = await cache.put(bytes('pixels'), '.webp');

    expect(first).toBe(sha('pixels'));
    expect(again).toBe(first);
    expect(listCache()).toEqual([`${sha('pixels')}.webp`]);
    expect(readFileSync(cachePath(`${sha('pixels')}.webp`), 'utf8')).toBe('pixels');
  });
});

describe('adding a file a callback writes', () => {
  const writeText = (text: string) => async (temp: string) => {
    writeFileSync(temp, text);
    return 'made';
  };

  it('lands it under its hash with the callback value, leaving no temp', async () => {
    const cache = make();

    const result = await cache.putFile('.webp', writeText('pixels'));

    expect(result).toEqual({ hash: sha('pixels'), created: true, sizeBytes: 6, value: 'made' });
    expect(listCache()).toEqual([`${sha('pixels')}.webp`]);
    expect(readFileSync(cachePath(`${sha('pixels')}.webp`), 'utf8')).toBe('pixels');
  });

  it('reports identical bytes as not created and leaves the existing file and no temp', async () => {
    const cache = make();
    await cache.putFile('.webp', writeText('pixels'));

    const again = await cache.putFile('.webp', writeText('pixels'));

    expect(again.created).toBe(false);
    expect(again.hash).toBe(sha('pixels'));
    await vi.waitFor(() => expect(listCache()).toEqual([`${sha('pixels')}.webp`]));
  });

  it('rejects with the callback error and leaves no temp', async () => {
    const cache = make();

    await expect(
      cache.putFile('.webp', async (temp) => {
        writeFileSync(temp, 'half');
        throw new Error('transcode failed');
      }),
    ).rejects.toThrow('transcode failed');

    expect(listCache()).toEqual([]);
  });
});

describe('discarding files', () => {
  it('deletes the named hashes, ignores a missing one and leaves the rest', async () => {
    const cache = make();
    place(`${h('5')}.webp`);
    place(`${h('6')}.webp`);
    place(`${h('7')}.webp`);

    await cache.discard([h('5'), h('6'), h('9')]);

    expect(listCache()).toEqual([`${h('7')}.webp`]);
  });
});

describe('receiving a file', () => {
  it('lands it under its hash once verified, and resolves with the hash', async () => {
    const cache = make();
    expect(cache.beginWrite(RECEIVED, '.gif')).toBe(true);
    await cache.writeChunk(RECEIVED, bytes('image-bytes'));

    expect(await cache.endWrite(RECEIVED)).toBe(RECEIVED);

    expect(listCache()).toEqual([`${RECEIVED}.gif`]);
    expect(readFileSync(cachePath(`${RECEIVED}.gif`), 'utf8')).toBe('image-bytes');
  });

  it('refuses bytes that do not match their hash, leaving nothing behind', async () => {
    const cache = make();
    cache.beginWrite(h('7'), '.webp');
    await cache.writeChunk(h('7'), bytes('image-bytes'));

    await expect(cache.endWrite(h('7'))).rejects.toThrow();

    expect(listCache()).toEqual([]);
  });

  it('opens one write per hash, and none for one already cached, a junk hash or an unknown extension', () => {
    const cache = make();
    place(`${CACHED}.webp`);

    expect(cache.beginWrite(CACHED, '.webp')).toBe(false);
    expect(cache.beginWrite('junk', '.webp')).toBe(false);
    expect(cache.beginWrite(RECEIVED, '.png')).toBe(false);
    expect(cache.beginWrite(RECEIVED, '.webp')).toBe(true);
    expect(cache.beginWrite(RECEIVED, '.webp')).toBe(false);
  });

  // A second write opening then would truncate the .part being verified, and
  // could land a torn file under a verified name.
  it('holds a hash until its write has landed', async () => {
    const cache = make();
    let release!: () => void;
    env.hashGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    cache.beginWrite(RECEIVED, '.webp');
    await cache.writeChunk(RECEIVED, bytes('image-bytes'));
    const landing = cache.endWrite(RECEIVED);
    await vi.waitFor(() => expect(env.hashing).toBe(1));

    expect(cache.beginWrite(RECEIVED, '.webp')).toBe(false);

    release();
    await landing;
    expect(readFileSync(cachePath(`${RECEIVED}.webp`), 'utf8')).toBe('image-bytes');
  });

  it('an aborted write leaves no .part and frees its hash', async () => {
    const cache = make();
    cache.beginWrite(RECEIVED, '.webp');
    await cache.writeChunk(RECEIVED, bytes('imag'));

    await cache.abortWrite(RECEIVED);

    expect(listCache()).toEqual([]);
    await receive(cache, RECEIVED, 'image-bytes');
    expect(listCache()).toEqual([`${RECEIVED}.webp`]);
  });

  it('a reload ends a write the last renderer left open, so the file can arrive again', async () => {
    const cache = make();
    cache.beginWrite(RECEIVED, '.webp');
    await cache.writeChunk(RECEIVED, bytes('imag'));
    expect(cache.beginWrite(RECEIVED, '.webp')).toBe(false);

    await cache.abortWrites();

    expect(listCache()).toEqual([]);
    await receive(cache, RECEIVED, 'image-bytes');
    expect(listCache()).toEqual([`${RECEIVED}.webp`]);
  });

  it('refuses a chunk for no open write, and a chunk that is not bytes', async () => {
    const cache = make();

    await expect(cache.writeChunk(RECEIVED, bytes('imag'))).rejects.toThrow();
    await expect(cache.endWrite(RECEIVED)).rejects.toThrow();
    cache.beginWrite(RECEIVED, '.webp');
    await expect(cache.writeChunk(RECEIVED, 'imag')).rejects.toThrow();
  });

  it('a disk error fails the chunk that meets it and every one after', async () => {
    const cache = make();
    cache.beginWrite(RECEIVED, '.webp');
    rmSync(cacheDir(), { recursive: true });

    await expect(cache.writeChunk(RECEIVED, bytes('imag'))).rejects.toThrow();
    await expect(cache.writeChunk(RECEIVED, bytes('imag'))).rejects.toThrow();
  });

  it('quitting drops an open write and its .part', async () => {
    const cache = make();
    cache.beginWrite(RECEIVED, '.webp');
    await cache.writeChunk(RECEIVED, bytes('imag'));

    cache.destroy();

    await vi.waitFor(() => expect(listCache()).toEqual([]));
  });
});

describe('retention', () => {
  it('counts cache files only, not debris or foreign files', async () => {
    const cache = make();
    place(`${h('5')}.webp`, 'x'.repeat(10));
    place(`${h('6')}.gif`, 'x'.repeat(5));
    place(`${RECEIVED}.webp.part`, 'arriving');
    place('notes.txt', 'mine');

    expect(await cache.stats()).toEqual({ keptBytes: 0, evictableBytes: 15, evictableCount: 2 });
  });

  it('sweeps stale files and crash debris at startup, and leaves foreign files', async () => {
    const cache = make();
    const ttlDays = POLICY.ttlMs / DAY;
    place(`${h('5')}.webp`, 'image', ttlDays + 1);
    place(`${h('6')}.gif`, 'image', ttlDays - 1);
    place('.tmp-1234', 'tmp');
    place(`${h('7')}.webp.part`, 'torn');
    place('notes.txt', 'mine', 400);

    expect(await cache.init()).toEqual([]);

    expect(listCache()).toEqual([`${h('6')}.gif`, 'notes.txt']);
  });

  it('startup brings the cache under its cap, coldest first', async () => {
    const cache = make();
    place(`${h('5')}.webp`, 'c'.repeat(60), 2);
    place(`${h('6')}.webp`, 'w'.repeat(60), 1);

    await cache.init();

    expect(listCache()).toEqual([`${h('6')}.webp`]);
  });

  it('an accepted file brings the cache back under its cap, coldest first', async () => {
    const cache = make();
    const COLD = `${h('5')}.webp`;
    const WARM = `${h('6')}.webp`;
    place(COLD, 'c'.repeat(60), 2);
    place(WARM, 'w'.repeat(30), 1);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

    await receive(cache, RECEIVED, 'image-bytes');
    expect(existsSync(cachePath(COLD))).toBe(true);
    await vi.advanceTimersByTimeAsync(2_000);

    await vi.waitFor(() => expect(existsSync(cachePath(COLD))).toBe(false));
    expect(listCache()).toEqual([`${RECEIVED}.webp`, WARM].sort());
  });

  it('our own stored file counts toward the cap too', async () => {
    const cache = make();
    const COLD = `${h('5')}.webp`;
    place(COLD, 'c'.repeat(100), 2);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

    await cache.put(bytes('ours'), '.webp');
    await vi.advanceTimersByTimeAsync(2_000);

    await vi.waitFor(() => expect(listCache()).toEqual([`${sha('ours')}.webp`]));
  });

  it('files that keep arriving do not put the cap off until they stop', async () => {
    const cache = make();
    const COLD = `${h('5')}.webp`;
    place(COLD, 'c'.repeat(200), 2);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

    for (let i = 0; i < 20; i++) {
      await cache.put(bytes(`ours-${i}`), '.webp');
      await vi.advanceTimersByTimeAsync(1_500);
    }
    const until = Date.now() + 200;
    while (existsSync(cachePath(COLD)) && Date.now() < until) await new Promise((resolve) => setImmediate(resolve));

    expect(existsSync(cachePath(COLD))).toBe(false);
  });

  it('Clear takes every evictable file, and leaves debris and foreign files', async () => {
    const cache = make();
    place(`${h('5')}.webp`);
    await cache.put(bytes('ours'), '.gif');
    place(`${RECEIVED}.webp.part`, 'arriving');
    place('.tmp-1234', 'tmp');
    place('notes.txt', 'mine');

    await cache.clear();

    expect(listCache()).toEqual(['.tmp-1234', `${RECEIVED}.webp.part`, 'notes.txt']);
    expect(await cache.stats()).toEqual({ keptBytes: 0, evictableBytes: 0, evictableCount: 0 });
  });
});

describe('kept hashes', () => {
  const KEPT = h('b');
  const kept = (...hashes: string[]) => () => new Set(hashes);

  it('survive the startup sweep however old or large, and count as kept in stats', async () => {
    const cache = make(kept(KEPT));
    place(`${KEPT}.webp`, 'k'.repeat(200), POLICY.ttlMs / DAY + 1);
    place(`${h('5')}.webp`, 'e'.repeat(10), POLICY.ttlMs / DAY + 1);
    place(`${h('6')}.webp`, 'f'.repeat(10));

    expect(await cache.init()).toEqual([]);

    expect(listCache()).toEqual([`${KEPT}.webp`, `${h('6')}.webp`].sort());
    expect(await cache.stats()).toEqual({ keptBytes: 200, evictableBytes: 10, evictableCount: 1 });
  });

  it('are left out of the byte cap', async () => {
    const cache = make(kept(KEPT));
    place(`${KEPT}.webp`, 'k'.repeat(200), 1);
    place(`${h('5')}.webp`, 'e'.repeat(60), 2);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

    const added = await cache.put(bytes('z'.repeat(60)), '.webp');
    await vi.advanceTimersByTimeAsync(2_000);

    await vi.waitFor(() => expect(existsSync(cachePath(`${h('5')}.webp`))).toBe(false));
    expect(listCache()).toEqual([`${KEPT}.webp`, `${added}.webp`].sort());
  });

  it('survive Clear', async () => {
    const cache = make(kept(KEPT));
    place(`${KEPT}.webp`, 'k'.repeat(7));
    place(`${h('5')}.webp`);

    await cache.clear();

    expect(listCache()).toEqual([`${KEPT}.webp`]);
    expect(await cache.stats()).toEqual({ keptBytes: 7, evictableBytes: 0, evictableCount: 0 });
  });

  it("'all' keeps every cache file while debris still goes", async () => {
    const cache = make(() => 'all');
    place(`${h('5')}.webp`, 'x'.repeat(200), POLICY.ttlMs / DAY + 1);
    place(`${h('6')}.gif`, 'x'.repeat(5));
    place('.tmp-1234', 'tmp');
    place(`${h('7')}.webp.part`, 'torn');
    place('notes.txt', 'mine');

    expect(await cache.init()).toEqual([]);

    expect(listCache()).toEqual([`${h('5')}.webp`, `${h('6')}.gif`, 'notes.txt']);
    expect(await cache.stats()).toEqual({ keptBytes: 205, evictableBytes: 0, evictableCount: 0 });
    await cache.clear();
    expect(listCache()).toEqual([`${h('5')}.webp`, `${h('6')}.gif`, 'notes.txt']);
  });

  it('init resolves with the kept hashes whose file is gone', async () => {
    const cache = make(kept(KEPT, h('c')));
    place(`${KEPT}.webp`);

    expect(await cache.init()).toEqual([h('c')]);
  });

  // A hash added while the scan is in flight has no file in it yet, and would
  // read as missing if keep were read after the scan.
  it('init reads the kept set before it scans', async () => {
    const set = new Set([h('c')]);
    const cache = make(() => new Set(set));

    const swept = cache.init();
    set.add(h('d'));

    expect(await swept).toEqual([h('c')]);
  });
});

describe('deleting while a caller lists', () => {
  const STALE = POLICY.ttlMs / DAY + 1;

  it('discard leaves a hash the kept set names by then, and deletes one it no longer names', async () => {
    const set = new Set<string>();
    const cache = make(() => set);
    place(`${h('5')}.webp`);
    place(`${h('6')}.webp`);
    set.add(h('5'));

    await cache.discard([h('5'), h('6')]);

    expect(listCache()).toEqual([`${h('5')}.webp`]);
  });

  it('init spares a file listed after it started, while its report is from before the scan', async () => {
    const set = new Set<string>();
    const cache = make(() => new Set(set));
    place(`${h('5')}.webp`, 'image', STALE);

    const swept = cache.init();
    set.add(h('5'));

    expect(await swept).toEqual([]);
    expect(listCache()).toEqual([`${h('5')}.webp`]);
  });

  async function holdClear(cache: Cache, text: string) {
    const file = `${sha(text)}.webp`;
    place(file, text);
    let release!: () => void;
    env.unlinkGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const clearing = cache.clear();
    await vi.waitFor(() => expect(env.unlinkHeld).toBe(1));
    return { file, release, clearing };
  }

  /** Waits for the add's last step before it lands; the add must still be pending then, held by the deletion. */
  async function expectWaiting(adding: Promise<unknown>, ready: () => boolean): Promise<void> {
    let settled = false;
    const done = () => {
      settled = true;
    };
    void adding.then(done, done);
    await vi.waitFor(() => expect(ready()).toBe(true));
    expect(settled).toBe(false);
  }

  it('putFile waits out a deletion of its file, then lands its own copy', async () => {
    const cache = make();
    const { file, release, clearing } = await holdClear(cache, 'pixels');

    const adding = cache.putFile('.webp', async (temp) => writeFileSync(temp, 'pixels'));
    await expectWaiting(adding, () => env.hashed === 1);
    release();

    expect((await adding).created).toBe(true);
    await clearing;
    expect(listCache()).toEqual([file]);
    expect(readFileSync(cachePath(file), 'utf8')).toBe('pixels');
  });

  it('put waits out a deletion of its file, then lands its own copy', async () => {
    const cache = make();
    const { file, release, clearing } = await holdClear(cache, 'pixels');

    const adding = cache.put(bytes('pixels'), '.webp');
    await expectWaiting(adding, () => env.written === 1);
    release();

    expect(await adding).toBe(sha('pixels'));
    await clearing;
    expect(listCache()).toEqual([file]);
    expect(readFileSync(cachePath(file), 'utf8')).toBe('pixels');
  });

  it('a deletion that fails leaves the file, so the add reports it as not created and leaves no temp', async () => {
    const cache = make();
    env.unlinkFails = true;
    const { file, release, clearing } = await holdClear(cache, 'pixels');

    const adding = cache.putFile('.webp', async (temp) => writeFileSync(temp, 'pixels'));
    await expectWaiting(adding, () => env.hashed === 1);
    release();

    expect((await adding).created).toBe(false);
    await clearing;
    await vi.waitFor(() => expect(listCache()).toEqual([file]));
  });
});
