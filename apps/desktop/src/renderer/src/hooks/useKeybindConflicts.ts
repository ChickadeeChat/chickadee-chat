import { useMemo } from 'react';

import {
  KEYBIND_SETTING_KEYS,
  type KeybindSettingKey,
  collectKeybindEntries,
  findKeybindConflicts,
} from '../lib/keybindConflicts';
import { isBindingLive } from '../lib/keyBindings';
import { useSetting } from './useSetting';
import { useSoundboardBindings } from './useSoundboardBindings';
import { useSoundboardLibrary } from './useSoundboardLibrary';

/**
 * One view of every live binding in the app, so an editor can say what else already
 * claims the key it is about to take. Most of the settings have two editors
 * each and the soundboard positions have two more, but they all write the same
 * keys, so this reads the keys, and the soundboard groups from the library,
 * rather than being threaded down, and every editor sees the same answer.
 * `useMidiConflicts` is its twin for notes.
 */
export function useKeybindConflicts(): (id: KeybindSettingKey | string) => string | undefined {
  const { groups } = useSoundboardLibrary();
  // A constant list, so these run in the same order every render.
  const keys = Object.fromEntries(KEYBIND_SETTING_KEYS.map((key) => [key, useSetting(key)[0]])) as Record<KeybindSettingKey, string>;
  const { hotkeys, groupHotkeys } = useSoundboardBindings();
  const [chatEnabled] = useSetting('chatEnabled');
  const [soundboardEnabled] = useSetting('soundboardEnabled');
  const [soundboardCustomEnabled] = useSetting('soundboardCustomEnabled');

  const conflicts = useMemo(
    () =>
      findKeybindConflicts(
        collectKeybindEntries(keys, hotkeys, groupHotkeys, groups).filter((entry) =>
          isBindingLive(entry.id, { chatEnabled, soundboardEnabled, soundboardCustomEnabled }),
        ),
      ),
    [...Object.values(keys), hotkeys, groupHotkeys, groups, chatEnabled, soundboardEnabled, soundboardCustomEnabled],
  );

  return (id) => {
    const conflict = conflicts.get(id);
    if (!conflict) return undefined;
    const names = conflict.others.join(', ');
    return conflict.kind === 'shadowed'
      ? `Never fires: ${names} already uses this key`
      : `Also bound to ${names}`;
  };
}
