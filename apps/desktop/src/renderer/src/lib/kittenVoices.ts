// The voice pack's voices as the renderer plays them: shared by Speak for me and read-aloud.

import type { KittenVoice } from '@chickadee/shared';

/** Each voice's RMS (dB) on one sentence at its own speed, measured as in scripts/g2p-lab/README.md "Our voices". Total, so a new voice cannot ship unleveled. */
export const KITTEN_VOICES: Record<KittenVoice, { gender: 'female' | 'male'; rmsDb: number }> = {
  Rose: { gender: 'female', rmsDb: -21.6 },
  Lilly: { gender: 'female', rmsDb: -21.5 },
  Julian: { gender: 'male', rmsDb: -18.0 },
  Milo: { gender: 'male', rmsDb: -20.3 },
};

export const KITTEN_SAMPLE_RATE = 24000;
const TARGET_RMS_DB = -20;

// hasOwn, not `in`: a peer's voice id must not match an Object.prototype key.
export const isKittenVoice = (voice: string): voice is KittenVoice => Object.hasOwn(KITTEN_VOICES, voice);

/** The gain that brings `voice` to the common level. */
export const kittenLevel = (voice: KittenVoice): number => 10 ** ((TARGET_RMS_DB - KITTEN_VOICES[voice].rmsDb) / 20);
