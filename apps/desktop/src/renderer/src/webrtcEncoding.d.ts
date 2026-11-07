/**
 * Per-encoding codec selection and absolute downscaling ship in Chromium but are
 * not in TS 7's lib.dom. peerLink uses the codec to switch the stage codec without
 * renegotiating, and the size to cap thumbnails.
 */
declare global {
  interface RTCRtpEncodingParameters {
    codec?: RTCRtpCodec;
    scaleResolutionDownTo?: { maxWidth: number; maxHeight: number };
  }
}

export {};
