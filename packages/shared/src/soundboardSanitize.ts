/** Soundboard input bounds + sanitizers, run on both sides of the wire. All pure. */
import { clampName, sanitizeAccentColor, sanitizeContentHash } from './sanitize';
import { CUSTOM_SFX_SLOTS, type CustomSfxSlot } from './sfxSlots';
// Reusing the real wire type keeps the clip-meta field list in ONE place, so
// adding a wire field can't silently miss a sanitizer return literal.
import type { SoundboardClipMeta } from './protocol';
import { MAX_SOUNDBOARD_ICON_NAME_LEN, SOUNDBOARD_ICON_NAME_SET, type SoundboardIconName } from './soundboardIcons';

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
