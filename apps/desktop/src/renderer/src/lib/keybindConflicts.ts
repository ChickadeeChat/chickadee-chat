import type { PersistedSettings } from '@chickadee/shared';

/**
 * Which bindings claim the same key as each other.
 *
 * Two bindings collide only when their accelerators are IDENTICAL. Anything
 * else sharing a base key is resolved rather than ambiguous: main's
 * `selectMatchingHotkeys` prefers the modified bindings when any match and
 * falls back to bare ones otherwise, so `F5` and `Ctrl+F5` coexist by design
 * and reporting them would train the user to ignore the warning. Accelerators
 * are produced in one canonical spelling by `toAccelerator` (Ctrl, Alt, Shift,
 * base), so plain string equality is the whole comparison.
 *
 * A collision means two different things and the warning has to say which,
 * because the consequences differ: two ACTIONS on one key both fire, while the
 * later of two soundboard POSITIONS never fires at all: `resolveKeyBindings`
 * dedupes first-wins before the bindings ever reach main, so the second one is
 * dead rather than merely noisy. Only position-vs-position is shadowed; a
 * position colliding with an action still registers, and both fire.
 *
 * MIDI notes run through the same bucketing under `singleWinner`, where every
 * duplicate past the first is shadowed: see that option.
 */

/**
 * The single-binding settings: every top-level setting named `*Key` is one, so a
 * new one fails the build below until it has a label. Soundboard positions and
 * groups are keyed separately.
 */
export type KeybindSettingKey = Extract<keyof PersistedSettings, `${string}Key`>;

/** Named once here so every editor reports a collision by the same name. */
export const KEYBIND_LABELS: Record<KeybindSettingKey, string> = {
  pushToTalkKey: 'Push-to-talk',
  muteKey: 'Mute',
  deafenKey: 'Deafen',
  cameraKey: 'Camera',
  screenShareKey: 'Screen share',
  watchStageKey: 'Watch stage',
  chatPanelKey: 'Chat panel',
  soundboardPanelKey: 'Soundboard panel',
  soundboardStopKey: 'Stop all sounds',
  soundboardMuteKey: 'Mute soundboard',
  ttsToggleKey: 'TTS toggle',
  ttsStopKey: 'TTS stop',
  speakForMeKey: 'Toggle Speak for me',
  leaveRoomKey: 'Leave room',
  compactModeKey: 'Compact mode',
  dndKey: 'Do Not Disturb',
};

/** Iteration order for anything keyed by action, derived so the two can't drift. */
export const KEYBIND_SETTING_KEYS = Object.keys(KEYBIND_LABELS) as KeybindSettingKey[];

/** Id of a soundboard trigger position, so both of its editors look up the same entry. */
export function positionId(position: number): string {
  return `position:${position}`;
}

function isPositionId(id: string): boolean {
  return id.startsWith('position:');
}

/** Id of a soundboard group, so both of its editors look up the same entry. */
export function groupId(id: string): string {
  return `group:${id}`;
}

function isGroupId(id: string): boolean {
  return id.startsWith('group:');
}

/**
 * Membership tested against a SET, never `id in KEYBIND_LABELS`: that map is an
 * object literal, so `toString` and `constructor` resolve up the prototype chain
 * and would name an "action" whose `toggle` is undefined for the dispatch to
 * call. Same rule, same reason, as `resolveSoundboardIcon`.
 */
const ACTION_IDS = new Set<string>(KEYBIND_SETTING_KEYS);

export type BindingId =
  | { kind: 'action'; key: KeybindSettingKey }
  | { kind: 'position'; position: number }
  | { kind: 'group'; id: string };

/**
 * The decode half of `positionId`/`groupId`, here so both live together: the
 * dispatch reads ids this module mints, and a slice in the caller is how the two
 * drift.
 */
export function parseBindingId(id: string): BindingId | null {
  if (isPositionId(id)) {
    const position = Number(id.slice('position:'.length));
    return Number.isInteger(position) ? { kind: 'position', position } : null;
  }
  if (isGroupId(id)) {
    const groupId = id.slice('group:'.length);
    return groupId ? { kind: 'group', id: groupId } : null;
  }
  return ACTION_IDS.has(id) ? { kind: 'action', key: id as KeybindSettingKey } : null;
}

/** `wins` is the `singleWinner` counterpart of `shadowed`: this one fires, the others don't. */
export type ConflictKind = 'both-fire' | 'shadowed' | 'wins';

export interface KeybindConflict {
  kind: ConflictKind;
  /** Other claimants; for `shadowed`, the one binding that wins the key or note. */
  others: string[];
}

export interface KeybindEntry {
  /** A `KeybindSettingKey`, `positionId(n)`, or `groupId(id)`. */
  id: string;
  label: string;
  /** '' is unbound and never collides. */
  accelerator: string;
}

/** Shared so a MIDI collision names a binding exactly as a key collision does. */
function positionLabel(position: number): string {
  return `Soundboard position ${position + 1}`;
}

function groupLabel(name: string | undefined): string {
  return name ? `Group "${name}"` : 'Soundboard group';
}

export function collectKeybindEntries(
  keys: Record<KeybindSettingKey, string>,
  soundboardHotkeys: readonly string[],
  groupHotkeys?: Record<string, string>,
  groups?: readonly { id: string; name: string }[],
): KeybindEntry[] {
  const entries: KeybindEntry[] = Object.entries(KEYBIND_LABELS).map(([key, label]) => ({
    id: key,
    label,
    accelerator: keys[key as KeybindSettingKey] ?? '',
  }));
  soundboardHotkeys.forEach((accelerator, position) => {
    entries.push({ id: positionId(position), label: positionLabel(position), accelerator });
  });
  if (groupHotkeys) {
    const groupNameById = new Map((groups ?? []).map((g) => [g.id, g.name]));
    const ids = groups ? groups.map((g) => g.id) : Object.keys(groupHotkeys);
    for (const id of ids) {
      const accelerator = groupHotkeys[id];
      if (accelerator !== undefined) {
        entries.push({ id: groupId(id), label: groupLabel(groupNameById.get(id)), accelerator });
      }
    }
  }
  return entries;
}

const noteAccelerator = (note: number | null | undefined): string =>
  note === null || note === undefined ? '' : `note:${note}`;

/**
 * The MIDI half, in the SAME order `resolveNoteBindings` claims notes: actions,
 * then groups, then positions. `singleWinner` reports the first entry in a
 * bucket as the one that fires, so this order is what makes the warning agree
 * with the dispatch.
 */
export function collectMidiEntries(
  keybindNotes: Record<string, number | null>,
  positionNotes: readonly (number | null)[],
  groupNotes: Record<string, number | null>,
  groups?: readonly { id: string; name: string }[],
): KeybindEntry[] {
  const entries: KeybindEntry[] = KEYBIND_SETTING_KEYS.map((key) => ({
    id: key,
    label: KEYBIND_LABELS[key],
    accelerator: noteAccelerator(keybindNotes[key]),
  }));
  const groupNameById = new Map((groups ?? []).map((g) => [g.id, g.name]));
  for (const id of groups ? groups.map((g) => g.id) : Object.keys(groupNotes)) {
    entries.push({
      id: groupId(id),
      label: groupLabel(groupNameById.get(id)),
      accelerator: noteAccelerator(groupNotes[id]),
    });
  }
  positionNotes.forEach((note, position) => {
    entries.push({ id: positionId(position), label: positionLabel(position), accelerator: noteAccelerator(note) });
  });
  return entries;
}

export interface ConflictOptions {
  /**
   * One binding fires and every other in the bucket is dead, rather than the
   * key path's rule where only same-family duplicates shadow. MIDI dispatch is
   * a single `Map<number, id>` lookup, so a duplicate note can only ever reach
   * one binding: reporting the rest as `both-fire` would promise two actions
   * from a pad that drives one.
   */
  singleWinner?: boolean;
}

/** id → what else claims that id's accelerator, and what that costs. */
export function findKeybindConflicts(
  entries: readonly KeybindEntry[],
  { singleWinner = false }: ConflictOptions = {},
): Map<string, KeybindConflict> {
  const byAccelerator = new Map<string, KeybindEntry[]>();
  for (const entry of entries) {
    if (!entry.accelerator) continue;
    const group = byAccelerator.get(entry.accelerator);
    if (group) group.push(entry);
    else byAccelerator.set(entry.accelerator, [entry]);
  }

  const conflicts = new Map<string, KeybindConflict>();
  for (const group of byAccelerator.values()) {
    if (group.length < 2) continue;
    if (singleWinner) {
      const [winner, ...losers] = group;
      conflicts.set(winner.id, { kind: 'wins', others: losers.map((other) => other.label) });
      for (const entry of losers) conflicts.set(entry.id, { kind: 'shadowed', others: [winner.label] });
      continue;
    }
    const positionWinner = group.find((entry) => isPositionId(entry.id));
    const groupWinner = group.find((entry) => isGroupId(entry.id));
    for (const entry of group) {
      const shadowedPosition = positionWinner !== undefined && entry !== positionWinner && isPositionId(entry.id);
      const shadowedGroup = groupWinner !== undefined && entry !== groupWinner && isGroupId(entry.id);
      const shadowed = shadowedPosition || shadowedGroup;
      const winner = shadowedPosition ? positionWinner : groupWinner;
      conflicts.set(entry.id, {
        kind: shadowed ? 'shadowed' : 'both-fire',
        others: shadowed && winner
          ? [winner.label]
          : group.filter((other) => other !== entry).map((other) => other.label),
      });
    }
  }
  return conflicts;
}
