import { existsSync } from 'node:fs';
import { copyFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { app, clipboard, ClipboardItem, dialog, nativeImage, net, protocol } from 'electron';
import { CHAT_IMAGE_EXTS, MAX_CHAT_IMAGE_BYTES, sanitizeContentHash, type ChatImageMime } from '@chickadee/shared';
import { createContentCache } from './contentCache';
import { markOfTheWeb } from './fileTransfer';
import { handleInvoke } from './ipcHandle';
import { getMainWindow, oneDialogAtATime, pushToRenderer } from './mainWindow';
import type { ChatImageStorageStats } from '../ipc/channels';

/**
 * The chat image cache on disk, shared by images we post and images pulled
 * from peers. It keeps nothing: images YOU sent age out too, as Settings says,
 * since there is no server copy anywhere in this app.
 */

export const CHAT_IMAGE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** 8 peers x MAX_CHAT_IMAGE_FETCHES_PER_PEER x MAX_CHAT_IMAGE_BYTES: the per-peer session budget and this are one bound, stated twice. */
export const MAX_CHAT_IMAGE_CACHE_BYTES = 512 * 1024 * 1024;

const images = createContentCache('chat-image-cache', Object.values(CHAT_IMAGE_EXTS), {
  ttlMs: CHAT_IMAGE_TTL_MS,
  maxBytes: MAX_CHAT_IMAGE_CACHE_BYTES,
});

/** A mime's extension, or null; `Object.hasOwn` because an inherited key like 'toString' must not pass. */
function extOf(mime: unknown): string | null {
  return typeof mime === 'string' && Object.hasOwn(CHAT_IMAGE_EXTS, mime) ? CHAT_IMAGE_EXTS[mime as ChatImageMime] : null;
}

/** For a renderer that reloaded: a fetch it left open would otherwise hold its hash until restart. */
export const abortChatImageWrites = (): Promise<void> => images.abortWrites();

async function imageStats(): Promise<ChatImageStorageStats> {
  const { evictableBytes, evictableCount } = await images.stats();
  return { bytes: evictableBytes, count: evictableCount };
}

export function configureChatImageCache(): Promise<unknown> {
  // Fire-and-forget (returned only for tests): a directory scan must never delay window creation.
  const swept = images.init();

  // Backs every <img src> in chat. Serving the file rather than handing the
  // renderer bytes is what removes the object-URL lifecycle entirely: the src is
  // a plain string with nothing to revoke, and Chromium's own image cache plus
  // loading="lazy" decide what stays decoded.
  //
  // The ACAO header pairs with crossOrigin="anonymous" on the <img>: without
  // BOTH, the image still renders and only "Copy image" fails, because drawing a
  // tainted image into a canvas makes toDataURL throw SecurityError.
  protocol.handle('chickadee-img', async (request) => {
    const path = images.resolve(new URL(request.url).pathname.replace(/^\//, ''));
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

  handleInvoke('chickadee:chat-image-store', async (_e, bytes: unknown, mime: unknown) => {
    const ext = extOf(mime);
    if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0 || bytes.byteLength > MAX_CHAT_IMAGE_BYTES || !ext) return null;
    return images.put(bytes, ext);
  });
  handleInvoke('chickadee:chat-image-has-many', (_e, items: unknown) =>
    images.hasMany(items, (item) => [(item as { hash?: unknown })?.hash, extOf((item as { mime?: unknown })?.mime)]),
  );
  handleInvoke('chickadee:chat-image-read', (_e, hash: unknown, mime: unknown) => images.read(hash, extOf(mime)));
  handleInvoke('chickadee:chat-image-begin-write', (_e, hash: unknown, mime: unknown) => images.beginWrite(hash, extOf(mime)));
  handleInvoke('chickadee:chat-image-write-chunk', (_e, hash: unknown, chunk: unknown) => images.writeChunk(hash, chunk));
  handleInvoke('chickadee:chat-image-end-write', async (_e, hash: unknown): Promise<void> => {
    // The panel probes the cache once per message, which a completed fetch
    // doesn't change: without this its placeholder never becomes an image.
    pushToRenderer('chickadee:chat-image-added', await images.endWrite(hash));
  });
  handleInvoke('chickadee:chat-image-abort-write', (_e, hash: unknown) => images.abortWrite(hash));
  handleInvoke('chickadee:chat-image-storage-stats', imageStats);
  handleInvoke('chickadee:chat-image-clear', async () => {
    await images.clear();
    pushToRenderer('chickadee:chat-image-cleared');
    return imageStats();
  });

  handleInvoke('chickadee:chat-image-save-as', async (_e, hash: unknown, mime: unknown): Promise<void> => {
    const h = sanitizeContentHash(hash);
    const ext = extOf(mime);
    const win = getMainWindow();
    if (!h || !ext || !win) return;
    const source = images.path(h, ext);
    if (!existsSync(source)) return;
    const { canceled, filePath } = await oneDialogAtATime(() => dialog.showSaveDialog(win, { defaultPath: `chickadee-${h.slice(0, 8)}${ext}` }));
    if (canceled || !filePath) return;
    await copyFile(source, filePath);
    await markOfTheWeb(filePath);
  });

  // Through main so the renderer needs no clipboard-write permission:
  // GRANTED_PERMISSIONS is deny-by-default and deliberately omits it. PNG
  // because nativeImage cannot decode WebP.
  handleInvoke('chickadee:copy-image', async (_e, dataUrl: unknown): Promise<void> => {
    if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/png;base64,')) return;
    const image = nativeImage.createFromDataURL(dataUrl);
    if (!image.isEmpty()) {
      await clipboard.write([new ClipboardItem({ 'image/png': new Blob([image.toPNG() as unknown as BlobPart], { type: 'image/png' }) })]);
    }
  });

  app.on('will-quit', images.destroy);
  return swept;
}
