import { readMidiLearn, subscribeMidiLearn, type MidiLearnState } from '../lib/midiLearn';
import { useSlice } from './useSlice';

/** One slice of the MIDI learn state, for render. */
export function useMidiLearn<T>(select: (state: MidiLearnState) => T, isEqual?: (a: T, b: T) => boolean): T {
  return useSlice(subscribeMidiLearn, readMidiLearn, select, isEqual);
}
