/** Input bounds + sanitizers, run on both sides of the wire: the server on intake, the client at parse (wire.ts). All pure. */
import { clampRoomUserLimit } from './capacity';
import { CUSTOM_SFX_SLOTS, type CustomSfxSlot } from './sfxSlots';
import { MAX_SIGNALING_URL_LEN, normalizeEndpoint } from './signalingEndpoints';
// protocol.ts imports only TYPES from here, so this cycle has no runtime half.
// Reusing the real wire type keeps the clip-meta field list in ONE place, so
// adding a wire field can't silently miss a sanitizer return literal.
import { ROOM_FEATURES, type ChatBody, type FileOffer, type Room, type RoomFeature, type SoundboardClipMeta, type StatusBody } from './protocol';
import {
  MAX_SOUNDBOARD_ICON_NAME_LEN,
  SOUNDBOARD_ICON_NAME_SET,
  type SoundboardIconName,
} from './soundboardIcons';
import { clampGraphemes, graphemes, isSingleEmoji } from './text';

export const CHAT_MAX_LEN = 500;
export const MAX_CHAT_ID_LEN = 64;
/** Edits one line may have. */
export const MAX_CHAT_REV = 9999;
/** Lines each server catch-up buffer keeps (one per room session, one per Space) and a welcome replays. */
export const CHAT_REPLAY_MAX = 50;
/** You plus seven: a full room. */
export const MAX_WHISPER_RECIPIENTS = 7;
/** Sessions one Space move wraps its key for: above the server's default 100-member Space cap. */
export const MAX_SPACE_MOVE_SESSIONS = 200;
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

export const MAX_FILE_NAME_LEN = 160;
/** An anti-nonsense bound far above real use (64 GiB). */
export const MAX_FILE_SIZE_BYTES = 64 * 1024 ** 3;
export const MAX_FILE_REASON_LEN = 120;

/** null rejects the whole message. */
export function sanitizeFileOfferMeta(name: unknown, size: unknown, max = MAX_FILE_SIZE_BYTES): { name: string; size: number } | null {
  const safeName = clampString(name, MAX_FILE_NAME_LEN);
  if (!safeName) return null;
  if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0 || size > max) {
    return null;
  }
  return { name: safeName, size };
}

export const MAX_BATCH_FILES = 32;

/**
 * A batch is 2..MAX_BATCH_FILES entries (a single file is a bare name and size). One bad entry rejects the batch rather than silently shrinking it.
 */
export function sanitizeFileOfferFiles(value: unknown): { name: string; size: number }[] | null {
  if (!Array.isArray(value) || value.length < 2 || value.length > MAX_BATCH_FILES) return null;
  const out: { name: string; size: number }[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') return null;
    const meta = sanitizeFileOfferMeta(
      (entry as { name?: unknown }).name,
      (entry as { size?: unknown }).size,
    );
    if (!meta) return null;
    out.push(meta);
  }
  return out;
}

/** An opened offer's names and sizes; null rejects the whole offer. */
export function sanitizeFileOffer(m: { name?: unknown; size?: unknown; files?: unknown }): FileOffer | null {
  if (m.files === undefined) return sanitizeFileOfferMeta(m.name, m.size);
  const files = sanitizeFileOfferFiles(m.files);
  if (!files) return null;
  // A batch's size is its total, bounded only by its files: the receiver recomputes it from them.
  const meta = sanitizeFileOfferMeta(m.name, m.size, files.length * MAX_FILE_SIZE_BYTES);
  return meta && { ...meta, files };
}

/**
 * Windows-Explorer-style collision suffix: "clip.mp4" + 2 → "clip (2).mp4".
 * Splits at the LAST dot; extension-less and leading-dot names append instead.
 * Callers loop n = 2, 3, … until the name is free.
 */
export function suffixedFileName(name: string, n: number): string {
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return `${name} (${n})`;
  return `${name.slice(0, dot)} (${n})${name.slice(dot)}`;
}

// Control characters, plus the invisible bidi controls: U+202E alone makes
// "invoice<U+202E>gpj.exe" read as "invoiceexe.jpg" in a prompt or a folder.
// eslint-disable-next-line no-control-regex -- stripping control chars is the point
const UNSAFE_FILENAME_CHARS_RE = /[\\/:*?"<>|\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
// Microsoft's documented set, wider than Windows 11 26200 enforces (it frees COM0, LPT0 and any name with an extension, measured), since older builds enforce more.
const WINDOWS_RESERVED_BASENAME_RE = /^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])$/i;

/**
 * Shape an untrusted filename into a safe basename on Windows, prefixing
 * reserved device names (CON, PRN, AUX, NUL, CONIN$, CONOUT$, and COM or LPT
 * with a digit or a superscript 1-3), also before an extension. '' collapses to
 * 'download'. It is also the name an incoming-file prompt shows, so the prompt
 * names what will actually be saved; the native Save dialog remains the final
 * guard where one opens.
 */
export function sanitizeSaveFileName(value: unknown): string {
  let name = clampString(value, MAX_FILE_NAME_LEN).replace(UNSAFE_FILENAME_CHARS_RE, '_');
  name = name.replace(/^[. ]+/, '').replace(/[. ]+$/, '');
  if (!name) return 'download';
  // Win32's device-name parse (RtlIsDosDeviceName) also drops the spaces before an extension: "con .txt" names CON.
  const base = (name.split('.')[0] ?? '').trimEnd();
  return WINDOWS_RESERVED_BASENAME_RE.test(base) ? `_${name}` : name;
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

export const PRONUNCIATIONS_MAX = 100;
export const PRONUNCIATION_WORD_MAX = 40;
export const PRONUNCIATION_SAY_AS_MAX = 80;
export const PRONUNCIATION_WORD_RE = /^[A-Za-z0-9_']{1,40}$/;
export const PRONUNCIATION_SAY_AS_RE = /^[A-Za-z' -]+$/;

export const PRONUNCIATION_GROUP_NAME_MAX = 40;
export const PRONUNCIATION_GROUPS_MAX = 20;

/** Words before the first heading are loose; a heading owns the words after it. Groups are display only. */
export type PronunciationItem = { word: string; sayAs: string } | { group: string; collapsed?: true };

export const isPronunciationWord = (item: PronunciationItem): item is { word: string; sayAs: string } => 'word' in item;

/** A personal pronunciation list: plain-letter respellings by word (deduped by lowercased word, first wins) and group headings. Never throws. */
export function sanitizePronunciations(value: unknown): PronunciationItem[] {
  if (!Array.isArray(value)) return [];
  const out: PronunciationItem[] = [];
  const seen = new Set<string>();
  const seenGroups = new Set<string>();
  let words = 0;
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') continue;
    if ('group' in entry) {
      const name = clampString((entry as { group?: unknown }).group, PRONUNCIATION_GROUP_NAME_MAX);
      const gkey = name.toLowerCase();
      if (!name || seenGroups.has(gkey) || seenGroups.size >= PRONUNCIATION_GROUPS_MAX) continue;
      seenGroups.add(gkey);
      out.push((entry as { collapsed?: unknown }).collapsed === true ? { group: name, collapsed: true } : { group: name });
      continue;
    }
    if (words >= PRONUNCIATIONS_MAX) continue;
    const { word, sayAs } = entry as { word?: unknown; sayAs?: unknown };
    if (typeof word !== 'string' || typeof sayAs !== 'string') continue;
    const say = sayAs.trim();
    if (!PRONUNCIATION_WORD_RE.test(word) || say.length > PRONUNCIATION_SAY_AS_MAX || !PRONUNCIATION_SAY_AS_RE.test(say)) continue;
    const key = word.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    words++;
    out.push({ word, sayAs: say });
  }
  return out;
}

/** The ban list's rule: like `sanitizePersonList`, but each entry carries the member's sealed name. */
export function sanitizeBanList(value: unknown): { userId: string; nameBox: string }[] {
  if (!Array.isArray(value)) return [];
  const out: { userId: string; nameBox: string }[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (out.length >= MAX_PERSON_LIST) break;
    if (!entry || typeof entry !== 'object') continue;
    const userId = clampString((entry as { userId?: unknown }).userId, MAX_ID_LEN);
    if (!userId || seen.has(userId)) continue;
    seen.add(userId);
    out.push({ userId, nameBox: sanitizeSealedBox((entry as { nameBox?: unknown }).nameBox, wireCap(SEALED_TEXT_MAX_LEN)) ?? '' });
  }
  return out;
}

/** Always in `ROOM_FEATURES` order, so two lists meaning the same thing compare equal. */
export function sanitizeRoomFeatures(value: unknown): RoomFeature[] {
  return Array.isArray(value) ? ROOM_FEATURES.filter((f) => value.includes(f)) : [];
}

/** A room's `featuresOff` after one switch: canonical order, and undefined once nothing is off, as a saved room holds it. */
export function withRoomFeature(off: readonly RoomFeature[] | undefined, feature: RoomFeature, enabled: boolean): RoomFeature[] | undefined {
  const next = ROOM_FEATURES.filter((f) => (f === feature ? !enabled : off?.includes(f)));
  return next.length ? next : undefined;
}

/** An anti-nonsense bound for an 8-person hangout app. */
export const MAX_ROOMS = 64;

/** `createdBy` is clamped but otherwise passed through: `evaluateRoomsUpdate` decides whether to trust it. */
/**
 * '' for an id holding `:`: the server keys a room `${spaceId}:${room}`, and a second `:` lets two rooms share a key prefix.
 * '' for one starting `__` too: that prefix is the client's own keys' (the Space chat's history key).
 */
export function sanitizeSpaceOrRoomId(value: unknown): string {
  const id = clampString(value, MAX_ID_LEN);
  return id.includes(':') || id.startsWith('__') ? '' : id;
}

export function sanitizeRoomList(value: unknown): Room[] {
  if (!Array.isArray(value)) return [];
  const out: Room[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (out.length >= MAX_ROOMS) break;
    if (!entry || typeof entry !== 'object') continue;
    const e = entry as Partial<Room>;
    const id = sanitizeSpaceOrRoomId(e.id);
    // A room says nothing without its box, so one without is no room at all.
    const box = sanitizeSealedBox(e.box, wireCap(SEALED_ROOM_MAX_LEN));
    if (!id || !box || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, box, ...sanitizeRoomPolicy(e) });
  }
  return out;
}

/** A room's governed fields, by one rule on the wire and in a backup alike. */
export function sanitizeRoomPolicy(e: Partial<Room>): Pick<Room, 'createdBy' | 'userLimit' | 'featuresOff'> {
  const createdBy = clampString(e.createdBy, MAX_ID_LEN);
  const userLimit = clampRoomUserLimit(e.userLimit);
  const featuresOff = sanitizeRoomFeatures(e.featuresOff);
  return { ...(createdBy ? { createdBy } : {}), ...(userLimit ? { userLimit } : {}), ...(featuresOff.length ? { featuresOff } : {}) };
}

/**
 * Four hosts of three addresses each (typed or public IPv4, IPv6, one LAN), frozen with v1.0 parsers. Not more, because
 * a v1.0 client walks the flat list and each dead entry can cost a 15 s connect deadline.
 */
export const MAX_SPACE_FALLBACKS = 12;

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

/**
 * Every entry is re-normalized through `normalizeEndpoint`, whose ws:/wss:
 * scheme allowlist is the load-bearing check: these URLs are broadcast to every
 * member and handed straight to a WebSocket constructor, so an unvalidated entry
 * would be an owner (or anyone spoofing one) choosing what every member's client
 * connects to.
 */
export function sanitizeSignalingEndpoints(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (out.length >= MAX_SPACE_FALLBACKS) break;
    if (typeof entry !== 'string' || entry.length > MAX_SIGNALING_URL_LEN) continue;
    const normalized = normalizeEndpoint(entry);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    out.push(normalized);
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

/**
 * Short on purpose: a name is rendered twice in the sounds manager, once in the
 * catalog row and once against its hotkey slot, and both are fixed-width
 * columns that ellipsise. 80 produced names that were never readable in either.
 * Enforced at every write (ingest, rename) and on the wire, so local and peer
 * views agree; an over-long name is clamped on arrival rather than rewritten on
 * disk, which would edit the user's library behind their back.
 */
export const MAX_SOUNDBOARD_CLIP_NAME_LEN = 32;
/** Relayed space-wide via SoundboardClipMeta.group. */
export const MAX_SOUNDBOARD_GROUP_NAME_LEN = 40;
/**
 * The true "active clips" limit, not slack above it: a compliant client only
 * advertises clips it has marked shared, which it caps at this same number
 * (`remainingActiveSlots`). Also SOUNDBOARD_POSITION_COUNT, since a trigger position IS
 * an index into this list. The SOLE cap on sharing: how clips are grouped into
 * groups is a local organization detail that never reaches the wire.
 */
export const MAX_ACTIVE_SOUNDBOARD_CLIPS = 25;
/** The 10s ingest trim (MAX_CLIP_DURATION_S) plus slack: must stay ahead of it. */
export const MAX_SOUNDBOARD_DURATION_MS = 10_500;
/**
 * Deliberately NOT tightened to the current 96kbps-mono worst case (~126KB at
 * 10.5s): clips ingested before the mono switch are 128kbps stereo and stay in
 * their owners' libraries, so a snug cap would silently drop legitimate clips.
 * Re-check this if the duration cap or the bitrate moves.
 */
export const MAX_SOUNDBOARD_CLIP_SIZE_BYTES = 256 * 1024;

/**
 * undefined (never null/'') for anything unrecognized, so callers can spread the
 * result conditionally and leave the key ABSENT. The length check runs before
 * the set lookup so a megabyte string is refused without being hashed.
 */
export function sanitizeSoundboardIcon(value: unknown): SoundboardIconName | undefined {
  if (typeof value !== 'string' || value.length > MAX_SOUNDBOARD_ICON_NAME_LEN) return undefined;
  return SOUNDBOARD_ICON_NAME_SET.has(value) ? (value as SoundboardIconName) : undefined;
}

/**
 * null drops just this entry: a manifest is an additive, resilient list, not a
 * one-shot transactional offer like a file-offer batch.
 *
 * `icon` and `color` are the fields STRIPPED rather than rejected on: an
 * unrecognized value means a newer peer picked something this build doesn't
 * know, and losing their whole clip over a cosmetic field would be absurd.
 */
export function sanitizeSoundboardClipMeta(value: unknown): SoundboardClipMeta | null {
  if (!value || typeof value !== 'object') return null;
  const hash = sanitizeContentHash((value as { hash?: unknown }).hash);
  if (!hash) return null;
  const name = clampName((value as { name?: unknown }).name, MAX_SOUNDBOARD_CLIP_NAME_LEN);
  if (!name) return null;
  const group = clampName((value as { group?: unknown }).group, MAX_SOUNDBOARD_GROUP_NAME_LEN);
  if (!group) return null;
  const durationMs = (value as { durationMs?: unknown }).durationMs;
  if (typeof durationMs !== 'number' || !Number.isFinite(durationMs) || durationMs < 0 || durationMs > MAX_SOUNDBOARD_DURATION_MS) {
    return null;
  }
  const sizeBytes = (value as { sizeBytes?: unknown }).sizeBytes;
  if (
    typeof sizeBytes !== 'number' ||
    !Number.isSafeInteger(sizeBytes) ||
    sizeBytes < 0 ||
    sizeBytes > MAX_SOUNDBOARD_CLIP_SIZE_BYTES
  ) {
    return null;
  }
  const icon = sanitizeSoundboardIcon((value as { icon?: unknown }).icon);
  // sanitizeAccentColor yields '' for anything invalid, so the truthiness spread
  // IS the strip rule.
  const color = sanitizeAccentColor((value as { color?: unknown }).color);
  const meta: SoundboardClipMeta = { hash, name, durationMs, sizeBytes, group };
  return { ...meta, ...(icon ? { icon } : {}), ...(color ? { color } : {}) };
}

/**
 * ONE cap: at most MAX_ACTIVE_SOUNDBOARD_CLIPS entries. A compliant client never
 * exceeds it, so this is defense-in-depth against a stale/malicious sender, not
 * a limit real clients hit. Distinct groups need no cap of their own: one
 * group per clip is the worst case, so the count cap already bounds them.
 */
export function sanitizeSoundboardClips(value: unknown): SoundboardClipMeta[] {
  if (!Array.isArray(value)) return [];
  const out: SoundboardClipMeta[] = [];
  const seenHashes = new Set<string>();
  for (const entry of value) {
    if (out.length >= MAX_ACTIVE_SOUNDBOARD_CLIPS) break;
    const meta = sanitizeSoundboardClipMeta(entry);
    if (!meta || seenHashes.has(meta.hash)) continue;
    seenHashes.add(meta.hash);
    out.push(meta);
  }
  return out;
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

export const SOUNDBOARD_TRIGGER_SOURCES = ['preset', 'custom'] as const;
export type SoundboardTriggerSource = (typeof SOUNDBOARD_TRIGGER_SOURCES)[number];

export function sanitizeSoundboardTriggerSource(value: unknown): SoundboardTriggerSource | null {
  return SOUNDBOARD_TRIGGER_SOURCES.includes(value as SoundboardTriggerSource)
    ? (value as SoundboardTriggerSource)
    : null;
}

/** Runs in main's custom-SFX IPC before the value touches a filesystem path (path-traversal defense). */
export function sanitizeCustomSfxSlot(value: unknown): CustomSfxSlot | null {
  return CUSTOM_SFX_SLOTS.includes(value as CustomSfxSlot) ? (value as CustomSfxSlot) : null;
}

export const PRESENCE_STATUSES = ['online', 'away', 'dnd'] as const;
export type PresenceStatus = (typeof PRESENCE_STATUSES)[number];

export function sanitizeStatus(value: unknown): PresenceStatus {
  return PRESENCE_STATUSES.includes(value as PresenceStatus) ? (value as PresenceStatus) : 'online';
}

/**
 * At least one half is always present. `null` is the whole "no status" state:
 * both halves are always real strings, with '' meaning that half is unset.
 */
export interface CustomStatus {
  emoji: string;
  text: string;
}

/** What a member is playing, when they share it. */
export interface Playing {
  name: string;
  /** The game takes the status line: it started after the custom status was set. */
  leads: boolean;
}

/** A game added by hand to Playing status, matched on its exe's file name. */
export interface PlayingGame {
  path: string;
  name: string;
}

/**
 * In GRAPHEMES, not code units (see `clampGraphemes`). 60 fits a default-width
 * sidebar row without truncating, which a longer cap would clip in every layout here.
 */
export const MAX_CUSTOM_STATUS_LEN = 60;

/** Code units: a grapheme has no length bound of its own, and the sealed status box needs a worst case. */
export const MAX_CUSTOM_STATUS_UNITS = 480;

/** Graphemes of a game's name; its code units share the status box's worst case with the line's. */
export const MAX_PLAYING_LEN = 40;
export const MAX_PLAYING_UNITS = 160;

export const MAX_PLAYING_GAMES = 50;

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

/** Code units of a Space's pinned note. */
export const MAX_SPACE_NOTE_LEN = 500;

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

/**
 * null when nothing survives, which is also how a client clears its status.
 *
 * `emoji` is STRIPPED rather than rejected on, the same rule as
 * `sanitizeSoundboardIcon`: a newer peer's unvalidatable glyph should cost them
 * the glyph, not their whole status line.
 */
function clampUnits(text: string, max: number): string {
  if (text.length <= max) return text;
  let units = 0;
  return graphemes(text)
    .filter((g) => (units += g.length) <= max)
    .join('')
    .trim();
}

/** Plain text that keeps its line breaks: other controls and bidi overrides go, blank runs shrink to one empty line. */
export function sanitizeSpaceNote(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value
    .slice(0, MAX_SPACE_NOTE_LEN * 4)
    .replace(/\r\n?/g, '\n')
    .replace(/[^\P{Cc}\n]/gu, ' ')
    .replace(/\p{Bidi_Control}/gu, '')
    .replace(/[^\S\n]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return clampUnits(text, MAX_SPACE_NOTE_LEN) || null;
}

export function sanitizeCustomStatus(value: unknown): CustomStatus | null {
  if (!value || typeof value !== 'object') return null;
  const text = clampUnits(clampGraphemes((value as { text?: unknown }).text, MAX_CUSTOM_STATUS_LEN), MAX_CUSTOM_STATUS_UNITS);
  const rawEmoji = (value as { emoji?: unknown }).emoji;
  // Length-guard before segmenting so a megabyte string is refused, not parsed.
  const emoji =
    typeof rawEmoji === 'string' && rawEmoji.length <= 64 && isSingleEmoji(rawEmoji.trim())
      ? rawEmoji.trim()
      : '';
  if (!text && !emoji) return null;
  return { emoji, text };
}

/** A game's name as a status shows it: '' when nothing survives. */
export function clampGameName(value: unknown): string {
  return clampUnits(clampGraphemes(value, MAX_PLAYING_LEN), MAX_PLAYING_UNITS);
}

export function sanitizePlaying(value: unknown): Playing | null {
  if (!value || typeof value !== 'object') return null;
  const name = clampGameName((value as { name?: unknown }).name);
  return name ? { name, leads: (value as { leads?: unknown }).leads === true } : null;
}

/** The exe's file name, lowercased: what Playing status matches a running program on. */
export const exeName = (path: string): string => path.slice(Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/')) + 1).toLowerCase();

/** Load and Import: named entries with a path, one per exe, at most MAX_PLAYING_GAMES. */
export function sanitizePlayingGames(value: unknown[]): PlayingGame[] {
  const seen = new Set<string>();
  const games: PlayingGame[] = [];
  for (const entry of value) {
    const { path, name } = (entry && typeof entry === 'object' ? entry : {}) as { path?: unknown; name?: unknown };
    const clean = clampGameName(name);
    if (typeof path !== 'string' || !path || path.length > 1024 || !clean || seen.has(exeName(path))) continue;
    seen.add(exeName(path));
    games.push({ path, name: clean });
    if (games.length === MAX_PLAYING_GAMES) break;
  }
  return games;
}

/** A status box's rules once opened: it is still peer input. */
export function sanitizeStatusBody(raw: unknown): StatusBody {
  const m = (raw && typeof raw === 'object' ? raw : {}) as { status?: unknown; customStatus?: unknown; playing?: unknown };
  return { status: sanitizeStatus(m.status), customStatus: sanitizeCustomStatus(m.customStatus), playing: sanitizePlaying(m.playing) };
}
