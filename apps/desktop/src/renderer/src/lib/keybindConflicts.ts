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
 * later of two soundboard POSITIONS never fires at all — `resolveKeyBindings`
 * dedupes first-wins before the bindings ever reach main, so the second one is
 * dead rather than merely noisy. Only position-vs-position is shadowed; a
 * position colliding with an action still registers, and both fire.
 */

/** The nine single-binding settings. Soundboard positions are keyed separately. */
export type KeybindSettingKey =
  | 'pushToTalkKey'
  | 'muteKey'
  | 'deafenKey'
  | 'cameraKey'
  | 'screenShareKey'
  | 'chatPanelKey'
  | 'soundboardPanelKey'
  | 'ttsToggleKey'
  | 'ttsStopKey'
  | 'leaveRoomKey'
  | 'compactModeKey';

/** Named once here so every editor reports a collision by the same name. */
export const KEYBIND_LABELS: Record<KeybindSettingKey, string> = {
  pushToTalkKey: 'Push-to-talk',
  muteKey: 'Mute',
  deafenKey: 'Deafen',
  cameraKey: 'Camera',
  screenShareKey: 'Screen share',
  chatPanelKey: 'Chat panel',
  soundboardPanelKey: 'Soundboard panel',
  ttsToggleKey: 'TTS toggle',
  ttsStopKey: 'TTS stop',
  leaveRoomKey: 'Leave room',
  compactModeKey: 'Compact mode',
};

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

export type ConflictKind = 'both-fire' | 'shadowed';

export interface KeybindConflict {
  kind: ConflictKind;
  /** Other claimants; for `shadowed`, the one position or group that wins the key. */
  others: string[];
}

export interface KeybindEntry {
  /** A `KeybindSettingKey`, `positionId(n)`, or `groupId(id)`. */
  id: string;
  label: string;
  /** '' is unbound and never collides. */
  accelerator: string;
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
    entries.push({
      id: positionId(position),
      label: `Soundboard position ${position + 1}`,
      accelerator,
    });
  });
  if (groupHotkeys) {
    const groupNameById = new Map((groups ?? []).map((g) => [g.id, g.name]));
    const ids = groups ? groups.map((g) => g.id) : Object.keys(groupHotkeys);
    for (const id of ids) {
      const accelerator = groupHotkeys[id];
      if (accelerator !== undefined) {
        const name = groupNameById.get(id);
        entries.push({
          id: groupId(id),
          label: name ? `Group "${name}"` : 'Soundboard group',
          accelerator,
        });
      }
    }
  }
  return entries;
}

/** id → what else claims that id's accelerator, and what that costs. */
export function findKeybindConflicts(entries: readonly KeybindEntry[]): Map<string, KeybindConflict> {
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
