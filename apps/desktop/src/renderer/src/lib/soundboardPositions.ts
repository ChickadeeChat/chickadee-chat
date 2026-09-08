import { MAX_ACTIVE_SOUNDBOARD_CLIPS, sanitizeAccentColor } from '@chickadee/shared';

/**
 * Pure decisions for the soundboard's POSITIONAL model — what each of the 25
 * board positions triggers, and (in position-colour mode) what colour it wears.
 *
 * A binding names a position, not a clip. Position N triggers the Nth active
 * clip in display order (see `activeClips`' ordering contract), so activating
 * or deactivating clips re-points the same keys and pads at a whole new set of
 * sounds with no rebinding — exactly how a hardware launchpad behaves.
 *
 * That choice is why nothing here persists or resolves clip references: there
 * is no such thing as a binding going stale, no "this hotkey points at a clip
 * you deleted", and — importantly for the main process — registration depends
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

export interface ClipPositionBinding {
  /** Index into the active-clip list — the position this clip currently occupies. */
  position: number;
  /** The accelerator bound to that position; `''` when the position is unbound. */
  key: string;
}

/**
 * The position each clip currently occupies, and the key bound to it.
 *
 * Position N is the Nth active clip, so this is the only place the two models
 * meet: anything keyed by CLIP (the sounds manager's per-row keybind control,
 * the panel's tiles) resolves through here, while everything that REGISTERS a
 * key stays purely positional. Derived on every read rather than stored, so it
 * follows reordering and group activation for free — there is still no such
 * thing as a stale binding.
 *
 * An entry exists for every clip holding a position, bound or not: presence is
 * what tells a caller the clip CAN take a key (an inactive clip has no position
 * to bind), which is a different question from whether one is set. Clips past
 * the last position have neither.
 */
export function positionBindingsByHash(
  clips: readonly { hash: string }[],
  keys: readonly string[],
  count: number = SOUNDBOARD_POSITION_COUNT,
): Record<string, ClipPositionBinding> {
  const out: Record<string, ClipPositionBinding> = {};
  clips.forEach((clip, position) => {
    if (position >= count) return;
    out[clip.hash] = { position, key: keys[position] ?? '' };
  });
  return out;
}

/**
 * The bound keys alone, keyed by clip hash — the view the panel's tiles want,
 * where "no position" and "position with no key" are the same nothing.
 * Built on positionBindingsByHash so the position mapping has one definition.
 */
export function positionKeysByHash(
  clips: readonly { hash: string }[],
  keys: readonly string[],
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [hash, binding] of Object.entries(positionBindingsByHash(clips, keys))) {
    if (binding.key) out[hash] = binding.key;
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
 * The dedupe is not cosmetic. `isHeld` (the flag that stops the uiohook and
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

/**
 * Value signature of what should be registered with the main process — the
 * dependency the registration effect keys on, never the array identity.
 * Mirrors `advertisedManifestKey`'s role in useSoundboardSync: without it every
 * settings write would re-push the whole set and restart the global hook.
 */
export function bindingsSignature(bindings: readonly PositionKeyBinding[], global: boolean): string {
  return `${global ? 'g' : 'f'}|${bindings.map((b) => `${b.position}:${b.key}`).join(',')}`;
}

/**
 * MIDI note -> position, first position winning a duplicate note (same reason
 * as the key dedupe: one pad press must resolve to exactly one clip).
 */
export function resolveMidiBindings(notes: readonly (number | null)[]): Map<number, number> {
  const out = new Map<number, number>();
  notes.forEach((note, position) => {
    if (note === null) return;
    if (!out.has(note)) out.set(note, position);
  });
  return out;
}

/**
 * Whether an element is somewhere the user is typing, so a bare-letter binding
 * shouldn't fire. Takes a plain shape rather than an Element so it stays
 * testable in the node-env vitest setup.
 *
 * Only meaningful on the focused (`before-input-event`) path — when the app is
 * unfocused, `document.activeElement` is the body and this correctly no-ops,
 * which is what makes global triggering still work while gaming.
 */
export function isTextEntryTarget(el: { tagName?: string; isContentEditable?: boolean } | null): boolean {
  if (!el) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName?.toUpperCase();
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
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

export function groupBindingsSignature(bindings: readonly GroupKeyBinding[], global: boolean): string {
  return `${global ? 'g' : 'f'}|${bindings.map((b) => `${b.id}:${b.key}`).join(',')}`;
}

/** MIDI note -> groupId, first group winning a duplicate note. */
export function resolveGroupMidiBindings(
  notes: Record<string, number | null>,
  groups?: readonly { id: string }[],
): Map<number, string> {
  const out = new Map<number, string>();
  const ids = groups ? groups.map((g) => g.id) : Object.keys(notes);
  for (const id of ids) {
    const note = notes[id];
    if (note === null || note === undefined) continue;
    if (!out.has(note)) out.set(note, id);
  }
  return out;
}
