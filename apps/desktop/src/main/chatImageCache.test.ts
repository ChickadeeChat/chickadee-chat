import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_CHAT_IMAGE_BYTES } from '@chickadee/shared';
import { CHAT_IMAGE_TTL_MS, MAX_CHAT_IMAGE_CACHE_BYTES } from './chatImageCache';

/**
 * The chat image cache's disk IO, end to end: real files in a temp userData,
 * with Electron and the IPC registration faked, driven through the handlers the
 * renderer calls.
 */

const env = vi.hoisted(() => ({
  userData: '',
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  /** Every channel sent to the renderer, with its payload. */
  sent: [] as [string, unknown][],
  quit: [] as (() => void)[],
  /** Sizes `stat` reports by file name in place of the real ones: the budget is 512 MB. */
  sizes: new Map<string, number>(),
  protocol: null as ((request: Request) => Promise<Response>) | null,
  /** The Save dialog's pick, or null for a cancelled one. */
  savePath: null as string | null,
  clipboard: [] as unknown[],
  /** Holds every hash until released, so a test can act while a write is being verified. */
  hashGate: null as Promise<void> | null,
  hashing: 0,
}));

vi.mock('./soundboardHash', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./soundboardHash')>();
  return {
    sha256Hex: async (data: Uint8Array) => {
      env.hashing++;
      if (env.hashGate) await env.hashGate;
      return actual.sha256Hex(data);
    },
  };
});

vi.mock('electron', () => ({
  app: {
    getPath: () => env.userData,
    on: (event: string, listener: () => void) => {
      if (event === 'will-quit') env.quit.push(listener);
    },
  },
  protocol: {
    handle: (_scheme: string, handler: (request: Request) => Promise<Response>) => {
      env.protocol = handler;
    },
  },
  net: {
    fetch: async (url: string) => {
      const { readFile } = await import('node:fs/promises');
      const { fileURLToPath } = await import('node:url');
      return new Response(await readFile(fileURLToPath(url)), { headers: { 'Content-Type': 'image/webp' } });
    },
  },
  dialog: {
    showSaveDialog: async () => (env.savePath ? { canceled: false, filePath: env.savePath } : { canceled: true, filePath: '' }),
  },
  clipboard: {
    write: async (items: unknown[]) => {
      env.clipboard.push(...items);
    },
  },
  ClipboardItem: class {
    items: Record<string, unknown>;
    constructor(items: Record<string, unknown>) {
      this.items = items;
    }
  },
  nativeImage: { createFromDataURL: (url: string) => ({ url, isEmpty: () => false, toPNG: () => Buffer.from([]) }) },
}));

vi.mock('./ipcHandle', () => ({
  handleInvoke: (channel: string, handler: (...args: unknown[]) => unknown) => {
    env.handlers.set(channel, handler);
  },
}));

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  const { basename } = await import('node:path');
  return {
    ...actual,
    stat: async (path: string) => {
      const info = await actual.stat(path);
      const size = env.sizes.get(basename(path));
      return size === undefined ? info : Object.assign(Object.create(Object.getPrototypeOf(info) as object), info, { size });
    },
  };
});

const WEBP = 'image/webp';
const DAY = 24 * 60 * 60 * 1000;
const MB = 1024 * 1024;

/** A valid content hash from one hex character. */
const h = (c: string): string => c.repeat(64);
const sha = (text: string): string => createHash('sha256').update(text).digest('hex');
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

const cacheDir = (): string => join(env.userData, 'chat-image-cache');
const cachePath = (name: string): string => join(cacheDir(), name);
const listCache = (): string[] => readdirSync(cacheDir()).sort();
const sentOn = (channel: string): unknown[] => env.sent.filter(([c]) => c === channel).map(([, p]) => p);

function age(name: string, days: number): void {
  const at = new Date(Date.now() - days * DAY);
  utimesSync(cachePath(name), at, at);
}

/** A file in the cache, last used `days` ago. */
function place(name: string, data = 'image', days = 0): void {
  writeFileSync(cachePath(name), data);
  age(name, days);
}

/** A fresh main process: a temp userData, `prepare` to shape the cache, then configure and its startup sweep. */
async function setup(prepare?: () => void): Promise<typeof import('./chatImageCache')> {
  env.userData = mkdtempSync(join(tmpdir(), 'chickadee-img-'));
  env.handlers.clear();
  env.sent = [];
  env.quit = [];
  env.sizes.clear();
  env.protocol = null;
  env.savePath = null;
  env.clipboard = [];
  env.hashGate = null;
  env.hashing = 0;
  mkdirSync(cacheDir(), { recursive: true });
  prepare?.();

  vi.resetModules();
  const cache = await import('./chatImageCache');
  const { setMainWindow } = await import('./mainWindow');
  setMainWindow({
    isDestroyed: () => false,
    webContents: { send: (channel: string, payload: unknown) => env.sent.push([channel, payload]) },
  } as never);
  await cache.configureChatImageCache();
  return cache;
}

async function invoke<T = unknown>(channel: string, ...args: unknown[]): Promise<T> {
  const handler = env.handlers.get(channel);
  if (!handler) throw new Error(`no handler for ${channel}`);
  return (await handler({}, ...args)) as T;
}

async function receive(hash: string, text: string, mime: string = WEBP): Promise<void> {
  expect(await invoke('chickadee:chat-image-begin-write', hash, mime)).toBe(true);
  await invoke('chickadee:chat-image-write-chunk', hash, bytes(text.slice(0, 4)));
  await invoke('chickadee:chat-image-write-chunk', hash, bytes(text.slice(4)));
  await invoke('chickadee:chat-image-end-write', hash);
}

const CACHED = h('a');
const RECEIVED = sha('image-bytes');

afterEach(() => {
  vi.useRealTimers();
  for (const listener of env.quit) listener();
  rmSync(env.userData, { recursive: true, force: true });
});

describe('a renderer that reloads', () => {
  it('ends a write the last one left open, so the image can arrive again', async () => {
    const cache = await setup();
    await invoke('chickadee:chat-image-begin-write', RECEIVED, WEBP);
    await invoke('chickadee:chat-image-write-chunk', RECEIVED, bytes('imag'));
    expect(await invoke('chickadee:chat-image-begin-write', RECEIVED, WEBP)).toBe(false);

    await cache.abortChatImageWrites();

    expect(listCache()).toEqual([]);
    await receive(RECEIVED, 'image-bytes');
    expect(listCache()).toEqual([`${RECEIVED}.webp`]);
  });
});

describe('storing our own image', () => {
  it('stores it under its hash, once however often it arrives', async () => {
    await setup();

    const first = await invoke('chickadee:chat-image-store', bytes('pixels'), WEBP);
    const again = await invoke('chickadee:chat-image-store', bytes('pixels'), WEBP);

    expect(first).toBe(sha('pixels'));
    expect(again).toBe(first);
    expect(listCache()).toEqual([`${sha('pixels')}.webp`]);
    expect(readFileSync(cachePath(`${sha('pixels')}.webp`), 'utf8')).toBe('pixels');
  });

  it.each([
    ['no bytes', new Uint8Array(0), WEBP],
    ['too many bytes', new Uint8Array(MAX_CHAT_IMAGE_BYTES + 1), WEBP],
    ['something other than bytes', 'pixels', WEBP],
    ['a mime we do not cache', bytes('pixels'), 'image/png'],
  ])('refuses %s and writes nothing', async (_what, data, mime) => {
    await setup();

    expect(await invoke('chickadee:chat-image-store', data, mime)).toBeNull();
    expect(listCache()).toEqual([]);
  });

  // An Object key would name a file no sweep, budget or Clear recognizes.
  it.each(['toString', 'constructor', '__proto__'])('treats the mime %s as unknown everywhere', async (mime) => {
    await setup(() => place(`${CACHED}.webp`));

    expect(await invoke('chickadee:chat-image-store', bytes('pixels'), mime)).toBeNull();
    expect(await invoke('chickadee:chat-image-has-many', [{ hash: CACHED, mime }])).toEqual([false]);
    expect(await invoke('chickadee:chat-image-read', CACHED, mime)).toBeNull();
    expect(await invoke('chickadee:chat-image-begin-write', RECEIVED, mime)).toBe(false);
    expect(listCache()).toEqual([`${CACHED}.webp`]);
  });
});

describe('probing and reading', () => {
  it('answers a batch of probes index-aligned, anything malformed as absent, at most 256 at once', async () => {
    await setup(() => place(`${CACHED}.webp`));

    const items = [
      { hash: CACHED, mime: WEBP },
      { hash: CACHED, mime: 'image/gif' },
      { hash: 'junk', mime: WEBP },
      { hash: CACHED, mime: 'image/png' },
      null,
      7,
    ];
    expect(await invoke('chickadee:chat-image-has-many', items)).toEqual([true, false, false, false, false, false]);
    expect(await invoke('chickadee:chat-image-has-many', 'junk')).toEqual([]);
    expect(await invoke<boolean[]>('chickadee:chat-image-has-many', Array(300).fill(items[0]))).toHaveLength(256);
  });

  it('reads an image and marks it used, since last use is what eviction goes by', async () => {
    await setup(() => place(`${CACHED}.webp`, 'image', 10));
    const before = statSync(cachePath(`${CACHED}.webp`)).mtimeMs;

    const read = await invoke<Uint8Array>('chickadee:chat-image-read', CACHED, WEBP);

    expect(new TextDecoder().decode(read)).toBe('image');
    await vi.waitFor(() => expect(statSync(cachePath(`${CACHED}.webp`)).mtimeMs).toBeGreaterThan(before));
    expect(await invoke('chickadee:chat-image-read', CACHED, 'image/gif')).toBeNull();
    expect(await invoke('chickadee:chat-image-read', 'junk', WEBP)).toBeNull();
  });

  it('serves a cached image to chickadee-img:// and refuses any other name', async () => {
    await setup(() => place(`${CACHED}.webp`));

    const served = await env.protocol!(new Request(`chickadee-img://img/${CACHED}.webp`));
    expect(served.status).toBe(200);
    expect(served.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(await served.text()).toBe('image');

    for (const name of ['../chat-history.json', '%2e%2e%2fchat-history.json', `${CACHED}.png`, `${CACHED}.webp.part`]) {
      expect((await env.protocol!(new Request(`chickadee-img://img/${name}`))).status).toBe(400);
    }
  });
});

describe('receiving an image', () => {
  it('lands it under its hash once verified, and tells the renderer', async () => {
    await setup();

    await receive(RECEIVED, 'image-bytes', 'image/gif');

    expect(listCache()).toEqual([`${RECEIVED}.gif`]);
    expect(readFileSync(cachePath(`${RECEIVED}.gif`), 'utf8')).toBe('image-bytes');
    expect(sentOn('chickadee:chat-image-added')).toEqual([RECEIVED]);
  });

  it('refuses bytes that do not match their hash, leaving nothing behind', async () => {
    await setup();
    await invoke('chickadee:chat-image-begin-write', h('7'), WEBP);
    await invoke('chickadee:chat-image-write-chunk', h('7'), bytes('image-bytes'));

    await expect(invoke('chickadee:chat-image-end-write', h('7'))).rejects.toThrow();

    expect(listCache()).toEqual([]);
    expect(sentOn('chickadee:chat-image-added')).toEqual([]);
  });

  it('opens one write per image, and none for one already cached, a junk hash or an unknown mime', async () => {
    await setup(() => place(`${CACHED}.webp`));

    expect(await invoke('chickadee:chat-image-begin-write', CACHED, WEBP)).toBe(false);
    expect(await invoke('chickadee:chat-image-begin-write', 'junk', WEBP)).toBe(false);
    expect(await invoke('chickadee:chat-image-begin-write', RECEIVED, 'image/png')).toBe(false);
    expect(await invoke('chickadee:chat-image-begin-write', RECEIVED, WEBP)).toBe(true);
    expect(await invoke('chickadee:chat-image-begin-write', RECEIVED, WEBP)).toBe(false);
  });

  // A second write opening then would truncate the .part being verified, and
  // could land a torn file under a verified name.
  it('holds a hash until its write has landed', async () => {
    await setup();
    let release!: () => void;
    env.hashGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await invoke('chickadee:chat-image-begin-write', RECEIVED, WEBP);
    await invoke('chickadee:chat-image-write-chunk', RECEIVED, bytes('image-bytes'));
    const landing = invoke('chickadee:chat-image-end-write', RECEIVED);
    await vi.waitFor(() => expect(env.hashing).toBe(1));

    expect(await invoke('chickadee:chat-image-begin-write', RECEIVED, WEBP)).toBe(false);

    release();
    await landing;
    expect(readFileSync(cachePath(`${RECEIVED}.webp`), 'utf8')).toBe('image-bytes');
  });

  it('an aborted write leaves no .part and frees its hash', async () => {
    await setup();
    await invoke('chickadee:chat-image-begin-write', RECEIVED, WEBP);
    await invoke('chickadee:chat-image-write-chunk', RECEIVED, bytes('imag'));

    await invoke('chickadee:chat-image-abort-write', RECEIVED);

    expect(listCache()).toEqual([]);
    await receive(RECEIVED, 'image-bytes');
    expect(listCache()).toEqual([`${RECEIVED}.webp`]);
  });

  it('refuses a chunk for no open write, and a chunk that is not bytes', async () => {
    await setup();

    await expect(invoke('chickadee:chat-image-write-chunk', RECEIVED, bytes('imag'))).rejects.toThrow();
    await expect(invoke('chickadee:chat-image-end-write', RECEIVED)).rejects.toThrow();
    await invoke('chickadee:chat-image-begin-write', RECEIVED, WEBP);
    await expect(invoke('chickadee:chat-image-write-chunk', RECEIVED, 'imag')).rejects.toThrow();
  });

  it('a disk error fails the chunk that meets it and every one after', async () => {
    await setup();
    await invoke('chickadee:chat-image-begin-write', RECEIVED, WEBP);
    rmSync(cacheDir(), { recursive: true });

    await expect(invoke('chickadee:chat-image-write-chunk', RECEIVED, bytes('imag'))).rejects.toThrow();
    await expect(invoke('chickadee:chat-image-write-chunk', RECEIVED, bytes('imag'))).rejects.toThrow();
  });

  it('quitting drops an open write and its .part', async () => {
    await setup();
    await invoke('chickadee:chat-image-begin-write', RECEIVED, WEBP);
    await invoke('chickadee:chat-image-write-chunk', RECEIVED, bytes('imag'));

    for (const listener of env.quit) listener();

    await vi.waitFor(() => expect(listCache()).toEqual([]));
  });
});

describe('retention', () => {
  it('counts images only, not debris or foreign files', async () => {
    await setup(() => {
      place(`${h('5')}.webp`, 'x'.repeat(10));
      place(`${h('6')}.gif`, 'x'.repeat(5));
    });
    place(`${RECEIVED}.webp.part`, 'arriving');
    place('notes.txt', 'mine');

    expect(await invoke('chickadee:chat-image-storage-stats')).toEqual({ bytes: 15, count: 2 });
  });

  it('Clear takes every image, ours too, leaves anything else, and tells the renderer', async () => {
    await setup(() => place(`${h('5')}.webp`));
    await invoke('chickadee:chat-image-store', bytes('ours'), WEBP);
    place(`${RECEIVED}.webp.part`, 'arriving');
    place('notes.txt', 'mine');

    expect(await invoke('chickadee:chat-image-clear')).toEqual({ bytes: 0, count: 0 });

    expect(listCache()).toEqual([`${RECEIVED}.webp.part`, 'notes.txt']);
    expect(sentOn('chickadee:chat-image-cleared')).toHaveLength(1);
  });

  it('sweeps stale images and crash debris at startup, and leaves foreign files', async () => {
    const ttlDays = CHAT_IMAGE_TTL_MS / DAY;

    await setup(() => {
      place(`${h('5')}.webp`, 'image', ttlDays + 1);
      place(`${h('6')}.gif`, 'image', ttlDays - 1);
      place('.tmp-1234', 'tmp');
      place(`${h('7')}.webp.part`, 'torn');
      place('notes.txt', 'mine', 400);
    });

    expect(listCache()).toEqual([`${h('6')}.gif`, 'notes.txt']);
  });

  it('an accepted image brings the cache back under its cap, coldest first', async () => {
    const COLD = `${h('5')}.webp`;
    const WARM = `${h('6')}.webp`;
    await setup(() => {
      place(COLD, 'image', 2);
      place(WARM, 'image', 1);
      env.sizes.set(COLD, MAX_CHAT_IMAGE_CACHE_BYTES / 2);
      env.sizes.set(WARM, MAX_CHAT_IMAGE_CACHE_BYTES / 2 - 2 * MB);
      env.sizes.set(`${RECEIVED}.webp`, 4 * MB);
    });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

    await receive(RECEIVED, 'image-bytes');
    expect(existsSync(cachePath(COLD))).toBe(true);
    await vi.advanceTimersByTimeAsync(2_000);

    await vi.waitFor(() => expect(existsSync(cachePath(COLD))).toBe(false));
    expect(listCache()).toEqual([`${RECEIVED}.webp`, WARM].sort());
  });

  it('our own stored image counts toward the cap too', async () => {
    const COLD = `${h('5')}.webp`;
    await setup(() => {
      place(COLD, 'image', 2);
      env.sizes.set(COLD, MAX_CHAT_IMAGE_CACHE_BYTES);
      env.sizes.set(`${sha('ours')}.webp`, MB);
    });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

    await invoke('chickadee:chat-image-store', bytes('ours'), WEBP);
    await vi.advanceTimersByTimeAsync(2_000);

    await vi.waitFor(() => expect(listCache()).toEqual([`${sha('ours')}.webp`]));
  });

  it.fails('images that keep arriving do not put the cap off until they stop', async () => {
    const COLD = `${h('5')}.webp`;
    await setup(() => {
      place(COLD, 'image', 2);
      env.sizes.set(COLD, MAX_CHAT_IMAGE_CACHE_BYTES);
    });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

    for (let i = 0; i < 20; i++) {
      await invoke('chickadee:chat-image-store', bytes(`ours-${i}`), WEBP);
      await vi.advanceTimersByTimeAsync(1_500);
    }
    const until = Date.now() + 200;
    while (existsSync(cachePath(COLD)) && Date.now() < until) await new Promise((resolve) => setImmediate(resolve));

    expect(existsSync(cachePath(COLD))).toBe(false);
  });
});

describe('leaving the cache', () => {
  it('Save As copies a cached image where the user picks, and does nothing when cancelled or not cached', async () => {
    await setup(() => place(`${CACHED}.webp`));
    const target = join(env.userData, 'saved.webp');

    await invoke('chickadee:chat-image-save-as', CACHED, WEBP);
    expect(existsSync(target)).toBe(false);

    env.savePath = target;
    await invoke('chickadee:chat-image-save-as', h('9'), WEBP);
    expect(existsSync(target)).toBe(false);

    await invoke('chickadee:chat-image-save-as', CACHED, WEBP);
    expect(readFileSync(target, 'utf8')).toBe('image');
  });

  it.runIf(process.platform === 'win32')('marks a saved image as from the internet, as a received file is', async () => {
    await setup(() => place(`${CACHED}.webp`));
    env.savePath = join(env.userData, 'saved.webp');

    await invoke('chickadee:chat-image-save-as', CACHED, WEBP);

    expect(readFileSync(`${env.savePath}:Zone.Identifier`, 'utf8')).toContain('ZoneId=3');
  });

  it('copies only a PNG data URL to the clipboard', async () => {
    await setup();

    await invoke('chickadee:copy-image', 'data:image/webp;base64,AAAA');
    await invoke('chickadee:copy-image', 42);
    expect(env.clipboard).toEqual([]);

    await invoke('chickadee:copy-image', 'data:image/png;base64,AAAA');
    expect(env.clipboard).toHaveLength(1);
  });
});
