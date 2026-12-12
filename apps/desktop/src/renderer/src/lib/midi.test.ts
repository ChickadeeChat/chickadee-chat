import { describe, expect, it } from 'vitest';
import { parseMidiMessage } from './midi';

describe('parseMidiMessage', () => {
  it('reads the note from a note-on with velocity', () => {
    expect(parseMidiMessage([0x90, 36, 127])).toEqual({ note: 36, type: 'press' });
  });

  // The case that matters: many controllers (Launchpads included) send
  // note-on/velocity-0 as the RELEASE rather than a note-off, so reading it as
  // a press fires every pad tap twice.
  it('treats note-on with velocity 0 as a release, not a press', () => {
    expect(parseMidiMessage([0x90, 36, 0])).toEqual({ note: 36, type: 'release' });
  });

  it('reports note-off as a release', () => {
    expect(parseMidiMessage([0x80, 36, 64])).toEqual({ note: 36, type: 'release' });
  });

  it('accepts notes on any of the 16 channels', () => {
    for (let channel = 0; channel < 16; channel += 1) {
      expect(parseMidiMessage([0x90 | channel, 60, 100])).toEqual({ note: 60, type: 'press' });
      expect(parseMidiMessage([0x80 | channel, 60, 0])).toEqual({ note: 60, type: 'release' });
    }
  });

  it('reports a control change press on any channel', () => {
    for (let channel = 0; channel < 16; channel += 1) {
      expect(parseMidiMessage([0xb0 | channel, 104, 127])).toEqual({ type: 'control', controller: 104 });
    }
  });

  it('ignores a control change at value 0', () => {
    expect(parseMidiMessage([0xb0, 104, 0])).toBeNull();
  });

  it('ignores pitch bend and clock', () => {
    expect(parseMidiMessage([0xe0, 0, 64])).toBeNull();
    expect(parseMidiMessage([0xf8, 0, 0])).toBeNull();
  });

  it('rejects short, empty or absent data', () => {
    expect(parseMidiMessage([0x90, 36])).toBeNull();
    expect(parseMidiMessage([])).toBeNull();
    expect(parseMidiMessage(null)).toBeNull();
    expect(parseMidiMessage(undefined)).toBeNull();
  });

  it('accepts the full valid note range and rejects outside it', () => {
    expect(parseMidiMessage([0x90, 0, 1])).toEqual({ note: 0, type: 'press' });
    expect(parseMidiMessage([0x90, 127, 1])).toEqual({ note: 127, type: 'press' });
    expect(parseMidiMessage([0x90, 128, 1])).toBeNull();
    expect(parseMidiMessage([0x80, 128, 0])).toBeNull();
    expect(parseMidiMessage([0xb0, 128, 1])).toBeNull();
  });
});
