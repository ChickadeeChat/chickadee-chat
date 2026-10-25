/**
 * Per-encoding codec selection ships in Chromium but is not in TS 7's lib.dom.
 * peerLink uses it to switch the stage codec without renegotiating.
 */
declare global {
  interface RTCRtpEncodingParameters {
    codec?: RTCRtpCodec;
  }
}

export {};
