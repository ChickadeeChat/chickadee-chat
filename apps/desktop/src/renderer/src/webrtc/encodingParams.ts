/**
 * In a full mesh each peer encodes a SEPARATE outbound stream to every other
 * peer, and Chromium's defaults leave video bitrate effectively uncapped, so a
 * 4-way video room can pin the CPU and saturate the uplink. Capping per sender
 * is the single biggest client-side performance lever in this app.
 *
 * Plain values in and out, so it stays unit-testable.
 */

import type { AudioQuality, VideoQuality } from '@chickadee/shared';
import { RESOLUTION_MAP } from './mediaConstraints';

/** The subset of `RTCRtpEncodingParameters` we set, plus the top-level degradation pref. */
export interface VideoEncoding {
  /** Target ceiling in bits/sec; `undefined` = leave uncapped (Chromium default). */
  maxBitrate?: number;
  /** Frame-rate ceiling (the selected capture fps). */
  maxFramerate: number;
  /** Optional downscale factor applied by the encoder (1 = native). */
  scaleResolutionDownBy?: number;
  /** Optional absolute size the encoder scales down to fit, either orientation (the thumbnail's). */
  scaleResolutionDownTo?: { maxWidth: number; maxHeight: number };
  /** How the encoder trades resolution vs. framerate under congestion/CPU pressure. */
  degradationPreference: RTCDegradationPreference;
  /** H.264 on the stage while this machine encodes it in hardware; absent means VP8. */
  codec?: 'H264';
}

export type VideoCodec = 'VP8' | 'H264';

/** One outbound-rtp or codec entry of a `getStats()` report; only the fields `softwareH264` reads. */
export interface EncoderStatsEntry {
  id?: string;
  type?: string;
  kind?: string;
  codecId?: string;
  mimeType?: string;
  frameHeight?: number;
  powerEfficientEncoder?: boolean;
}

/**
 * H.264 profiles a hardware encoder runs, best first: High (offered only with
 * one), Main, Baseline. Never Constrained Baseline (42e0), measured on OpenH264
 * even beside NVENC, so one link negotiating it would end H.264 for the session.
 */
const HARDWARE_H264_PROFILES = ['64', '4d', '4200'];

/**
 * The negotiated codec to assign for `codec`. H.264 takes packetization-mode=1
 * only, in profile order rather than negotiated order, and VP8 when no profile
 * fits. `[]` (before negotiation) yields undefined.
 */
export function pickCodec(codecs: RTCRtpCodec[], codec: VideoCodec): RTCRtpCodec | undefined {
  const vp8 = codecs.find((c) => c.mimeType === 'video/VP8');
  if (codec === 'VP8') return vp8;
  const h264 = codecs.filter((c) => c.mimeType === 'video/H264' && c.sdpFmtpLine?.includes('packetization-mode=1'));
  for (const profile of HARDWARE_H264_PROFILES) {
    const found = h264.find((c) => c.sdpFmtpLine?.includes(`profile-level-id=${profile}`));
    if (found) return found;
  }
  return vp8;
}

/** Below this many lines Chromium may encode in software even beside a hardware encoder. */
const HARDWARE_MIN_LINES = 360;

/** True when a video sender runs H.264 in software (`powerEfficientEncoder === false`) at a size hardware would take. */
export function softwareH264(entries: EncoderStatsEntry[]): boolean {
  return entries.some(
    (e) =>
      e.type === 'outbound-rtp' &&
      e.kind === 'video' &&
      e.powerEfficientEncoder === false &&
      (e.frameHeight ?? 0) >= HARDWARE_MIN_LINES &&
      entries.find((c) => c.id === e.codecId)?.mimeType === 'video/H264',
  );
}

/**
 * Opus targets. The bitrate reaches the encoder two ways, and both are needed:
 * `maxaveragebitrate` in the SDP is a RECEIVER-side declaration, so ours governs
 * what peers send US, while `setParameters` on our own sender governs what we
 * send. Measured: a cap present only in our local description is ignored.
 * Channel count has no `setParameters` equivalent and is SDP-only.
 */
export interface AudioEncoding {
  /** Opus `maxaveragebitrate` in bits/sec, and the sender's `maxBitrate`. */
  maxAverageBitrate: number;
  /** `stereo=1;sprop-stereo=1` when true, else `stereo=0;sprop-stereo=0`. */
  stereo: boolean;
  /** DTX drops frames during silence. Right for voice, wrong for music. */
  dtx: boolean;
}

/**
 * Full per-link encoding config. The two audio lines are tuned separately: the
 * mic is a mono source on a user-chosen tier, while screen-share audio arrives
 * from WASAPI as genuine 48 kHz stereo and is wasted by a mono voice cap.
 */
export interface MeshEncoding {
  camera: VideoEncoding;
  screen: VideoEncoding;
  mic: AudioEncoding;
  screenAudio: AudioEncoding;
}

/**
 * Quality-first base bitrate ceilings (bits/sec) at the `'high'` tier and 30 fps,
 * keyed by resolution. Tuned to preserve sharpness while still cutting well below
 * Chromium's uncapped defaults. Screen runs higher than camera at the same
 * resolution because shared content (text/UI/games) wants detail.
 */
const CAMERA_BASE_BPS: Record<string, number> = {
  '480p': 1_000_000,
  '720p': 2_000_000,
  '1080p': 3_500_000,
  '1440p': 5_000_000,
  '4K': 8_000_000,
};

const SCREEN_BASE_BPS: Record<string, number> = {
  '480p': 1_500_000,
  '720p': 2_500_000,
  '1080p': 4_500_000,
  '1440p': 7_000_000,
  '4K': 12_000_000,
};

/** Multiplier applied to the base ceiling per quality tier (`'max'` = uncapped). */
const QUALITY_MULTIPLIER: Record<Exclude<VideoQuality, 'max'>, number> = {
  high: 1.0,
  balanced: 0.6,
  saver: 0.35,
};

/**
 * Framerate priced against the 30 fps base as `sqrt(fps / 30)`: 60 fps costs
 * ~1.4x, not 2x, because inter-frame prediction absorbs most of the extra frames.
 * Pricing it at nothing (which it was) let 60 fps share the 30 fps ceiling, halving
 * the per-frame budget; screen's `maintain-resolution` then paid the shortfall back
 * in dropped frames, so choosing 60 fps bought encode CPU and little else.
 */
function framerateMultiplier(fps: number): number {
  return Math.sqrt(fps / 30);
}

/** Opus `maxaveragebitrate` (bits/sec) per mic tier. */
const AUDIO_BPS: Record<AudioQuality, number> = {
  high: 48_000,
  balanced: 40_000,
  saver: 24_000,
};

/**
 * Screen-share audio is deliberately NOT a user tier. Its source is stereo by
 * construction (`lib/localCapture.ts` builds the WASAPI track at 48 kHz / 2ch), so
 * the mono voice cap that used to land on this m-line was throwing away half the
 * signal on every game and music share.
 */
const SCREEN_AUDIO_BPS = 128_000;

/**
 * A video sender's role in the golden-ratio model. Exactly one stream per room is
 * `'stage'` (the spotlighted screen/camera, high quality); every other webcam is a
 * `'thumbnail'` (aggressively compressed, so N thumbnails stay cheap in the mesh).
 */
export type VideoRole = 'stage' | 'thumbnail';

/** Fixed thumbnail ceilings: uniform + tiny regardless of tier, so gallery webcams
 *  never threaten the uplink. The bitrate cap is the hard guarantee; the size +
 *  fps cap also cut encode CPU. The size is absolute, not a fraction of the source:
 *  a third of a 1080p camera was 640x360 squeezed into 200 kbps, encoded once per peer. */
const THUMBNAIL_BPS = 200_000;
const THUMBNAIL_FPS = 15;
const THUMBNAIL_SIZE = { maxWidth: 426, maxHeight: 240 };

/**
 * A `'thumbnail'` returns fixed tiny ceilings independent of tier: every
 * non-stage webcam is compressed. A `'stage'` returns the tier ceiling, where
 * `'max'` leaves `maxBitrate` undefined and `applyUploadBudget` still bounds it.
 * Unknown resolutions fall back to the 720p row.
 */
export function computeVideoEncoding(
  kind: 'camera' | 'screen',
  resolution: string,
  framerate: string,
  quality: VideoQuality,
  role: VideoRole = 'stage',
): VideoEncoding {
  if (role === 'thumbnail') {
    return {
      maxBitrate: THUMBNAIL_BPS,
      maxFramerate: THUMBNAIL_FPS,
      scaleResolutionDownTo: THUMBNAIL_SIZE,
      degradationPreference: 'balanced',
    };
  }
  const base = kind === 'camera' ? CAMERA_BASE_BPS : SCREEN_BASE_BPS;
  const baseBps = base[resolution] ?? base['720p'];
  const fps = parseInt(framerate, 10) || 30;
  const maxBitrate =
    quality === 'max'
      ? undefined
      : Math.round(baseBps * QUALITY_MULTIPLIER[quality] * framerateMultiplier(fps));
  return {
    maxBitrate,
    maxFramerate: fps,
    degradationPreference: kind === 'screen' ? 'maintain-resolution' : 'balanced',
  };
}

/**
 * `min(tierCap, floor(budget / viewers))`, applied even to the `'max'` tier: in a
 * full mesh upload = perViewerBitrate × viewers, so total stage upload stays
 * bounded at ~`budget` (bits/sec) however many peers subscribe: the mesh-safety
 * lever for 8-user rooms. `viewers` floors at 1; a non-finite or <= 0 budget
 * means unlimited and returns the encoding unchanged.
 */
export function applyUploadBudget(enc: VideoEncoding, viewers: number, budget: number): VideoEncoding {
  if (!Number.isFinite(budget) || budget <= 0) return enc;
  const perViewer = Math.floor(budget / Math.max(1, viewers));
  const capped = enc.maxBitrate == null ? perViewer : Math.min(enc.maxBitrate, perViewer);
  return { ...enc, maxBitrate: capped };
}

/**
 * Bits per pixel per frame below which an encoder can no longer hold a frame
 * together at full resolution. Screen content (text, UI edges, HUDs) breaks up
 * sooner than camera content, which is soft to begin with.
 */
const MIN_BPP: Record<'camera' | 'screen', number> = { camera: 0.04, screen: 0.05 };

/**
 * Ceiling on the derate: 4K lands at 540p here. Past this the stage would be
 * smaller than the gallery thumbnails it sits above, and the encoder's own
 * degradation handling is the better tool for whatever bitrate is left.
 */
const MAX_DERATE = 4;

/**
 * Deadband. A few percent off the frame recovers no meaningful bpp but still
 * costs a re-scale, and the defaults sit just under the floor at 4 watchers
 * (0.048 vs 0.05): without this they would read as a permanent "1061p – 1080p"
 * with nothing actually wrong.
 */
const MIN_DERATE = 1.15;

/** Pixels in a resolution preset, falling back to the 720p row like the bitrate tables. */
function pixelsFor(resolution: string): number {
  const res = RESOLUTION_MAP[resolution] ?? RESOLUTION_MAP['720p'];
  return res.width * res.height;
}

/**
 * Downscale the stage when the budget share cannot carry the chosen resolution.
 * Without this, raising resolution while the budget binds made the picture
 * strictly WORSE: `budget / viewers` fixes the bitrate, so extra pixels only thin
 * it out (4K to 4 watchers on the default budget is 0.012 bpp), and screen's
 * `maintain-resolution` then spends the shortfall on framerate, turning a game
 * share into a slideshow. Deciding the trade here makes it explicit and
 * predictable, and pairs correctly with `maintain-resolution`, which now holds
 * the derated size rather than an unaffordable one.
 *
 * bpp falls with the square of the scale factor, hence the square root.
 */
export function applyResolutionDerate(
  enc: VideoEncoding,
  kind: 'camera' | 'screen',
  resolution: string,
): VideoEncoding {
  if (enc.maxBitrate == null) return enc; // uncapped: nothing to price the pixels against
  const bpp = enc.maxBitrate / (pixelsFor(resolution) * enc.maxFramerate);
  const scale = Math.sqrt(MIN_BPP[kind] / bpp);
  if (scale < MIN_DERATE) return enc;
  return { ...enc, scaleResolutionDownBy: Math.min(MAX_DERATE, scale) };
}

/**
 * The whole stage pipeline: tier ceiling, clamped by this viewer's share of the
 * upload budget, then derated to a resolution that share can carry. One function
 * because the Settings summary has to quote the same numbers the mesh sends.
 * `budgetMbps` is the `uploadBudgetMbps` setting as stored; 0 = unlimited.
 */
export function computeStageEncoding(
  kind: 'camera' | 'screen',
  resolution: string,
  framerate: string,
  quality: VideoQuality,
  watchers: number,
  budgetMbps: number,
): VideoEncoding {
  const tier = computeVideoEncoding(kind, resolution, framerate, quality, 'stage');
  return applyResolutionDerate(applyUploadBudget(tier, watchers, budgetMbps * 1_000_000), kind, resolution);
}

/**
 * How a stage encoding's resolution should be labelled: the user's own preset name
 * when nothing was derated, else the vertical resolution actually encoded. Settings
 * quotes this so a derate is visible instead of silently contradicting the picker
 * above it.
 */
export function resolutionLabel(resolution: string, scale?: number): string {
  if (scale == null || scale <= 1) return resolution;
  const res = RESOLUTION_MAP[resolution] ?? RESOLUTION_MAP['720p'];
  return `${Math.round(res.height / scale)}p`;
}

/** The mic's Opus target: always mono (the capture is), always explicitly capped. */
export function computeAudioEncoding(quality: AudioQuality): AudioEncoding {
  return { maxAverageBitrate: AUDIO_BPS[quality], stereo: false, dtx: true };
}

/** The screen-share audio target: fixed stereo, no DTX (it chops music). */
export function computeScreenAudioEncoding(): AudioEncoding {
  return { maxAverageBitrate: SCREEN_AUDIO_BPS, stereo: true, dtx: false };
}

/**
 * Format a bitrate cap for display: `4_500_000` → `'4.5 Mbps'`, `48_000` →
 * `'48 kbps'`, `undefined` → `'Uncapped'`. Used by the Video settings summary so
 * the quality tier shows the concrete ceilings it produces.
 */
export function formatBitrate(bps?: number): string {
  if (bps == null) return 'Uncapped';
  if (bps >= 1_000_000) {
    const mbps = bps / 1_000_000;
    // Trim a trailing `.0` (e.g. 8.0 → 8) but keep one decimal otherwise.
    return `${Number.isInteger(mbps) ? mbps : mbps.toFixed(1)} Mbps`;
  }
  return `${Math.round(bps / 1000)} kbps`;
}

/**
 * Build the full mesh encoding config from the current settings + quality tiers,
 * given which of our streams (if any) currently holds the room stage and how many
 * peers are watching it. The spotlighted kind gets the full stage pipeline
 * (`computeStageEncoding`); the other kind, if published, is a compressed
 * `'thumbnail'`. With `stageKind = null` both camera + screen are thumbnails.
 * The stage alone asks for H.264, and only while `hardwareH264` holds; thumbnails stay VP8.
 */
export function computeMeshEncoding(
  cameraResolution: string,
  cameraFramerate: string,
  screenResolution: string,
  screenFramerate: string,
  videoQuality: VideoQuality,
  audioQuality: AudioQuality,
  stageKind: 'screen' | 'camera' | null,
  watcherCount: number,
  budgetMbps: number,
  hardwareH264: boolean,
): MeshEncoding {
  const codec = hardwareH264 ? ({ codec: 'H264' } as const) : {};
  const camera =
    stageKind === 'camera'
      ? { ...computeStageEncoding('camera', cameraResolution, cameraFramerate, videoQuality, watcherCount, budgetMbps), ...codec }
      : computeVideoEncoding('camera', cameraResolution, cameraFramerate, videoQuality, 'thumbnail');
  const screen =
    stageKind === 'screen'
      ? { ...computeStageEncoding('screen', screenResolution, screenFramerate, videoQuality, watcherCount, budgetMbps), ...codec }
      : computeVideoEncoding('screen', screenResolution, screenFramerate, videoQuality, 'thumbnail');
  return {
    camera,
    screen,
    mic: computeAudioEncoding(audioQuality),
    screenAudio: computeScreenAudioEncoding(),
  };
}
