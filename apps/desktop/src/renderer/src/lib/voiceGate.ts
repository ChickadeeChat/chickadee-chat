/**
 * Whether the mic transmits, as one expression.
 *
 * It used to be decided in seven places that each pushed `setMicEnabled` and
 * relied on a later effect to re-derive what they had just done. Every rule
 * those places enforced by hand is here instead: mute is the master switch, so
 * a push-to-talk press while muted opens nothing and a mute cuts transmission
 * in the same tick; a mode change re-derives rather than needing its own gate;
 * and a release hangover that outlives the intent that ended it is harmless,
 * since the flag it clears is one this already ignores.
 */
export interface VoiceGateState {
  /** The persistent mute intent: the master switch, and the one the UI shows. */
  muted: boolean;
  /** The push-to-talk key or pad is down, or latched on in toggle mode. */
  pttHeld: boolean;
  /** The release hangover is still holding the mic open after a key came up. */
  hangover: boolean;
  /** Voice activation has the gate open. */
  vadOpen: boolean;
}

export function micOpen({ muted, pttHeld, hangover, vadOpen }: VoiceGateState, mode: 'voice' | 'ptt'): boolean {
  if (muted) return false;
  return mode === 'ptt' ? pttHeld || hangover : vadOpen;
}
