import { useSyncExternalStore } from 'react';
import { readMidiLearn, subscribeMidiLearn, type MidiLearnState } from '../lib/midiLearn';

/** One slice of the MIDI learn state, for render; `select` returns a primitive. */
export function useMidiLearn<T>(select: (state: MidiLearnState) => T): T {
  return useSyncExternalStore(subscribeMidiLearn, () => select(readMidiLearn()));
}
