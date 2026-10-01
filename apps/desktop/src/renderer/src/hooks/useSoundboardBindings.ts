import { useMemo } from 'react';
import {
  normalizeGroupHotkeys,
  normalizeGroupMidiNotes,
  normalizeHotkeys,
  normalizeMidiNotes,
} from '../lib/soundboardPositions';
import { readSetting, writeSetting } from '../lib/settings';
import { useSetting } from './useSetting';

// One binding at a time, over the list as stored when called.
const setKeyAt = (position: number, key: string): void =>
  writeSetting('soundboardHotkeys', normalizeHotkeys(readSetting('soundboardHotkeys')).map((k, i) => (i === position ? key : k)));
export const setNoteAt = (position: number, note: number | null): void =>
  writeSetting('soundboardMidiNotes', normalizeMidiNotes(readSetting('soundboardMidiNotes')).map((n, i) => (i === position ? note : n)));
const setGroupKey = (groupId: string, key: string): void =>
  writeSetting('soundboardGroupHotkeys', { ...normalizeGroupHotkeys(readSetting('soundboardGroupHotkeys')), [groupId]: key });
export const setGroupNote = (groupId: string, note: number | null): void =>
  writeSetting('soundboardGroupMidiNotes', { ...normalizeGroupMidiNotes(readSetting('soundboardGroupMidiNotes')), [groupId]: note });

/**
 * The soundboard's four binding lists, normalized once for every reader, and
 * their writers. The position lists are positional (index N fires the Nth active
 * clip) and stored as `[]` by default, so reading or writing the raw value would
 * silently drop a position past its end. Each list keeps its identity until that
 * list is written, which App's binding and MIDI memos depend on.
 */
export function useSoundboardBindings() {
  const [rawHotkeys] = useSetting('soundboardHotkeys');
  const [rawMidiNotes] = useSetting('soundboardMidiNotes');
  const [rawGroupHotkeys] = useSetting('soundboardGroupHotkeys');
  const [rawGroupMidiNotes] = useSetting('soundboardGroupMidiNotes');
  return {
    hotkeys: useMemo(() => normalizeHotkeys(rawHotkeys), [rawHotkeys]),
    midiNotes: useMemo(() => normalizeMidiNotes(rawMidiNotes), [rawMidiNotes]),
    groupHotkeys: useMemo(() => normalizeGroupHotkeys(rawGroupHotkeys), [rawGroupHotkeys]),
    groupMidiNotes: useMemo(() => normalizeGroupMidiNotes(rawGroupMidiNotes), [rawGroupMidiNotes]),
    setKeyAt,
    setNoteAt,
    setGroupKey,
    setGroupNote,
  };
}

export type SoundboardBindings = ReturnType<typeof useSoundboardBindings>;
