import { MAX_CHAT_IMAGE_BYTES } from '@chickadee/shared';

/**
 * What to do with a file the user pasted, dropped or picked. Pure so the policy
 * is testable without a canvas; `chatImageIngest` does the encoding.
 */

/**
 * Every re-encode targets this long edge. Two jobs: it keeps a typical photo
 * comfortably under MAX_CHAT_IMAGE_BYTES, and it bounds the DECODED bitmap,
 * which is the real cost — 1600x900 is ~5.8 MB of RGBA however few bytes it
 * arrived as, and a chat log holds up to MAX_MESSAGES of them.
 */
export const CHAT_IMAGE_TARGET_LONG_EDGE = 1600;

export type IngestPlan =
  | { kind: 'passthrough' }
  | { kind: 'reencode'; width: number; height: number }
  | { kind: 'reject'; reason: 'not-an-image' | 'too-large' };

export interface IngestInput {
  mime: string;
  sizeBytes: number;
  width: number;
  height: number;
  animated: boolean;
}

/** Long edge clamped to `max`, aspect preserved, never upscaled. */
export function boundedDimensions(
  width: number,
  height: number,
  max: number,
): { width: number; height: number } {
  const longEdge = Math.max(width, height);
  if (longEdge <= max) return { width, height };
  const scale = max / longEdge;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/**
 * An animated GIF under the cap is the ONE case forwarded verbatim, because a
 * canvas re-encode keeps only its first frame — silently destroying the thing
 * the user was sharing. Over the cap it is re-encoded anyway: a still image is a
 * better outcome than a refusal, and the cap is what bounds the only path that
 * relays peer-supplied bytes into a decoder.
 */
export function planImageIngest(input: IngestInput): IngestPlan {
  if (!input.mime.startsWith('image/')) return { kind: 'reject', reason: 'not-an-image' };
  if (!(input.width > 0) || !(input.height > 0)) return { kind: 'reject', reason: 'not-an-image' };
  if (input.mime === 'image/gif' && input.animated && input.sizeBytes <= MAX_CHAT_IMAGE_BYTES) {
    return { kind: 'passthrough' };
  }
  return { kind: 'reencode', ...boundedDimensions(input.width, input.height, CHAT_IMAGE_TARGET_LONG_EDGE) };
}
