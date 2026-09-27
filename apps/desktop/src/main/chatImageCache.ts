import { createWriteStream, existsSync, mkdirSync, type WriteStream } from 'node:fs';
import { access, copyFile, readdir, readFile, rename, stat, unlink, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, clipboard, dialog, nativeImage, net, protocol, type BrowserWindow } from 'electron';
import {
  CHAT_IMAGE_EXTS,
  MAX_CHAT_IMAGE_BYTES,
  clampString,
  sanitizeContentHash,
  type ChatImageMime,
} from '@chickadee/shared';
import { sha256Hex } from './soundboardHash';
import { cacheFileHash, planImageCacheSweep, planImageEviction } from './chatImageCacheLogic';
import { markOfTheWeb } from './fileTransfer';
import { handleInvoke } from './ipcHandle';
import type { CacheFileEntry } from './soundboardLibraryLogic';
import type { ChatImageStorageStats } from '../ipc/channels';

/**
 * The content-addressed chat image cache on disk, shared by local ingest output
 * and images pulled from peers. One population with one lifetime — unlike the
 * soundboard cache there is no manifest and so no own/synced split, which is why
 * the retention planners are its own (see chatImageCacheLogic).
 */

export function cacheDir(): string {
  return join(app.getPath('userData'), 'chat-image-cache');
}

function isKnownMime(value: unknown): value is ChatImageMime {
  return typeof value === 'string' && Object.hasOwn(CHAT_IMAGE_EXTS, value);
}

export function cachePath(hash: string, mime: ChatImageMime): string {
  return join(cacheDir(), `${hash}${CHAT_IMAGE_EXTS[mime]}`);
}

/**
 * The protocol handler's only entry point: turns the `<hash>.<ext>` basename off
 * a chickadee-img:// URL into a real path, or null. `cacheFileHash` is the
 * path-traversal guard — nothing else may build a cache path from a URL.
 */
export function resolveCachedImagePath(name: string): string | null {
  return cacheFileHash(name) === null ? null : join(cacheDir(), name);
}

let mainWindow: BrowserWindow | null = null;

export function setChatImageMainWindow(w: BrowserWindow | null): void {
  mainWindow = w;
}

function pushToRenderer(channel: string, payload?: unknown): void {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
}

export function configureChatImageCache(): Promise<void> {
  mkdirSync(cacheDir(), { recursive: true });
  // Fire-and-forget (returned only for tests): a directory scan must never delay window creation.
  const swept = sweepCache();

  // Backs every <img src> in chat. Serving the file rather than handing the
  // renderer bytes is what removes the object-URL lifecycle entirely: the src is
  // a plain string, so a chat row keeps its primitives-only memo, and Chromium's
  // own image cache plus loading="lazy" decide what stays decoded.
  //
  // The ACAO header pairs with crossOrigin="anonymous" on the <img>: without
  // BOTH, the image still renders and only "Copy image" fails, because drawing a
  // tainted image into a canvas makes toDataURL throw SecurityError.
  protocol.handle('chickadee-img', async (request) => {
    const path = resolveCachedImagePath(new URL(request.url).pathname.replace(/^\//, ''));
    if (!path) return new Response(null, { status: 400 });
    const res = await net.fetch(pathToFileURL(path).toString());
    return new Response(res.body, {
      status: res.status,
      headers: {
        'Content-Type': res.headers.get('Content-Type') ?? 'application/octet-stream',
        'Access-Control-Allow-Origin': '*',
      },
    });
  });

  handleInvoke('chickadee:chat-image-store', (_e, bytes: unknown, mime: unknown) => storeImage(bytes, mime));
  handleInvoke('chickadee:chat-image-has-many', (_e, items: unknown) => imageCacheHasMany(items));
  handleInvoke('chickadee:chat-image-read', (_e, hash: unknown, mime: unknown) => readImage(hash, mime));
  handleInvoke('chickadee:chat-image-begin-write', (_e, hash: unknown, mime: unknown) =>
    beginImageWrite(hash, mime),
  );
  handleInvoke('chickadee:chat-image-write-chunk', (_e, hash: unknown, chunk: unknown) =>
    writeImageChunk(hash, chunk),
  );
  handleInvoke('chickadee:chat-image-end-write', async (_e, hash: unknown): Promise<void> => {
    // The panel probes the cache once per message, which a completed fetch
    // doesn't change — without this its placeholder never becomes an image.
    pushToRenderer('chickadee:chat-image-added', await endImageWrite(hash));
  });
  handleInvoke('chickadee:chat-image-abort-write', (_e, hash: unknown) => abortImageWrite(hash));
  handleInvoke('chickadee:chat-image-storage-stats', () => imageStorageStats());
  handleInvoke('chickadee:chat-image-clear', async () => {
    const stats = await clearImageCache();
    pushToRenderer('chickadee:chat-image-cleared');
    return stats;
  });

  handleInvoke('chickadee:chat-image-save-as', async (_e, hash: unknown, mime: unknown): Promise<void> => {
    const h = sanitizeContentHash(hash);
    if (!h || !isKnownMime(mime) || !mainWindow) return;
    const source = cachePath(h, mime);
    if (!existsSync(source)) return;
    const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
      defaultPath: `chickadee-${h.slice(0, 8)}${CHAT_IMAGE_EXTS[mime]}`,
    });
    if (canceled || !filePath) return;
    await copyFile(source, filePath);
    await markOfTheWeb(filePath);
  });

  // Through main so the renderer needs no clipboard-write permission —
  // GRANTED_PERMISSIONS is deny-by-default and deliberately omits it. PNG
  // because nativeImage cannot decode WebP.
  handleInvoke('chickadee:copy-image', (_e, dataUrl: unknown): void => {
    if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/png;base64,')) return;
    const image = nativeImage.createFromDataURL(dataUrl);
    if (!image.isEmpty()) clipboard.writeImage(image);
  });

  app.on('will-quit', destroyImageWrites);
  return swept;
}

const MAX_CACHE_PROBE_BATCH = 256;

async function scanCacheDir(): Promise<CacheFileEntry[]> {
  let names: string[];
  try {
    names = await readdir(cacheDir());
  } catch {
    return [];
  }
  const entries: CacheFileEntry[] = [];
  await Promise.all(
    names.map(async (name) => {
      try {
        const info = await stat(join(cacheDir(), name));
        if (info.isFile()) entries.push({ name, sizeBytes: info.size, mtimeMs: info.mtimeMs });
      } catch {
        /* vanished mid-scan */
      }
    }),
  );
  return entries;
}

async function unlinkAll(names: readonly string[]): Promise<void> {
  await Promise.all(names.map((name) => unlink(join(cacheDir(), name)).catch(() => {})));
}

async function cachedImages(): Promise<CacheFileEntry[]> {
  return (await scanCacheDir()).filter((entry) => cacheFileHash(entry.name) !== null);
}

async function sweepCache(): Promise<void> {
  await unlinkAll(planImageCacheSweep(await scanCacheDir(), Date.now()).unlink);
}

/**
 * sweepCache only runs at startup, so without this a busy room grows the cache
 * unbounded until the app restarts. Debounced and single-flight because accepted
 * images arrive in bursts and a directory scan per image would be wasteful;
 * errors are swallowed so a locked file never surfaces as a failed transfer.
 */
let budgetTimer: ReturnType<typeof setTimeout> | null = null;
let budgetRunning = false;

async function enforceBudget(): Promise<void> {
  if (budgetRunning) return;
  budgetRunning = true;
  try {
    await unlinkAll(planImageEviction(await cachedImages()).map((e) => e.name));
  } catch {
    /* best effort */
  } finally {
    budgetRunning = false;
  }
}

export function scheduleImageBudgetCheck(): void {
  if (budgetTimer) clearTimeout(budgetTimer);
  budgetTimer = setTimeout(() => {
    budgetTimer = null;
    void enforceBudget();
  }, 2_000);
}

export async function imageStorageStats(): Promise<ChatImageStorageStats> {
  const images = await cachedImages();
  return { bytes: images.reduce((total, e) => total + e.sizeBytes, 0), count: images.length };
}

/** Deletes every cached image, INCLUDING ones this device sent — there is no other copy anywhere. */
export async function clearImageCache(): Promise<ChatImageStorageStats> {
  await unlinkAll((await cachedImages()).map((e) => e.name));
  return { bytes: 0, count: 0 };
}

/**
 * Index-aligned with the input — the contract the fetch planner relies on.
 * `access` rather than `existsSync` because a synchronous stat here blocks the
 * main process and everything queued on it.
 */
export async function imageCacheHasMany(items: unknown): Promise<boolean[]> {
  if (!Array.isArray(items)) return [];
  return Promise.all(
    items.slice(0, MAX_CACHE_PROBE_BATCH).map(async (item) => {
      const hash = sanitizeContentHash((item as { hash?: unknown })?.hash);
      const mime = (item as { mime?: unknown })?.mime;
      if (!hash || !isKnownMime(mime)) return false;
      try {
        await access(cachePath(hash, mime));
        return true;
      } catch {
        return false;
      }
    }),
  );
}

export async function readImage(hash: unknown, mime: unknown): Promise<Uint8Array | null> {
  const h = sanitizeContentHash(hash);
  if (!h || !isKnownMime(mime)) return null;
  const path = cachePath(h, mime);
  try {
    const bytes = await readFile(path);
    // Touch: mtime IS the last-used timestamp the sweep evicts by, so every real
    // use (rendering, or serving the image to another peer) keeps it alive.
    // Un-awaited and best-effort — a locked file must never fail the read it is for.
    const now = new Date();
    void utimes(path, now, now).catch(() => {});
    return bytes;
  } catch {
    return null;
  }
}

/**
 * The local-ingest path. Hashing happens HERE rather than in the renderer so
 * there is ONE SHA-256 implementation, at the point bytes hit disk: letting the
 * renderer name the file it writes would reopen the spoofing surface that
 * endImageWrite verifies against.
 *
 * Resolves with the hash, or null if the bytes are unusable.
 */
export async function storeImage(bytes: unknown, mime: unknown): Promise<string | null> {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) return null;
  if (bytes.byteLength > MAX_CHAT_IMAGE_BYTES || !isKnownMime(mime)) return null;
  const hash = await sha256Hex(bytes);
  const finalPath = cachePath(hash, mime);
  // Content-addressed: identical bytes are already the same file.
  if (existsSync(finalPath)) return hash;
  const tempPath = join(cacheDir(), `.tmp-${hash.slice(0, 16)}-${Date.now()}`);
  try {
    await writeFile(tempPath, bytes);
    await rename(tempPath, finalPath);
  } catch {
    await unlink(tempPath).catch(() => {});
    return null;
  }
  scheduleImageBudgetCheck();
  return hash;
}

interface ActiveCacheWrite {
  stream: WriteStream;
  partPath: string;
  finalPath: string;
  failed: Error | null;
}

const cacheWrites = new Map<string, ActiveCacheWrite>();

export function beginImageWrite(hash: unknown, mime: unknown): boolean {
  const h = sanitizeContentHash(hash);
  if (!h || !isKnownMime(mime) || cacheWrites.has(h)) return false;
  const finalPath = cachePath(h, mime);
  if (existsSync(finalPath)) return false;
  const partPath = `${finalPath}.part`;
  const entry: ActiveCacheWrite = { stream: createWriteStream(partPath), partPath, finalPath, failed: null };
  entry.stream.on('error', (err) => {
    entry.failed = err;
  });
  cacheWrites.set(h, entry);
  return true;
}

export async function writeImageChunk(hash: unknown, chunk: unknown): Promise<void> {
  const entry = cacheWrites.get(clampString(hash, 64));
  if (!entry) throw new Error('unknown image write');
  if (entry.failed) throw entry.failed;
  if (!(chunk instanceof Uint8Array)) throw new Error('invalid chunk');
  await new Promise<void>((resolve, reject) => {
    entry.stream.write(chunk, (err) => (err ? reject(err) : resolve()));
  });
}

/** Resolves with the accepted hash, so the caller can notify the renderer. */
export async function endImageWrite(hash: unknown): Promise<string> {
  const h = clampString(hash, 64);
  const entry = cacheWrites.get(h);
  if (!entry) throw new Error('unknown image write');
  if (entry.failed) throw entry.failed;
  await new Promise<void>((resolve, reject) => {
    entry.stream.once('error', reject);
    entry.stream.end(() => resolve());
  });
  cacheWrites.delete(h);
  // Integrity check: the cache filename IS the claimed hash, and that name is
  // what a chickadee-img:// URL resolves, so a corrupted or spoofed transfer
  // must never be accepted under a false name.
  const bytes = await readFile(entry.partPath);
  const actualHash = await sha256Hex(bytes);
  if (actualHash !== h) {
    await unlink(entry.partPath).catch(() => {});
    throw new Error('chat image hash mismatch');
  }
  await rename(entry.partPath, entry.finalPath);
  scheduleImageBudgetCheck();
  return h;
}

export async function abortImageWrite(hash: unknown): Promise<void> {
  const h = clampString(hash, 64);
  const entry = cacheWrites.get(h);
  if (!entry) return;
  cacheWrites.delete(h);
  await new Promise<void>((resolve) => {
    if (entry.stream.closed) return resolve();
    entry.stream.once('close', () => resolve());
    entry.stream.destroy();
  });
  await unlink(entry.partPath).catch(() => {});
}

/** Drops in-flight writes and their .part files; called on will-quit. */
export function destroyImageWrites(): void {
  if (budgetTimer) {
    clearTimeout(budgetTimer);
    budgetTimer = null;
  }
  for (const entry of cacheWrites.values()) {
    entry.stream.destroy();
    void unlink(entry.partPath).catch(() => {});
  }
  cacheWrites.clear();
}
