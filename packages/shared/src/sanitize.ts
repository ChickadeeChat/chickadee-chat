/**
 * Input bounds + sanitizers (enforced server-side; reused client-side for
 * defense in depth). Everything here is pure and side-effect free.
 */
import { CUSTOM_SFX_SLOTS, type CustomSfxSlot } from './sfxSlots';
import { normalizeEndpoint } from './signalingEndpoints';
// Type-only in BOTH directions (protocol.ts imports CustomStatus/PresenceStatus
// from here), so this is a types-only cycle that erases at compile time — no
// runtime import cycle. Reusing the real wire type keeps the clip-meta field
// list in ONE place, so adding a wire field can't silently miss a sanitizer
// return literal.
import type { SoundboardClipMeta } from './protocol';
import {
  MAX_SOUNDBOARD_ICON_NAME_LEN,
  SOUNDBOARD_ICON_NAME_SET,
  type SoundboardIconName,
} from './soundboardIcons';
import { clampGraphemes, isSingleEmoji } from './text';

/** Max length of a chat message / reaction. */
export const CHAT_MAX_LEN = 500;
/** Max length of a chat message id (`mid` / `replyTo`). */
export const MAX_CHAT_ID_LEN = 64;
/** Max length of a display name. */
export const MAX_DISPLAY_NAME_LEN = 32;
/** Max length of a TTS voice-category id. */
export const MAX_VOICE_PREF_LEN = 32;
/** Max length of an id-like field (userId / spaceId / roomId). */
export const MAX_ID_LEN = 128;
/**
 * Max length of an avatar data URL. A 128×128 WebP/JPEG is typically 10–30 KB
 * of base64; 256 KB is a generous ceiling that still stops amplification abuse.
 */
export const MAX_AVATAR_DATA_URL_LEN = 256 * 1024;

/**
 * Max length of a Space banner data URL. A ~960×320 hero banner covers far more
 * visible pixels than a 128×128 avatar, so it gets a larger ceiling — still a
 * bounded, generous cap that stops amplification abuse.
 */
export const MAX_BANNER_DATA_URL_LEN = 400 * 1024;

const IMAGE_DATA_URL_RE = /^data:image\/(?:png|jpe?g|webp);base64,[A-Za-z0-9+/=]+$/;

/**
 * Validate an untrusted avatar value: must be a base64 PNG/JPEG/WebP data URL
 * within the size cap. Returns the value if valid, else null. Used by the
 * signaling server on intake and by the renderer before binding to an <img>.
 */
export function sanitizeAvatarDataUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  if (value.length > MAX_AVATAR_DATA_URL_LEN) return null;
  return IMAGE_DATA_URL_RE.test(value) ? value : null;
}

/**
 * Validate an untrusted Space banner value the same way `sanitizeAvatarDataUrl`
 * does (reject-only, no truncation/resize). Used by the signaling server on
 * intake and by the renderer before binding to an <img>.
 */
export function sanitizeBannerDataUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  if (value.length > MAX_BANNER_DATA_URL_LEN) return null;
  return IMAGE_DATA_URL_RE.test(value) ? value : null;
}

/** Coerce an untrusted value to a trimmed string capped at `max` chars (default '' on non-strings). */
export function clampString(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

/**
 * Validate an untrusted chat message id (`mid` / `replyTo`). Returns the clamped
 * id, or undefined so the field stays absent rather than becoming '' — the
 * receiver distinguishes "no id" (pre-update sender) from a real one.
 */
export function sanitizeChatId(value: unknown): string | undefined {
  const safe = clampString(value, MAX_CHAT_ID_LEN);
  return safe || undefined;
}

/** Max length of a link URL parsed out of message text. */
export const MAX_LINK_URL_LEN = 2048;

/**
 * Validate a URL parsed out of peer-supplied text before it's bound to an
 * `<a href>`. Only http/https survive; everything else returns null.
 *
 * This is NOT redundant with main's `setWindowOpenHandler` allowlist: that only
 * sees navigations that reach the browser process, and an in-page
 * `javascript:`/`data:` href is handled by Chromium in the renderer without ever
 * getting there. This is the renderer half of that defense, and the only one
 * that covers those schemes.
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
  return parsed.href;
}

const ACCENT_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

/**
 * Validate an untrusted accent color: must be '' (unset → auto-assigned color) or
 * a `#rrggbb` hex string, else ''. Used by the signaling server on intake and by
 * the renderer before binding it into a CSS custom property.
 */
export function sanitizeAccentColor(value: unknown): string {
  if (typeof value !== 'string' || value === '') return '';
  return ACCENT_COLOR_RE.test(value) ? value.toLowerCase() : '';
}

/** Max length of a transferred file's display name (relayed space-wide). */
export const MAX_FILE_NAME_LEN = 160;
/** Ceiling on a declared file-transfer size — an anti-nonsense bound far above real use (64 GiB). */
export const MAX_FILE_SIZE_BYTES = 64 * 1024 ** 3;
/** Max length of a file-cancel reason string. */
export const MAX_FILE_REASON_LEN = 120;

/**
 * Validate a file-offer's untrusted name + size. Returns clamped values, or
 * null to reject the whole message (empty name, or a size that isn't a safe
 * non-negative integer within the cap). Used by the signaling server on intake
 * and by the receiving client for defense in depth.
 */
export function sanitizeFileOfferMeta(name: unknown, size: unknown): { name: string; size: number } | null {
  const safeName = clampString(name, MAX_FILE_NAME_LEN);
  if (!safeName) return null;
  if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0 || size > MAX_FILE_SIZE_BYTES) {
    return null;
  }
  return { name: safeName, size };
}

/** Max files in one multi-file transfer batch. */
export const MAX_BATCH_FILES = 32;

/**
 * Validate a batch offer's untrusted `files` list. Returns the sanitized
 * entries, or null to reject the whole offer: a batch must be 2..MAX_BATCH_FILES
 * entries (a single file uses the plain offer shape) and every entry must pass
 * `sanitizeFileOfferMeta` — one bad entry rejects the batch rather than
 * silently shrinking it.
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

/**
 * Windows-Explorer-style collision suffix: "clip.mp4" + 2 → "clip (2).mp4".
 * Splits at the LAST dot; extension-less names and leading-dot names append
 * instead. Callers loop n = 2, 3, … until the name is free.
 */
export function suffixedFileName(name: string, n: number): string {
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return `${name} (${n})`;
  return `${name.slice(0, dot)} (${n})${name.slice(dot)}`;
}

// Reserved punctuation + control chars Windows filenames can't contain.
// eslint-disable-next-line no-control-regex -- stripping control chars is the point
const UNSAFE_FILENAME_CHARS_RE = /[\\/:*?"<>|\u0000-\u001f]/g;
const WINDOWS_RESERVED_BASENAME_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/**
 * Make an untrusted filename safe to use as a Save-dialog defaultPath basename
 * on Windows: strip path separators, reserved punctuation, and control chars;
 * trim leading/trailing dots and spaces; prefix reserved device names
 * (CON, PRN, AUX, NUL, COM1-9, LPT1-9). '' collapses to 'download'. The native
 * Save dialog remains the final guard — this only shapes the suggestion.
 */
export function sanitizeSaveFileName(value: unknown): string {
  let name = clampString(value, MAX_FILE_NAME_LEN).replace(UNSAFE_FILENAME_CHARS_RE, '_');
  name = name.replace(/^[. ]+/, '').replace(/[. ]+$/, '');
  if (!name) return 'download';
  const base = name.split('.')[0] ?? '';
  return WINDOWS_RESERVED_BASENAME_RE.test(base) ? `_${name}` : name;
}

/** Cap on a Space's ban list — an anti-nonsense bound for an 8-person hangout app. */
export const MAX_BANNED_USERS = 200;

/**
 * Validate an untrusted ban-list seed (`seed-moderation`): must be an array of
 * `{userId, displayName}`-shaped entries. Clamps both fields, drops entries with
 * an empty userId, de-duplicates by userId (first wins), and caps the list.
 * Reject-only beyond that — never throws.
 */
export function sanitizeBannedUsers(value: unknown): { userId: string; displayName: string }[] {
  if (!Array.isArray(value)) return [];
  const out: { userId: string; displayName: string }[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (out.length >= MAX_BANNED_USERS) break;
    if (!entry || typeof entry !== 'object') continue;
    const userId = clampString((entry as { userId?: unknown }).userId, MAX_ID_LEN);
    if (!userId || seen.has(userId)) continue;
    seen.add(userId);
    out.push({
      userId,
      displayName: clampString((entry as { displayName?: unknown }).displayName, MAX_DISPLAY_NAME_LEN),
    });
  }
  return out;
}

/**
 * Cap on a Space's backup signaling servers. Deliberately small: the client
 * walks the whole list on every reconnect burst, so a long list is a long stall
 * before reaching a working host, and no real deployment needs more than a
 * couple of alternates.
 */
export const MAX_SPACE_FALLBACKS = 4;

/** Longest accepted signaling URL. Generous for a host + port + path. */
export const MAX_SIGNALING_URL_LEN = 256;

/**
 * Validate an untrusted backup-server list (`set-space-fallbacks`,
 * `seed-moderation`).
 *
 * Every entry is re-normalized through `normalizeEndpoint`, which enforces the
 * ws:/wss: scheme allowlist. That check is the load-bearing one: these URLs
 * are broadcast to every member and handed straight to a WebSocket constructor,
 * and a Space may point at ANY signaling server, so an unvalidated entry here
 * would be an owner (or anyone spoofing one) choosing what every member's
 * client connects to. Drops unusable entries, de-duplicates, and caps the list.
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

const SOUNDBOARD_HASH_RE = /^[0-9a-f]{64}$/;

/**
 * Validate an untrusted soundboard clip hash: must be a lowercase 64-char hex
 * SHA-256 digest. Used wherever a hash is turned into a cache filename (main
 * process IPC) or a signaling field, so a malformed value can never reach a
 * filesystem path (path-traversal defense) or a wire message.
 */
export function sanitizeSoundboardHash(value: unknown): string | null {
  return typeof value === 'string' && SOUNDBOARD_HASH_RE.test(value) ? value : null;
}

/** Max length of a soundboard clip's display name (relayed space-wide). */
export const MAX_SOUNDBOARD_CLIP_NAME_LEN = 80;
/** Max length of a soundboard category's display name/label (relayed space-wide via SoundboardClipMeta.category). */
export const MAX_SOUNDBOARD_CATEGORY_NAME_LEN = 40;
/**
 * Cap on one peer's advertised custom-clip library — the true "active
 * clips" limit, not slack above it: a compliant client only ever advertises
 * clips from its shared categories, which it independently caps at this
 * same number (see @chickadee/shared's canShareCategory). Replaces the old
 * MAX_SOUNDBOARD_CLIPS=200 anti-nonsense bound now that sharing is
 * meaningfully capped client-side. 25 fills the trigger popover's 5-column
 * grid exactly (5 rows), and is also SOUNDBOARD_POSITION_COUNT — the number of
 * bindable trigger positions — since a position IS an index into this list.
 */
export const MAX_ACTIVE_SOUNDBOARD_CLIPS = 25;
/** Cap on distinct shared-category labels in one advertised manifest. */
export const MAX_SHARED_SOUNDBOARD_CATEGORIES = 2;
/** Ceiling on a clip's declared duration — the 10s ingest trim (MAX_CLIP_DURATION_S) plus generous slack. */
export const MAX_SOUNDBOARD_DURATION_MS = 10_500;
/**
 * Ceiling on a clip's declared byte size. Current ingest is 96kbps mono, so
 * the 10.5s worst case is ~126KB (it was ~66KB while the trim was 5s).
 * Deliberately NOT tightened to match: clips ingested before the mono switch
 * are 128kbps stereo and peers on older builds still advertise them, so a snug
 * cap would make sanitizeSoundboardClipMeta silently drop legitimate clips.
 * 256KB still clears every combination of the two axes — the longest legacy
 * clip is 5s stereo (~88KB), since the old trim bounded it — and the generous
 * headroom is what keeps that cross-version case working. Re-check this
 * arithmetic if the duration cap or the bitrate moves again.
 */
export const MAX_SOUNDBOARD_CLIP_SIZE_BYTES = 256 * 1024;

/**
 * Validate an untrusted soundboard clip icon name against the allowlist.
 * Returns undefined (never null/'') for anything unrecognized, so callers can
 * spread the result conditionally and leave the key ABSENT — an unknown icon
 * must never turn into a stored empty string.
 *
 * The length check runs before the set lookup so a megabyte string is refused
 * without being hashed.
 */
export function sanitizeSoundboardIcon(value: unknown): SoundboardIconName | undefined {
  if (typeof value !== 'string' || value.length > MAX_SOUNDBOARD_ICON_NAME_LEN) return undefined;
  return SOUNDBOARD_ICON_NAME_SET.has(value) ? (value as SoundboardIconName) : undefined;
}

/**
 * Validate one untrusted soundboard clip manifest entry. Returns the
 * sanitized `SoundboardClipMeta`, or null to drop just this entry (unlike a
 * file-offer batch, a manifest is an additive/resilient list, not a one-shot
 * transactional offer, so one bad entry doesn't reject the rest).
 *
 * `icon` is the one field that is STRIPPED rather than rejected on: an
 * unrecognized name just means a newer peer picked an icon this build doesn't
 * know, and losing their whole clip over a cosmetic field would be absurd.
 */
export function sanitizeSoundboardClipMeta(value: unknown): SoundboardClipMeta | null {
  if (!value || typeof value !== 'object') return null;
  const hash = sanitizeSoundboardHash((value as { hash?: unknown }).hash);
  if (!hash) return null;
  const name = clampString((value as { name?: unknown }).name, MAX_SOUNDBOARD_CLIP_NAME_LEN);
  if (!name) return null;
  const category = clampString((value as { category?: unknown }).category, MAX_SOUNDBOARD_CATEGORY_NAME_LEN);
  if (!category) return null;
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
  const meta: SoundboardClipMeta = { hash, name, durationMs, sizeBytes, category };
  return icon ? { ...meta, icon } : meta;
}

/**
 * Validate an untrusted soundboard manifest (`soundboard-manifest-state`):
 * drops malformed entries, de-duplicates by hash (first wins), and enforces
 * TWO independent caps — at most MAX_ACTIVE_SOUNDBOARD_CLIPS entries total,
 * and at most MAX_SHARED_SOUNDBOARD_CATEGORIES distinct `category` labels
 * among them. A compliant client never exceeds either (see
 * @chickadee/shared's canShareCategory), so this is defense-in-depth against
 * a stale/malicious sender, not a limit real clients are expected to hit.
 */
export function sanitizeSoundboardClips(value: unknown): SoundboardClipMeta[] {
  if (!Array.isArray(value)) return [];
  const out: SoundboardClipMeta[] = [];
  const seenHashes = new Set<string>();
  const seenCategories = new Set<string>();
  for (const entry of value) {
    if (out.length >= MAX_ACTIVE_SOUNDBOARD_CLIPS) break;
    const meta = sanitizeSoundboardClipMeta(entry);
    if (!meta || seenHashes.has(meta.hash)) continue;
    if (!seenCategories.has(meta.category) && seenCategories.size >= MAX_SHARED_SOUNDBOARD_CATEGORIES) continue;
    seenHashes.add(meta.hash);
    seenCategories.add(meta.category);
    out.push(meta);
  }
  return out;
}

/** Max hashes in one soundboard-fetch-request — mirrors MAX_BATCH_FILES. */
export const MAX_SOUNDBOARD_FETCH_HASHES = 32;

/**
 * Validate an untrusted soundboard-fetch-request hash list: drops malformed
 * entries, de-duplicates, and caps the list. Reject-only beyond that — never
 * throws, and (like the manifest) never rejects the whole request over one bad hash.
 */
export function sanitizeSoundboardFetchHashes(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (out.length >= MAX_SOUNDBOARD_FETCH_HASHES) break;
    const hash = sanitizeSoundboardHash(entry);
    if (!hash || seen.has(hash)) continue;
    seen.add(hash);
    out.push(hash);
  }
  return out;
}

/** The valid soundboard clip sources. */
export const SOUNDBOARD_TRIGGER_SOURCES = ['preset', 'custom'] as const;
export type SoundboardTriggerSource = (typeof SOUNDBOARD_TRIGGER_SOURCES)[number];

/** Narrow an untrusted value to a SoundboardTriggerSource, or null if invalid. */
export function sanitizeSoundboardTriggerSource(value: unknown): SoundboardTriggerSource | null {
  return SOUNDBOARD_TRIGGER_SOURCES.includes(value as SoundboardTriggerSource)
    ? (value as SoundboardTriggerSource)
    : null;
}

/**
 * Narrow an untrusted value to a CustomSfxSlot, or null if invalid. Used by
 * main's custom-SFX IPC handlers before the value ever touches a filesystem
 * path (path-traversal defense, same role as sanitizeSoundboardHash).
 */
export function sanitizeCustomSfxSlot(value: unknown): CustomSfxSlot | null {
  return CUSTOM_SFX_SLOTS.includes(value as CustomSfxSlot) ? (value as CustomSfxSlot) : null;
}

/**
 * Max length of a per-space identity token. Clients mint a `crypto.randomUUID()`
 * (36 chars); the cap is generous headroom, not a format assertion.
 */
export const MAX_IDENTITY_TOKEN_LEN = 128;

/** Minimum token length worth binding — anything shorter is guessable, so it's treated as absent. */
const MIN_IDENTITY_TOKEN_LEN = 16;

/**
 * Validate an untrusted per-space identity token (the `join` field that binds a
 * client-asserted `userId` to the client that first claimed it). Returns the
 * token, or null if absent/too short to be a real secret.
 *
 * Deliberately format-agnostic beyond a length band: the token is an opaque
 * bearer secret compared for equality, never parsed, so pinning it to UUID
 * shape would only make it harder to rotate the client-side generator later.
 * The floor matters though — a 1-char "token" would be trivially brute-forced
 * and is better rejected outright than bound.
 */
export function sanitizeIdentityToken(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const token = value.trim();
  if (token.length < MIN_IDENTITY_TOKEN_LEN || token.length > MAX_IDENTITY_TOKEN_LEN) return null;
  return token;
}

/** The valid presence statuses. */
export const PRESENCE_STATUSES = ['online', 'idle', 'dnd'] as const;
export type PresenceStatus = (typeof PRESENCE_STATUSES)[number];

/** Narrow an untrusted value to a PresenceStatus, defaulting to 'online'. */
export function sanitizeStatus(value: unknown): PresenceStatus {
  return PRESENCE_STATUSES.includes(value as PresenceStatus) ? (value as PresenceStatus) : 'online';
}

/**
 * A user-set custom status line: an optional emoji plus optional text, at least
 * one of the two present. `null` is the whole "no status" state — both halves
 * are always real strings, with '' meaning that half is unset.
 */
export interface CustomStatus {
  /** A single emoji grapheme, or '' when the status is text-only. */
  emoji: string;
  /** Short free text, or '' when the status is emoji-only. */
  text: string;
}

/**
 * Max length of a custom status, in GRAPHEMES (not code units — see
 * `clampGraphemes`). 60 fits a default-width sidebar row without truncating
 * while staying honest about being one short line; Discord's 128 would clip in
 * every layout we have.
 */
export const MAX_CUSTOM_STATUS_LEN = 60;

/**
 * Validate an untrusted custom status. Returns the sanitized value, or null
 * when nothing survives (which is also how a client clears its status).
 *
 * `emoji` is STRIPPED rather than rejected on, the same rule as
 * `sanitizeSoundboardIcon`: a newer peer picking a glyph this build can't
 * validate should cost them the glyph, not their whole status line.
 *
 * Re-run client-side before rendering, and not redundantly so — a Space may
 * point at ANY signaling URL (Advanced connection settings), so "the server
 * sanitized it" is never an invariant the renderer can rely on. Same rule
 * already documented for avatars and accent colors.
 */
export function sanitizeCustomStatus(value: unknown): CustomStatus | null {
  if (!value || typeof value !== 'object') return null;
  const text = clampGraphemes((value as { text?: unknown }).text, MAX_CUSTOM_STATUS_LEN);
  const rawEmoji = (value as { emoji?: unknown }).emoji;
  // Length-guard before segmenting so a megabyte string is refused, not parsed.
  const emoji =
    typeof rawEmoji === 'string' && rawEmoji.length <= 64 && isSingleEmoji(rawEmoji.trim())
      ? rawEmoji.trim()
      : '';
  if (!text && !emoji) return null;
  return { emoji, text };
}
