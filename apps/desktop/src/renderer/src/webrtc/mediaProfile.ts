import type { AudioQuality, VideoQuality } from '@chickadee/shared';
import { computeMeshEncoding, type MeshEncoding } from './encodingParams';
import { buildMicAudioConstraints, buildVideoCaptureConstraints } from './mediaConstraints';

/** The persisted settings and live stage state that decide how this client captures and encodes. */
export interface MediaSettings {
  noiseSuppression: boolean;
  echoCancellation: boolean;
  autoGainControl: boolean;
  inputDeviceId: string;
  micVolume: number;
  cameraDeviceId: string;
  cameraResolution: string;
  cameraFramerate: string;
  screenResolution: string;
  screenFramerate: string;
  videoQuality: VideoQuality;
  audioQuality: AudioQuality;
  /** Which of our streams holds the room stage, if any — a stage stream is encoded high-quality. */
  stageKind: 'screen' | 'camera' | null;
  /** Peers subscribed to our stage stream; the upload budget is divided between them. */
  stageWatcherCount: number;
  /** Total outbound budget for the stage stream in bits/sec; 0 = unlimited. */
  uploadBudgetBps: number;
}

/** Everything the mesh needs to open a track or cap a sender, resolved once. */
export interface MediaProfile {
  micVolume: number;
  inputDeviceId: string;
  /**
   * Mic constraints for a given device. Parameterised because the device varies
   * independently of the processing flags: a live device switch passes the new
   * id before it round-trips through settings, and the retry after a device
   * turns out to be gone passes '' to stop re-pinning the id that failed.
   */
  micConstraintsFor: (deviceId: string) => MediaTrackConstraints;
  cameraDeviceId: string;
  /** Parameterised for the same reason as `micConstraintsFor`: the stale-device retry passes ''. */
  cameraConstraintsFor: (deviceId: string) => MediaTrackConstraints;
  /** A plain value: a screen source comes from the picker, not a device enumeration. */
  screenConstraints: MediaTrackConstraints;
  encoding: MeshEncoding;
  /** The inputs this was derived from, so an imperative fast-path setter can re-derive. */
  settings: MediaSettings;
}

export function deriveMediaProfile(s: MediaSettings): MediaProfile {
  return {
    micVolume: s.micVolume,
    inputDeviceId: s.inputDeviceId,
    micConstraintsFor: (deviceId: string) =>
      buildMicAudioConstraints(deviceId, s.echoCancellation, s.autoGainControl, s.noiseSuppression),
    cameraDeviceId: s.cameraDeviceId,
    cameraConstraintsFor: (deviceId: string) =>
      buildVideoCaptureConstraints(s.cameraResolution, s.cameraFramerate, '720p', deviceId),
    screenConstraints: buildVideoCaptureConstraints(s.screenResolution, s.screenFramerate, '1080p'),
    encoding: computeMeshEncoding(
      s.cameraResolution,
      s.cameraFramerate,
      s.screenResolution,
      s.screenFramerate,
      s.videoQuality,
      s.audioQuality,
      s.stageKind,
      s.stageWatcherCount,
      s.uploadBudgetBps,
    ),
    settings: s,
  };
}

/**
 * A value signature, so the hook can memoise the profile itself and a caller
 * may pass a fresh object literal every render without restarting capture.
 * Deriving on object identity instead would re-acquire the mic on every render.
 */
export function mediaSettingsSignature(s: MediaSettings): string {
  return [
    s.noiseSuppression,
    s.echoCancellation,
    s.autoGainControl,
    s.inputDeviceId,
    s.micVolume,
    s.cameraDeviceId,
    s.cameraResolution,
    s.cameraFramerate,
    s.screenResolution,
    s.screenFramerate,
    s.videoQuality,
    s.audioQuality,
    s.stageKind,
    s.stageWatcherCount,
    s.uploadBudgetBps,
  ].join('\x00');
}

/**
 * Signature of only the inputs that change the ENCODING. Narrower than
 * mediaSettingsSignature on purpose: re-applying sender parameters is not free,
 * and keying that off the whole profile would push new encoding to every link
 * on each tick of the mic-volume slider.
 */
export function encodingSignature(s: MediaSettings): string {
  return [
    s.cameraResolution,
    s.cameraFramerate,
    s.screenResolution,
    s.screenFramerate,
    s.videoQuality,
    s.audioQuality,
    s.stageKind,
    s.stageWatcherCount,
    s.uploadBudgetBps,
  ].join(' ');
}
