/**
 * Pure MIDI message parsing for the soundboard's pad triggers.
 *
 * Scope is deliberately narrow: note-on only, any channel, velocity ignored.
 * A soundboard pad is a button, so channel routing and velocity curves would be
 * configuration surface with nothing behind it.
 */

const NOTE_ON = 0x90;
const NOTE_OFF = 0x80;
const STATUS_MASK = 0xf0;

/**
 * The note number of a key/pad PRESS, or null for anything else.
 *
 * The load-bearing case is note-on with velocity 0. Many controllers —
 * Launchpads included — never send note-off, and instead send note-on with zero
 * velocity as the release, because it lets them use MIDI running status. Treat
 * that as a press and every pad tap fires the clip twice: once down, once up.
 */
export function parseMidiMessage(data: ArrayLike<number> | undefined | null): { note: number } | null {
  if (!data || data.length < 3) return null;
  const status = data[0] & STATUS_MASK;
  if (status === NOTE_OFF) return null;
  if (status !== NOTE_ON) return null;
  const velocity = data[2];
  if (velocity === 0) return null; // release, not a press
  const note = data[1];
  if (!Number.isInteger(note) || note < 0 || note > 127) return null;
  return { note };
}
