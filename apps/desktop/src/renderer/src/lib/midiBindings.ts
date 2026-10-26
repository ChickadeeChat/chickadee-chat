import { KEYBIND_SETTING_KEYS, groupId, positionId } from './keybindConflicts';
import { isBindingLive, type FeatureGates } from './keyBindings';
import { normalizeMidiNote } from './soundboardPositions';

/**
 * One note -> binding-id map for the whole app, over the same id space
 * `keybindConflicts` already defines: a `KeybindSettingKey`, `position:N`, or
 * `group:<id>`.
 *
 * Actions beat groups beat positions, which preserves the precedence the three
 * separate binding families had before they were collapsed into one map (the
 * soundboard panel note outranked groups, groups outranked positions). Within a
 * family the first entry wins, so a duplicate note resolves to exactly one
 * binding rather than firing several.
 */

export interface NoteBindingSources extends FeatureGates {
  keybindNotes: Record<string, number | null>;
  positionNotes: readonly (number | null)[];
  groupNotes: Record<string, number | null>;
  /** Group display order, which decides the winner of a duplicate note. */
  groups?: readonly { id: string }[];
}

export function resolveNoteBindings({
  keybindNotes,
  positionNotes,
  groupNotes,
  groups,
  ...gates
}: NoteBindingSources): Map<number, string> {
  const out = new Map<number, string>();
  const claim = (note: number | null | undefined, id: string): void => {
    // A switched-off binding must not take a note from a live one sharing it.
    if (note === null || note === undefined || !isBindingLive(id, gates)) return;
    if (!out.has(note)) out.set(note, id);
  };

  for (const key of KEYBIND_SETTING_KEYS) claim(keybindNotes[key], key);
  for (const id of groups ? groups.map((g) => g.id) : Object.keys(groupNotes)) {
    claim(groupNotes[id], groupId(id));
  }
  positionNotes.forEach((note, position) => claim(note, positionId(position)));

  return out;
}

/** Coerce a persisted value into keybind setting key -> MIDI note; unknown keys are dropped. */
export function normalizeKeybindMidiNotes(raw: unknown): Record<string, number | null> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const source = raw as Record<string, unknown>;
  const out: Record<string, number | null> = {};
  for (const key of KEYBIND_SETTING_KEYS) {
    if (key in source) out[key] = normalizeMidiNote(source[key]);
  }
  return out;
}
