// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { micOpen, type VoiceGateState } from './voiceGate';

const closed: VoiceGateState = { muted: false, deafened: false, pttHeld: false, hangover: false, vadOpen: false };

describe('micOpen', () => {
  it('is closed with nothing asking for it', () => {
    expect(micOpen(closed, 'voice')).toBe(false);
    expect(micOpen(closed, 'ptt')).toBe(false);
  });

  it('opens in voice mode on the voice gate alone', () => {
    expect(micOpen({ ...closed, vadOpen: true }, 'voice')).toBe(true);
    expect(micOpen({ ...closed, pttHeld: true, hangover: true }, 'voice')).toBe(false);
  });

  it('opens in push-to-talk mode on the key or its hangover, never the voice gate', () => {
    expect(micOpen({ ...closed, pttHeld: true }, 'ptt')).toBe(true);
    expect(micOpen({ ...closed, hangover: true }, 'ptt')).toBe(true);
    expect(micOpen({ ...closed, vadOpen: true }, 'ptt')).toBe(false);
  });

  // The master switch: this one line is the whole of "a push-to-talk press
  // while muted opens nothing" and "muting cuts transmission immediately".
  it('stays shut while muted, whatever else is asking', () => {
    for (const mode of ['voice', 'ptt'] as const) {
      expect(micOpen({ ...closed, muted: true, pttHeld: true, hangover: true, vadOpen: true }, mode)).toBe(false);
    }
  });

  it('stays shut while deafened, whatever else is asking', () => {
    for (const mode of ['voice', 'ptt'] as const) {
      expect(micOpen({ ...closed, deafened: true, pttHeld: true, hangover: true, vadOpen: true }, mode)).toBe(false);
    }
  });
});
