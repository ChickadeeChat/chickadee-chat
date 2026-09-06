import { MAX_CHAT_IMAGE_BYTES, type ChatImageMeta, type ChatImageMime } from '@chickadee/shared';
import { compressToBudget } from './compressToBudget';
import { boundedDimensions, planImageIngest } from './chatImagePlan';

/** At most this many attachments per gesture — a paste of 40 screenshots is a mistake, not a post. */
export const MAX_CHAT_IMAGE_ATTACHMENTS = 4;

export type IngestResult = { image: ChatImageMeta } | { error: string };

/**
 * True when a GIF holds more than one frame. `createImageBitmap` cannot answer
 * this — it decodes a single frame and reports nothing about the rest — so this
 * uses WebCodecs, which is six lines against the ~45 lines of security-sensitive
 * parsing a GIF block-structure reader would be.
 *
 * Unavailable or undecodable answers TRUE deliberately: guessing "animated"
 * costs a slightly larger passthrough that is still under the cap, where
 * guessing "static" silently destroys the animation the user pasted.
 */
async function isAnimatedGif(bytes: Uint8Array): Promise<boolean> {
  if (typeof ImageDecoder === 'undefined') return true;
  let decoder: ImageDecoder | null = null;
  try {
    decoder = new ImageDecoder({ data: bytes, type: 'image/gif' });
    await decoder.tracks.ready;
    return (decoder.tracks.selectedTrack?.frameCount ?? 2) > 1;
  } catch {
    return true;
  } finally {
    decoder?.close();
  }
}

function base64Bytes(dataUrl: string): Uint8Array {
  // atob, not fetch(dataUrl): `connect-src 'self' ws: wss:` blocks a data: fetch,
  // and it fails in a way that reads like a decode error rather than a CSP one.
  const binary = atob(dataUrl.slice(dataUrl.indexOf(',') + 1));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

function drawTo(bitmap: ImageBitmap, width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0, width, height);
  return canvas;
}

/**
 * Paste / drop / picker all land here. Resolves once the bytes are ON DISK, so
 * the composer never holds an attachment a peer could ask for and not receive.
 *
 * Hashing happens in main, not here: one SHA-256 implementation, at the point
 * bytes hit disk (see chatImageCache.storeImage).
 */
export async function ingestChatImage(file: File | Blob): Promise<IngestResult> {
  const bridge = window.chickadee;
  if (!bridge) return { error: 'Image sharing is unavailable' };

  const source = new Uint8Array(await file.arrayBuffer());
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return { error: 'That file is not a supported image' };
  }

  try {
    const plan = planImageIngest({
      mime: file.type,
      sizeBytes: source.byteLength,
      width: bitmap.width,
      height: bitmap.height,
      animated: file.type === 'image/gif' && (await isAnimatedGif(source)),
    });
    if (plan.kind === 'reject') return { error: 'That file is not a supported image' };

    let bytes: Uint8Array;
    let mime: ChatImageMime;
    let width: number;
    let height: number;

    if (plan.kind === 'passthrough') {
      bytes = source;
      mime = 'image/gif';
      ({ width, height } = bitmap);
    } else {
      const canvas = drawTo(bitmap, plan.width, plan.height);
      // toDataURL rather than toBlob so compressToBudget is reused unmodified;
      // its budget is in CHARS, and base64 is 4 chars per 3 bytes.
      const dataUrl = compressToBudget(
        (quality) => canvas.toDataURL('image/webp', quality),
        Math.floor((MAX_CHAT_IMAGE_BYTES * 4) / 3),
        undefined,
        () => {
          const half = boundedDimensions(plan.width, plan.height, Math.max(plan.width, plan.height) / 2);
          return drawTo(bitmap, half.width, half.height).toDataURL('image/webp', 0.6);
        },
      );
      if (!dataUrl.startsWith('data:image/webp')) return { error: 'Could not encode that image' };
      bytes = base64Bytes(dataUrl);
      mime = 'image/webp';
      width = plan.width;
      height = plan.height;
    }

    // compressToBudget is best-effort, so this is the check that actually enforces the cap.
    if (bytes.byteLength > MAX_CHAT_IMAGE_BYTES) return { error: 'That image is too large to send' };

    const hash = await bridge.chatImages.store(bytes, mime);
    if (!hash) return { error: 'Could not save that image' };
    return { image: { hash, mime, width, height, sizeBytes: bytes.byteLength } };
  } finally {
    // An unreleased ImageBitmap holds GPU memory until GC gets to it.
    bitmap.close();
  }
}
