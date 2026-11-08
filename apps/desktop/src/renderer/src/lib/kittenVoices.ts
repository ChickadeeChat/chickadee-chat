// The voice pack's voices as the renderer plays them: shared by Speak for me and read-aloud.

import type { KittenStockVoice, KittenVoice } from '@chickadee/shared';
import type { KittenChunk } from '../../../ipc/channels';
import { readSetting } from './settings';

interface VoiceInfo {
  gender: 'female' | 'male';
  rmsDb: number;
}

/** Each voice's RMS (dB) on one sentence at its own speed, measured as in scripts/g2p-lab/README.md "Our voices". Total, so a new voice cannot ship unleveled. */
export const KITTEN_VOICES: Record<Exclude<KittenVoice, 'Custom'>, VoiceInfo> = {
  Rose: { gender: 'female', rmsDb: -21.6 },
  Lilly: { gender: 'female', rmsDb: -21.5 },
  Julian: { gender: 'male', rmsDb: -18.0 },
  Milo: { gender: 'male', rmsDb: -20.3 },
};

/** Measured the same way, each at its own pace in the pack. */
export const KITTEN_STOCK_VOICES: Record<KittenStockVoice, VoiceInfo> = {
  Bella: { gender: 'female', rmsDb: -21.2 },
  Luna: { gender: 'female', rmsDb: -20.5 },
  Rosie: { gender: 'female', rmsDb: -21.5 },
  Kiki: { gender: 'female', rmsDb: -20.7 },
  Jasper: { gender: 'male', rmsDb: -21.5 },
  Bruno: { gender: 'male', rmsDb: -18.9 },
  Hugo: { gender: 'male', rmsDb: -20.6 },
  Leo: { gender: 'male', rmsDb: -17.5 },
};

export const KITTEN_SAMPLE_RATE = 24000;
const TARGET_RMS_DB = -20;

export const isKittenVoice = (voice: string): voice is KittenVoice => voice === 'Custom' || Object.hasOwn(KITTEN_VOICES, voice);

/** `wire` is what the speech host renders. A Custom voice's level interpolates in dB, within 1 dB of measured blends (the lab README). */
export function kittenVoice(voice: KittenVoice): VoiceInfo & { wire: string } {
  if (voice !== 'Custom') return { ...KITTEN_VOICES[voice], wire: voice };
  const a = readSetting('customVoiceA');
  const b = readSetting('customVoiceB');
  const share = readSetting('customVoiceBlend');
  return {
    gender: KITTEN_STOCK_VOICES[share > 0.5 ? b : a].gender,
    rmsDb: (1 - share) * KITTEN_STOCK_VOICES[a].rmsDb + share * KITTEN_STOCK_VOICES[b].rmsDb,
    // toFixed: 1 - 0.7 prints 17 digits, past main's cap on a voice's length.
    wire: `${a}*${(1 - share).toFixed(2)}+${b}*${share.toFixed(2)}`,
  };
}

/** Renders one line's chunks at the common level. The voice resolves here, once, so a blend edited mid-line cannot change it. */
export function kittenRenderer(
  speech: Pick<Window['chickadee']['speech'], 'render'>,
  voice: KittenVoice,
  rate: number,
): (chunk: KittenChunk) => Promise<Float32Array | null> {
  const { wire, rmsDb } = kittenVoice(voice);
  const level = 10 ** ((TARGET_RMS_DB - rmsDb) / 20);
  return async ({ phonemes, length }) => {
    const pcm = await speech.render(phonemes, length, wire, rate);
    if (pcm) for (let i = 0; i < pcm.length; i += 1) pcm[i] = pcm[i]! * level;
    return pcm;
  };
}
