import { CHAT_IMAGE_EXTS, type ChatImageMeta } from '@chickadee/shared';

/**
 * The src for a cached chat image. A plain string derived from two primitives,
 * with no object URL to revoke, which lets Chromium own the decoded-bitmap
 * lifetime; main resolves it back to a path through the image cache's
 * `resolve`, the only place a URL becomes a filesystem path.
 */
export function chatImageUrl(hash: string, mime: ChatImageMeta['mime']): string {
  return `chickadee-img://img/${hash}${CHAT_IMAGE_EXTS[mime]}`;
}
