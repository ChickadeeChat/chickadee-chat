import { useMemo } from 'react';
import {
  normalizeGroupHotkeys,
  normalizeGroupMidiNotes,
  normalizeHotkeys,
  normalizeMidiNotes,
} from '../lib/soundboardPositions';
import { useSetting } from './useSetting';

/**
 * The soundboard's four binding lists, normalized once for every reader. The
 * position lists are positional (index N fires the Nth active clip) and stored
 * as `[]` by default, so a reader mapping over the raw value would silently drop
 * a write to any position past its end. Each list keeps its identity until that
 * list is written, which App's binding and MIDI memos depend on.
 */
export function useSoundboardBindings() {
  const [rawHotkeys, setHotkeys] = useSetting('soundboardHotkeys');
  const [rawMidiNotes, setMidiNotes] = useSetting('soundboardMidiNotes');
  const [rawGroupHotkeys, setGroupHotkeys] = useSetting('soundboardGroupHotkeys');
  const [rawGroupMidiNotes, setGroupMidiNotes] = useSetting('soundboardGroupMidiNotes');
  return {
    hotkeys: useMemo(() => normalizeHotkeys(rawHotkeys), [rawHotkeys]),
    midiNotes: useMemo(() => normalizeMidiNotes(rawMidiNotes), [rawMidiNotes]),
    groupHotkeys: useMemo(() => normalizeGroupHotkeys(rawGroupHotkeys), [rawGroupHotkeys]),
    groupMidiNotes: useMemo(() => normalizeGroupMidiNotes(rawGroupMidiNotes), [rawGroupMidiNotes]),
    setHotkeys,
    setMidiNotes,
    setGroupHotkeys,
    setGroupMidiNotes,
  };
}
