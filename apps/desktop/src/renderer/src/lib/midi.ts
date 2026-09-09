/**
 * Pure MIDI message parsing for the app's pad and pedal bindings.
 *
 * Scope is deliberately narrow: note messages only, any channel, velocity read
 * solely to tell a press from a release. Channel routing and velocity curves
 * would be configuration surface with nothing behind it.
 */

const NOTE_ON = 0x90;
const NOTE_OFF = 0x80;
const STATUS_MASK = 0xf0;

export interface MidiNoteEvent {
  note: number;
  type: 'press' | 'release';
}

/**
 * A key/pad press or release, or null for anything that isn't a note message.
 *
 * The load-bearing case is note-on with velocity 0. Many controllers —
 * Launchpads included — never send note-off, and instead send note-on with zero
 * velocity as the release, because it lets them use MIDI running status. Read it
 * as a press and every pad tap fires twice: once down, once up.
 *
 * Releases are reported rather than dropped because hold-mode bindings need the
 * up edge — a foot pedal held for push-to-talk is the whole point. Callers bound
 * to toggle-only actions ignore them.
 */
export function parseMidiMessage(data: ArrayLike<number> | undefined | null): MidiNoteEvent | null {
  if (!data || data.length < 3) return null;
  const status = data[0] & STATUS_MASK;
  if (status !== NOTE_ON && status !== NOTE_OFF) return null;
  const note = data[1];
  if (!Number.isInteger(note) || note < 0 || note > 127) return null;
  const released = status === NOTE_OFF || data[2] === 0;
  return { note, type: released ? 'release' : 'press' };
}
