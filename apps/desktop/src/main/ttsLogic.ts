const MAX_TEXT_LEN = 400;
const MAX_VOICE_ID_LEN = 256;

/**
 * The synthesize channel's arguments as the engine takes them, or null for nothing to say.
 * A malformed voice id or pitch degrades to the default voice at normal pitch.
 */
export function sanitizeSynthesizeArgs(
  text: unknown,
  voiceId: unknown,
  pitch: unknown,
): [text: string, voiceId: string, pitch: number] | null {
  if (typeof text !== 'string' || !text.trim()) return null;
  return [
    text.slice(0, MAX_TEXT_LEN),
    typeof voiceId === 'string' && voiceId.length <= MAX_VOICE_ID_LEN ? voiceId : '',
    typeof pitch === 'number' && Number.isFinite(pitch) ? Math.min(1.5, Math.max(0.5, pitch)) : 1,
  ];
}
