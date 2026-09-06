/**
 * ImageDecoder (WebCodecs) isn't in TypeScript's lib.dom yet, though Chromium
 * has shipped it since 94. Only `frameCount` is needed: it is the one cheap way
 * to tell an ANIMATED GIF from a still one, which decides whether ingest may
 * re-encode (see lib/chatImagePlan.ts). Same lib.dom gap as
 * MediaStreamTrackGenerator next door.
 */
declare global {
  interface ImageDecoderInit {
    data: BufferSource | ReadableStream<Uint8Array>;
    type: string;
  }

  interface ImageTrack {
    readonly frameCount: number;
    readonly animated: boolean;
  }

  interface ImageTrackList {
    readonly ready: Promise<void>;
    readonly selectedTrack: ImageTrack | null;
  }

  class ImageDecoder {
    constructor(init: ImageDecoderInit);
    readonly tracks: ImageTrackList;
    close(): void;
  }
}

export {};
