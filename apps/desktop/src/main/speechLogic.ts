import { CHAT_MAX_LEN, SETTING_RANGES } from '@chickadee/shared';
import type { KittenChunk } from '../ipc/channels';

const MAX_PHONEMES_LEN = 600;
const MAX_STYLE_LENGTH = 1000;
const MAX_VOICE_LEN = 32;

/** What main asks the speech host; `id` pairs a reply with its request. */
export type SpeechRequest =
  | { id: number; op: 'load'; dir: string }
  | { id: number; op: 'prepare'; text: string }
  | { id: number; op: 'render'; phonemes: string; length: number; voice: string; rate: number };

export type SpeechReply =
  | { id: number; error: string }
  | { id: number; ok: true }
  | { id: number; chunks: KittenChunk[] }
  | { id: number; pcm: Float32Array };

/** The prepare channel's text as the host takes it, or null for nothing to say. */
export function sanitizePrepareText(text: unknown): string | null {
  return typeof text === 'string' && text.trim() ? text.slice(0, CHAT_MAX_LEN) : null;
}

/** The render channel's arguments as the host takes them; the host rejects an unknown voice. */
export function sanitizeRenderArgs(
  phonemes: unknown,
  length: unknown,
  voice: unknown,
  rate: unknown,
): [phonemes: string, length: number, voice: string, rate: number] | null {
  if (typeof phonemes !== 'string' || !phonemes || phonemes.length > MAX_PHONEMES_LEN) return null;
  if (typeof length !== 'number' || !Number.isFinite(length)) return null;
  if (typeof voice !== 'string' || !voice || voice.length > MAX_VOICE_LEN) return null;
  const [minRate, maxRate] = SETTING_RANGES.speakForMeRate;
  const clamped = typeof rate === 'number' && Number.isFinite(rate) ? Math.min(maxRate, Math.max(minRate, rate)) : 1;
  return [phonemes, Math.min(MAX_STYLE_LENGTH, Math.max(1, Math.round(length))), voice, clamped];
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type SpeechCall = DistributiveOmit<SpeechRequest, 'id'>;
