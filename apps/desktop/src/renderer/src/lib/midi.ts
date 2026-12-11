/**
 * Pure MIDI message parsing for the app's pad and pedal bindings.
 *
 * Scope is deliberately narrow: notes drive bindings, any channel, velocity read
 * solely to tell a press from a release. A control change press is reported only
 * so the status line can name a button no binding reads. Channel routing and
 * velocity curves would be configuration surface with nothing behind it.
 */

const NOTE_ON = 0x90;
const NOTE_OFF = 0x80;
const CONTROL_CHANGE = 0xb0;
const STATUS_MASK = 0xf0;

export type MidiEvent = { type: 'press' | 'release'; note: number } | { type: 'control'; controller: number };

/**
 * A key/pad press or release, a control change press, or null for anything else.
 *
 * The load-bearing case is note-on with velocity 0. Many controllers,
 * Launchpads included, never send note-off, and instead send note-on with zero
 * velocity as the release, because it lets them use MIDI running status. Read it
 * as a press and every pad tap fires twice: once down, once up.
 *
 * Releases are reported rather than dropped because hold-mode bindings need the
 * up edge: a foot pedal held for push-to-talk is the whole point. Callers bound
 * to toggle-only actions ignore them.
 *
 * A control change at value 0 is a button's release or a knob at zero, so it is
 * null. Pitch bend, aftertouch, program change, clock and sysex stay null too:
 * several stream continuously and would re-render Settings dozens of times a second.
 */
export function parseMidiMessage(data: ArrayLike<number> | undefined | null): MidiEvent | null {
  if (!data || data.length < 3) return null;
  const status = data[0] & STATUS_MASK;
  if (status !== NOTE_ON && status !== NOTE_OFF && status !== CONTROL_CHANGE) return null;
  const number = data[1];
  if (!Number.isInteger(number) || number < 0 || number > 127) return null;
  if (status === CONTROL_CHANGE) return data[2] > 0 ? { type: 'control', controller: number } : null;
  const released = status === NOTE_OFF || data[2] === 0;
  return { note: number, type: released ? 'release' : 'press' };
}
