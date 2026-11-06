import { SETTING_RANGES } from '@chickadee/shared';

const MAX_TEXT_LEN = 400;
const MAX_VOICE_ID_LEN = 256;

const clampOr1 = (v: unknown, [min, max]: readonly [number, number]): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : 1;

/**
 * The synthesize channel's arguments as the engine takes them, or null for nothing to say.
 * A malformed voice id, pitch or rate degrades to the default voice at normal pitch and speed.
 */
export function sanitizeSynthesizeArgs(
  text: unknown,
  voiceId: unknown,
  pitch: unknown,
  rate: unknown,
): [text: string, voiceId: string, pitch: number, rate: number] | null {
  if (typeof text !== 'string' || !text.trim()) return null;
  return [
    text.slice(0, MAX_TEXT_LEN),
    typeof voiceId === 'string' && voiceId.length <= MAX_VOICE_ID_LEN ? voiceId : '',
    clampOr1(pitch, [0.5, 1.5]),
    clampOr1(rate, SETTING_RANGES.ttsRate),
  ];
}
