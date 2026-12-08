/** Chat input bounds + sanitizers, run on both sides of the wire. All pure. */
import type { ChatBody } from './protocol';
import { MAX_ID_LEN, clampString, sanitizeContentHash } from './sanitize';

export const CHAT_MAX_LEN = 500;
export const MAX_CHAT_ID_LEN = 64;
/** Edits one line may have. */
export const MAX_CHAT_REV = 9999;
/** Lines each server catch-up buffer keeps (one per room session, one per Space) and a welcome replays. */
export const CHAT_REPLAY_MAX = 50;
/** You plus seven: a full room. */
export const MAX_WHISPER_RECIPIENTS = 7;

/** undefined, never '', so the field stays ABSENT: the receiver distinguishes "no usable id" from a real one. */
export function sanitizeChatId(value: unknown): string | undefined {
  const safe = clampString(value, MAX_CHAT_ID_LEN);
  return safe || undefined;
}

/**
 * Ingest re-encodes to a 1600px long edge, which lands at 120–400 KB, so this
 * only ever binds on the animated-GIF passthrough, and a GIF above it is one
 * nobody wants seven peers auto-downloading. It is also the per-peer session
 * fetch budget and the disk cap expressed once: 8 peers x
 * MAX_CHAT_IMAGE_FETCHES_PER_PEER x this = MAX_CHAT_IMAGE_CACHE_BYTES.
 */
export const MAX_CHAT_IMAGE_BYTES = 1024 * 1024;
/** Sanity bound on the advertised aspect box only: our encoder never approaches it. */
export const MAX_CHAT_IMAGE_DIM = 4096;
/** Smaller than MAX_SOUNDBOARD_FETCH_HASHES: an image is up to 8x a clip. */
export const MAX_CHAT_IMAGE_FETCH_HASHES = 8;
/**
 * Two entries, not four: ingest only ever produces WebP or a passthrough GIF, so
 * PNG/JPEG on the wire would widen what a hostile peer can feed a decoder for no
 * legitimate traffic.
 */
export const CHAT_IMAGE_MIMES = ['image/webp', 'image/gif'] as const;
export type ChatImageMime = (typeof CHAT_IMAGE_MIMES)[number];

/**
 * The on-disk extension per mime, and therefore the tail of a chickadee-img://
 * URL. Lives here rather than beside the cache because BOTH sides need it: main
 * names the file, the renderer builds the src that resolves it.
 */
export const CHAT_IMAGE_EXTS: Record<ChatImageMime, string> = {
  'image/webp': '.webp',
  'image/gif': '.gif',
};

/** Metadata only: the bytes ride a DataChannel and are addressed by `hash`. */
export interface ChatImageMeta {
  hash: string;
  mime: ChatImageMime;
  width: number;
  height: number;
  sizeBytes: number;
}

function isBoundedInt(value: unknown, max: number): boolean {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= max;
}

/**
 * null drops the IMAGE, never the message: a chat line without its picture is
 * still a message. Unlike `sanitizeSoundboardClipMeta` nothing here is stripped
 * on failure: every field is load-bearing (the hash addresses the bytes, w/h
 * reserve the layout box before they arrive, sizeBytes sizes the receive link),
 * so there is nothing cosmetic to drop.
 */
export function sanitizeChatImage(value: unknown): ChatImageMeta | null {
  if (!value || typeof value !== 'object') return null;
  const hash = sanitizeContentHash((value as { hash?: unknown }).hash);
  if (!hash) return null;
  const mime = (value as { mime?: unknown }).mime;
  if (!CHAT_IMAGE_MIMES.includes(mime as ChatImageMime)) return null;
  const { width, height, sizeBytes } = value as {
    width?: unknown;
    height?: unknown;
    sizeBytes?: unknown;
  };
  if (!isBoundedInt(width, MAX_CHAT_IMAGE_DIM) || !isBoundedInt(height, MAX_CHAT_IMAGE_DIM)) return null;
  if (!isBoundedInt(sizeBytes, MAX_CHAT_IMAGE_BYTES)) return null;
  return {
    hash,
    mime: mime as ChatImageMime,
    width: width as number,
    height: height as number,
    sizeBytes: sizeBytes as number,
  };
}

/**
 * A chat line's rules, applied to a decrypted box and a whisper alike: null when
 * it has neither text nor image.
 */
export function sanitizeChatBody(raw: unknown): ChatBody | null {
  const m = (raw && typeof raw === 'object' ? raw : {}) as { text?: unknown; replyTo?: unknown; image?: unknown; rev?: unknown; deleted?: unknown; voiced?: unknown; at?: unknown };
  const rev = isBoundedInt(m.rev, MAX_CHAT_REV) ? (m.rev as number) : undefined;
  if (m.deleted === true) return rev ? { text: '', rev, deleted: true } : null;
  const text = clampString(m.text, CHAT_MAX_LEN);
  const image = sanitizeChatImage(m.image);
  const replyTo = sanitizeChatId(m.replyTo);
  if (!text && !image) return null;
  return {
    text,
    ...(replyTo ? { replyTo } : {}),
    ...(image ? { image } : {}),
    ...(rev ? { rev } : {}),
    ...(m.voiced === true ? { voiced: true as const } : {}),
    ...(Number.isSafeInteger(m.at) && (m.at as number) > 0 ? { at: m.at as number } : {}),
  };
}

const WHISPER_KEY_RE = /^[A-Za-z0-9+/]{43}=\.[A-Za-z0-9+/]{43}=\.[A-Za-z0-9_-]{86}(\.[A-Za-z0-9+/=_-]+)*$/;
export const MAX_WHISPER_KEY_LEN = 512;

/**
 * `<X25519 public key>.<MAC>.<signature>`: two 32-byte values in standard base64, then the identity's 64-byte signature in
 * base64url. Fields after it are a later format's, kept so this build still relays and reads its key; '' for anything else,
 * which means "no key".
 */
export function sanitizeWhisperKey(value: unknown): string {
  return typeof value === 'string' && value.length <= MAX_WHISPER_KEY_LEN && WHISPER_KEY_RE.test(value) ? value : '';
}

/** A wrapped message key: iv + AES-GCM of 32 bytes + tag, 60 bytes, base64 80 characters; the bound is slack. */
const WRAPPED_KEY_RE = /^[A-Za-z0-9+/]{40,128}={0,2}$/;

/**
 * Session id -> wrapped key, at most `max` (a whisper's: two per recipient, as
 * a member may be in the Space twice) and an entry that does not fit is dropped
 * alone. null when nothing is left, since a whisper nobody can open is unusable.
 */
export function sanitizeWhisperKeys(value: unknown, max = 2 * MAX_WHISPER_RECIPIENTS): Record<string, string> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const out: Record<string, string> = {};
  let count = 0;
  for (const [sessionId, wrapped] of Object.entries(value)) {
    if (count >= max) break;
    const id = clampString(sessionId, MAX_ID_LEN);
    // Assigning "__proto__" sets the prototype instead of storing a key; a session id is a server UUID, so dropping it loses nothing.
    if (!id || id === '__proto__' || typeof wrapped !== 'string' || !WRAPPED_KEY_RE.test(wrapped)) continue;
    out[id] = wrapped;
    count++;
  }
  return count ? out : null;
}
