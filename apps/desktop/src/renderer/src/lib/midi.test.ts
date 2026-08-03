import { describe, expect, it } from 'vitest';
import { parseMidiMessage } from './midi';

describe('parseMidiMessage', () => {
  it('reads the note from a note-on with velocity', () => {
    expect(parseMidiMessage([0x90, 36, 127])).toEqual({ note: 36 });
  });

  // The case that matters: many controllers (Launchpads included) send
  // note-on/velocity-0 as the RELEASE rather than a note-off, so treating it
  // as a press fires every pad tap twice.
  it('treats note-on with velocity 0 as a release, not a press', () => {
    expect(parseMidiMessage([0x90, 36, 0])).toBeNull();
  });

  it('ignores note-off', () => {
    expect(parseMidiMessage([0x80, 36, 64])).toBeNull();
  });

  it('accepts note-on on any of the 16 channels', () => {
    for (let channel = 0; channel < 16; channel += 1) {
      expect(parseMidiMessage([0x90 | channel, 60, 100])).toEqual({ note: 60 });
    }
  });

  it('ignores non-note messages', () => {
    expect(parseMidiMessage([0xb0, 7, 100])).toBeNull(); // control change
    expect(parseMidiMessage([0xe0, 0, 64])).toBeNull(); // pitch bend
    expect(parseMidiMessage([0xf8, 0, 0])).toBeNull(); // clock
  });

  it('rejects short, empty or absent data', () => {
    expect(parseMidiMessage([0x90, 36])).toBeNull();
    expect(parseMidiMessage([])).toBeNull();
    expect(parseMidiMessage(null)).toBeNull();
    expect(parseMidiMessage(undefined)).toBeNull();
  });

  it('accepts the full valid note range and rejects outside it', () => {
    expect(parseMidiMessage([0x90, 0, 1])).toEqual({ note: 0 });
    expect(parseMidiMessage([0x90, 127, 1])).toEqual({ note: 127 });
    expect(parseMidiMessage([0x90, 128, 1])).toBeNull();
  });
});
