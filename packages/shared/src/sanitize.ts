/** Input bounds + sanitizers every domain shares, and every sealed box's size; each domain's own are in its *Sanitize.ts sibling. Run on both sides of the wire, all pure. */
import { graphemes } from './text';

export const MAX_DISPLAY_NAME_LEN = 32;
/** userId / spaceId / roomId. */
export const MAX_ID_LEN = 128;
/** Spaces a mover remembers leaving, and a join carries, so a server that never saw the move can refuse them. */
export const MAX_MOVED_FROM = 20;
/** A 128×128 WebP/JPEG is typically 10–30 KB of base64; this is a generous ceiling that still stops amplification abuse. */
export const MAX_AVATAR_DATA_URL_LEN = 256 * 1024;

/** Larger than the avatar cap: a 1120×280 hero banner covers far more visible pixels. */
export const MAX_BANNER_DATA_URL_LEN = 400 * 1024;

const IMAGE_DATA_URL_RE = /^data:image\/(?:png|jpe?g|webp);base64,[A-Za-z0-9+/=]+$/;

export function sanitizeAvatarDataUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  if (value.length > MAX_AVATAR_DATA_URL_LEN) return null;
  return IMAGE_DATA_URL_RE.test(value) ? value : null;
}

export function sanitizeBannerDataUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  if (value.length > MAX_BANNER_DATA_URL_LEN) return null;
  return IMAGE_DATA_URL_RE.test(value) ? value : null;
}

export function clampString(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

/** A name must not break its row or reorder the text around it: controls become spaces, bidi controls are dropped (ZWJ stays). */
export function clampName(value: unknown, max: number): string {
  return clampString(typeof value === 'string' ? value.replace(/\p{Cc}/gu, ' ').replace(/\p{Bidi_Control}/gu, '') : value, max);
}

/**
 * Base64 characters of a sealed worst-case ChatBody: 12-byte iv + 16-byte tag +
 * the UTF-8 JSON of CHAT_MAX_LEN and MAX_CHAT_ID_LEN control characters (6 bytes
 * each once escaped) beside the largest image meta, MAX_CHAT_REV, the voiced flag and the send time, rounded up.
 * chatCrypto.test.ts seals that body against it.
 */
export const SEALED_MAX_LEN = 4900;

/**
 * Base64 characters of a sealed worst-case FileOffer: MAX_BATCH_FILES entries plus the
 * offer's own name, each MAX_FILE_NAME_LEN control characters, every file at
 * MAX_FILE_SIZE_BYTES and the offer's size at their total, rounded up. chatCrypto.test.ts seals that offer against it.
 */
export const SEALED_OFFER_MAX_LEN = 43700;

/**
 * Base64 characters of a sealed handshake (an sdp or a candidate). Measured 2026-11-10 on Electron 45:
 * a call link's offer re-sent with 25 gathered candidates sealed to 19,888 characters (plain JSON 14,886 B;
 * a first offer is 12,034 B, an answer 11,101 B, a single candidate at most 206 B), so 64 KiB leaves room
 * for machines with far more network adapters.
 */
export const SEALED_SIGNAL_MAX_LEN = 65536;

const SEALED_BOX_RE = /^[A-Za-z0-9+/]+={0,2}$/;

/**
 * What a parse admits of a box this build seals to at most `sealed` characters: twice that, so a later build can grow
 * a padded field without every server and client not yet updated blanking or dropping it.
 */
export const wireCap = (sealed: number): number => 2 * sealed;

/** An opaque box only in shape: the server never opens one. */
export function sanitizeSealedBox(value: unknown, max = wireCap(SEALED_MAX_LEN)): string | null {
  return typeof value === 'string' && value.length >= 40 && value.length <= max && SEALED_BOX_RE.test(value) ? value : null;
}

/** A Space key: 32 random bytes, base64url without padding. */
export function isSpaceKey(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
}

export const MAX_LINK_URL_LEN = 2048;

/**
 * Gate for a URL parsed out of peer text before it reaches an `<a href>`.
 *
 * NOT redundant with main's `setWindowOpenHandler` allowlist: that only sees
 * navigations reaching the browser process, and an in-page `javascript:`/`data:`
 * href is handled by Chromium in the renderer without ever getting there. This
 * is the only half of the defense covering those schemes.
 */
export function sanitizeExternalUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  if (!raw || raw.length > MAX_LINK_URL_LEN) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  // A user name before the host reads as the site (google.com@evil.example) while the link opens the host after it.
  if (parsed.username || parsed.password) return null;
  return parsed.href;
}

const ACCENT_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

/** '' = unset (auto-assigned color) and is also what anything invalid collapses to. */
export function sanitizeAccentColor(value: unknown): string {
  if (typeof value !== 'string' || value === '') return '';
  return ACCENT_COLOR_RE.test(value) ? value.toLowerCase() : '';
}

/** null = unset (default Deep Amber) and is also what anything invalid collapses to. */
export function sanitizeUiAccentColor(value: unknown): string | null {
  const safe = sanitizeAccentColor(value);
  return safe || null;
}

/** An anti-nonsense bound for an 8-person hangout app. */
export const MAX_PERSON_LIST = 200;

/**
 * A list of people (a Space's bans, a backup's trusted senders and viewers).
 * De-duplicates by userId (first wins). Reject-only: never throws.
 */
export function sanitizePersonList(value: unknown): { userId: string; displayName: string }[] {
  if (!Array.isArray(value)) return [];
  const out: { userId: string; displayName: string }[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (out.length >= MAX_PERSON_LIST) break;
    if (!entry || typeof entry !== 'object') continue;
    const userId = clampString((entry as { userId?: unknown }).userId, MAX_ID_LEN);
    if (!userId || seen.has(userId)) continue;
    seen.add(userId);
    out.push({
      userId,
      displayName: clampName((entry as { displayName?: unknown }).displayName, MAX_DISPLAY_NAME_LEN),
    });
  }
  return out;
}

/**
 * '' for an id holding `:`: the server keys a room `${spaceId}:${room}`, and a second `:` lets two rooms share a key prefix.
 * '' for one starting `__` too: that prefix is the client's own keys' (the Space chat's history key).
 */
export function sanitizeSpaceOrRoomId(value: unknown): string {
  const id = clampString(value, MAX_ID_LEN);
  return id.includes(':') || id.startsWith('__') ? '' : id;
}

/** Up to MAX_CAPS distinct short tokens; a feature a peer must support is offered only when its Peer lists it. */
export const MAX_CAPS = 16;
const CAP_RE = /^[a-z0-9-]{1,24}$/;

export function sanitizeCaps(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const entry of value) {
    if (out.length >= MAX_CAPS) break;
    if (typeof entry === 'string' && CAP_RE.test(entry) && !out.includes(entry)) out.push(entry);
  }
  return out;
}

const CONTENT_HASH_RE = /^[0-9a-f]{64}$/;

/**
 * Guards every path where a content hash becomes a cache filename or a wire
 * field, so a malformed value can never reach a filesystem path (path-traversal
 * defense). Shared by the soundboard clip cache and the chat image cache.
 */
export function sanitizeContentHash(value: unknown): string | null {
  return typeof value === 'string' && CONTENT_HASH_RE.test(value) ? value : null;
}

/** Mirrors MAX_BATCH_FILES. */
export const MAX_SOUNDBOARD_FETCH_HASHES = 32;

/**
 * Like the manifest, never rejects the whole request over one bad hash. The cap
 * is a parameter because a chat image is up to 8x a clip, so its fetch batches
 * are correspondingly smaller (MAX_CHAT_IMAGE_FETCH_HASHES).
 */
export function sanitizeContentHashes(value: unknown, max = MAX_SOUNDBOARD_FETCH_HASHES): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (out.length >= max) break;
    const hash = sanitizeContentHash(entry);
    if (!hash || seen.has(hash)) continue;
    seen.add(hash);
    out.push(hash);
  }
  return out;
}

/**
 * Base64 characters of a sealed worst-case StatusBody: 12-byte iv + 16-byte tag +
 * the UTF-8 JSON of a 64-unit emoji, MAX_CUSTOM_STATUS_UNITS of text and a
 * MAX_PLAYING_UNITS game, every unit a lone surrogate (6 bytes escaped), rounded
 * up. chatCrypto.test.ts seals that body against it. Builds before Playing status
 * enforce the same cap, so the three bounds share it rather than raise it.
 */
export const SEALED_STATUS_MAX_LEN = 5800;

/**
 * Every short text box (a name, voice, accent) seals exactly this many bytes, zero-padded, so a box's
 * length says nothing of what it holds: MAX_DISPLAY_NAME_LEN code units at 3 UTF-8 bytes each.
 */
export const TEXT_BOX_BYTES = 96;

/** Base64 of iv + TEXT_BOX_BYTES + tag: every text box is exactly this long. */
export const SEALED_TEXT_MAX_LEN = 168;

/** Every note box seals exactly this many bytes, zero-padded: MAX_SPACE_NOTE_LEN units at 3 UTF-8 bytes each. */
export const NOTE_BOX_BYTES = 1500;

/** Base64 of iv + NOTE_BOX_BYTES + tag: every note box is exactly this long. */
export const SEALED_NOTE_MAX_LEN = 2040;

/** A mime byte and the image's bytes seal to about the data URL's own length. chatCrypto.test.ts seals the worst. */
export const SEALED_AVATAR_MAX_LEN = MAX_AVATAR_DATA_URL_LEN + 64;

/**
 * Base64 of a sealed worst-case clip manifest: MAX_ACTIVE_SOUNDBOARD_CLIPS entries whose name and
 * group are lone surrogates (6 bytes escaped), the longest icon name and the largest numbers, rounded
 * up. chatCrypto.test.ts seals that manifest against it.
 */
export const SEALED_SOUNDBOARD_MAX_LEN = 22000;

/** Like the avatar's: a mime byte and the image's bytes. */
export const SEALED_BANNER_MAX_LEN = MAX_BANNER_DATA_URL_LEN + 64;

/**
 * Every room box seals exactly this many bytes, zero-padded: the JSON of a
 * MAX_DISPLAY_NAME_LEN label and a MAX_ID_LEN icon, every label unit a lone surrogate.
 */
export const ROOM_BOX_BYTES = 352;

/** Base64 of iv + ROOM_BOX_BYTES + tag: every room box is exactly this long. */
export const SEALED_ROOM_MAX_LEN = 508;

export function clampUnits(text: string, max: number): string {
  if (text.length <= max) return text;
  let units = 0;
  return graphemes(text)
    .filter((g) => (units += g.length) <= max)
    .join('')
    .trim();
}
