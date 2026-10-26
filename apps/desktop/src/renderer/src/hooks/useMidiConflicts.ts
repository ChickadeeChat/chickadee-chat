import { useMemo } from 'react';

import { collectMidiEntries, findKeybindConflicts } from '../lib/keybindConflicts';
import { isBindingLive } from '../lib/keyBindings';
import { normalizeKeybindMidiNotes } from '../lib/midiBindings';
import { normalizeGroupMidiNotes, normalizeMidiNotes } from '../lib/soundboardPositions';
import { useSetting } from './useSetting';
import { useSoundboardLibrary } from './useSoundboardLibrary';

/**
 * The MIDI twin of `useKeybindConflicts`, kept separate rather than folded into
 * it because one binding can collide on its key and its note independently, and
 * a single lookup could only report one of them.
 *
 * Reads the settings, and the soundboard groups from the library, rather than
 * being threaded down, so every editor of the same note sees the same answer.
 */
export function useMidiConflicts(): (id: string) => string | undefined {
  const { groups } = useSoundboardLibrary();
  const [keybindMidiNotes] = useSetting('keybindMidiNotes');
  const [soundboardMidiNotes] = useSetting('soundboardMidiNotes');
  const [soundboardGroupMidiNotes] = useSetting('soundboardGroupMidiNotes');
  const [chatEnabled] = useSetting('chatEnabled');
  const [soundboardEnabled] = useSetting('soundboardEnabled');
  const [soundboardCustomEnabled] = useSetting('soundboardCustomEnabled');

  const conflicts = useMemo(
    () =>
      findKeybindConflicts(
        collectMidiEntries(
          normalizeKeybindMidiNotes(keybindMidiNotes),
          normalizeMidiNotes(soundboardMidiNotes),
          normalizeGroupMidiNotes(soundboardGroupMidiNotes),
          groups,
        ).filter((entry) => isBindingLive(entry.id, { chatEnabled, soundboardEnabled, soundboardCustomEnabled })),
        { singleWinner: true },
      ),
    [keybindMidiNotes, soundboardMidiNotes, soundboardGroupMidiNotes, groups, chatEnabled, soundboardEnabled, soundboardCustomEnabled],
  );

  return (id) => {
    const conflict = conflicts.get(id);
    if (!conflict) return undefined;
    const names = conflict.others.join(', ');
    return conflict.kind === 'shadowed'
      ? `Never fires: ${names} already uses this note`
      : `Also on this note: ${names}, which never fires`;
  };
}
