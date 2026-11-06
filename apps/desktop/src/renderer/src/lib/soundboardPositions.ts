import { MAX_ACTIVE_SOUNDBOARD_CLIPS, sanitizeAccentColor } from '@chickadee/shared';

/**
 * Pure decisions for the soundboard's POSITIONAL model, what each of the 25
 * board positions triggers, and (in position-colour mode) what colour it wears.
 *
 * A binding names a position, not a clip. Position N triggers the Nth active
 * clip in display order (see `activeClips`' ordering contract), so activating
 * or deactivating clips re-points the same keys and pads at a whole new set of
 * sounds with no rebinding: exactly how a hardware launchpad behaves.
 *
 * That choice is why nothing here persists or resolves clip references: there
 * is no such thing as a binding going stale, no "this hotkey points at a clip
 * you deleted", and, importantly for the main process, registration depends
 * only on the keys, never on the library. Adding a clip, renaming a group or
 * reordering anything changes nothing about what is registered.
 */

/** One position per active clip slot. Bindings beyond the number of active clips are simply inert. */
export const SOUNDBOARD_POSITION_COUNT = MAX_ACTIVE_SOUNDBOARD_CLIPS;

/** Coerce a persisted value into exactly SOUNDBOARD_POSITION_COUNT accelerators; `''` means unbound. */
export function normalizeHotkeys(raw: unknown, count: number = SOUNDBOARD_POSITION_COUNT): string[] {
  const list = Array.isArray(raw) ? raw : [];
  return Array.from({ length: count }, (_, i) => (typeof list[i] === 'string' ? (list[i] as string) : ''));
}

/**
 * Coerce a persisted value into exactly SOUNDBOARD_POSITION_COUNT colours; `''`
 * means uncoloured. `sanitizeAccentColor` collapses anything invalid to `''`,
 * so a hand-edited settings.json can never put an arbitrary string into a
 * `style` attribute or onto the wire.
 */
export function normalizePositionColors(raw: unknown, count: number = SOUNDBOARD_POSITION_COUNT): string[] {
  const list = Array.isArray(raw) ? raw : [];
  return Array.from({ length: count }, (_, i) => sanitizeAccentColor(list[i]));
}

/** Coerce a raw value into a valid MIDI note number (0–127) or null. */
export function normalizeMidiNote(raw: unknown): number | null {
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 && raw <= 127 ? raw : null;
}

/** Coerce a persisted value into exactly SOUNDBOARD_POSITION_COUNT MIDI notes; `null` means unbound. */
export function normalizeMidiNotes(raw: unknown, count: number = SOUNDBOARD_POSITION_COUNT): (number | null)[] {
  const list = Array.isArray(raw) ? raw : [];
  return Array.from({ length: count }, (_, i) => normalizeMidiNote(list[i]));
}

/**
 * Position N is the Nth active clip: the one definition of which position a clip holds.
 * Derived on every read, so it follows reordering and group activation and no binding
 * goes stale. Clips past the last position hold none.
 */
export function positionsByHash(
  clips: readonly { hash: string }[],
  count: number = SOUNDBOARD_POSITION_COUNT,
): Map<string, number> {
  return new Map(clips.slice(0, count).map((clip, position) => [clip.hash, position]));
}

/** The bound keys alone, keyed by clip hash: "no position" and "position with no key" are the same nothing. */
export function positionKeysByHash(
  clips: readonly { hash: string }[],
  keys: readonly string[],
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [hash, position] of positionsByHash(clips)) {
    if (keys[position]) out[hash] = keys[position];
  }
  return out;
}

export interface PositionKeyBinding {
  /** Index into the active-clip list. */
  position: number;
  key: string;
}

/**
 * The bindings to actually register: bound positions only, deduped by key with
 * the FIRST position winning.
 *
 * The dedupe is not cosmetic. `isHeld` (the flag that stops the keyboard hook and
 * before-input paths double-firing) lives per hotkey entry, so two entries
 * sharing one keyCode would each emit and the key would fire two clips.
 */
export function resolveKeyBindings(keys: readonly string[]): PositionKeyBinding[] {
  const out: PositionKeyBinding[] = [];
  const seen = new Set<string>();
  keys.forEach((key, position) => {
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push({ position, key });
  });
  return out;
}

/** Coerce a persisted object into valid groupId -> accelerator strings. */
export function normalizeGroupHotkeys(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'string') out[k] = v;
  }
  return out;
}

/** Coerce a persisted object into valid groupId -> MIDI note numbers (0–127) or null. */
export function normalizeGroupMidiNotes(raw: unknown): Record<string, number | null> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, number | null> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    out[k] = normalizeMidiNote(v);
  }
  return out;
}

export interface GroupKeyBinding {
  id: string;
  key: string;
}

/** Deduped group keybindings to register with main; first group wins duplicate key. */
export function resolveGroupKeyBindings(
  groupHotkeys: Record<string, string>,
  groups?: readonly { id: string }[],
): GroupKeyBinding[] {
  const out: GroupKeyBinding[] = [];
  const seen = new Set<string>();
  const ids = groups ? groups.map((g) => g.id) : Object.keys(groupHotkeys);
  for (const id of ids) {
    const key = groupHotkeys[id];
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({ id, key });
  }
  return out;
}
