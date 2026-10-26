import { useMemo } from 'react';

import {
  type KeybindSettingKey,
  collectKeybindEntries,
  findKeybindConflicts,
} from '../lib/keybindConflicts';
import { isBindingLive } from '../lib/keyBindings';
import { normalizeHotkeys } from '../lib/soundboardPositions';
import { useSetting } from './useSetting';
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
  const [pushToTalkKey] = useSetting('pushToTalkKey');
  const [muteKey] = useSetting('muteKey');
  const [deafenKey] = useSetting('deafenKey');
  const [cameraKey] = useSetting('cameraKey');
  const [screenShareKey] = useSetting('screenShareKey');
  const [chatPanelKey] = useSetting('chatPanelKey');
  const [soundboardPanelKey] = useSetting('soundboardPanelKey');
  const [soundboardStopKey] = useSetting('soundboardStopKey');
  const [soundboardMuteKey] = useSetting('soundboardMuteKey');
  const [ttsToggleKey] = useSetting('ttsToggleKey');
  const [ttsStopKey] = useSetting('ttsStopKey');
  const [leaveRoomKey] = useSetting('leaveRoomKey');
  const [compactModeKey] = useSetting('compactModeKey');
  const [dndKey] = useSetting('dndKey');
  const [soundboardHotkeys] = useSetting('soundboardHotkeys');
  const [soundboardGroupHotkeys] = useSetting('soundboardGroupHotkeys');
  const [chatEnabled] = useSetting('chatEnabled');
  const [soundboardEnabled] = useSetting('soundboardEnabled');
  const [soundboardCustomEnabled] = useSetting('soundboardCustomEnabled');

  const conflicts = useMemo(
    () =>
      findKeybindConflicts(
        collectKeybindEntries(
          {
            pushToTalkKey,
            muteKey,
            deafenKey,
            cameraKey,
            screenShareKey,
            chatPanelKey,
            soundboardPanelKey,
            soundboardStopKey,
            soundboardMuteKey,
            ttsToggleKey,
            ttsStopKey,
            leaveRoomKey,
            compactModeKey,
            dndKey,
          },
          normalizeHotkeys(soundboardHotkeys),
          soundboardGroupHotkeys,
          groups,
        ).filter((entry) => isBindingLive(entry.id, { chatEnabled, soundboardEnabled, soundboardCustomEnabled })),
      ),
    [
      pushToTalkKey, muteKey, deafenKey, cameraKey, screenShareKey,
      chatPanelKey, soundboardPanelKey, soundboardStopKey, soundboardMuteKey, ttsToggleKey, ttsStopKey,
      leaveRoomKey, compactModeKey, dndKey,
      soundboardHotkeys, soundboardGroupHotkeys, groups, chatEnabled, soundboardEnabled, soundboardCustomEnabled,
    ],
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
