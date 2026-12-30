import { describe, it, expect } from 'vitest';
import {
  computeVideoEncoding,
  computeAudioEncoding,
  computeScreenAudioEncoding,
  computeMeshEncoding,
  applyUploadBudget,
  applyResolutionDerate,
  computeStageEncoding,
  resolutionLabel,
  formatBitrate,
  pickCodec,
  softwareH264,
} from './encodingParams';

describe('computeVideoEncoding', () => {
  it('caps camera bitrate from the resolution at the high tier', () => {
    const enc = computeVideoEncoding('camera', '720p', '30', 'high');
    expect(enc.maxBitrate).toBe(2_000_000);
    expect(enc.maxFramerate).toBe(30);
    expect(enc.degradationPreference).toBe('balanced');
  });

  it('scales the cap down for lower quality tiers', () => {
    const high = computeVideoEncoding('camera', '1080p', '30', 'high').maxBitrate!;
    const balanced = computeVideoEncoding('camera', '1080p', '30', 'balanced').maxBitrate!;
    const saver = computeVideoEncoding('camera', '1080p', '30', 'saver').maxBitrate!;
    expect(balanced).toBeLessThan(high);
    expect(saver).toBeLessThan(balanced);
    expect(balanced).toBe(Math.round(high * 0.6));
    expect(saver).toBe(Math.round(high * 0.35));
  });

  it("leaves bitrate uncapped at the 'max' tier", () => {
    expect(computeVideoEncoding('camera', '1080p', '30', 'max').maxBitrate).toBeUndefined();
    expect(computeVideoEncoding('screen', '4K', '60', 'max').maxBitrate).toBeUndefined();
  });

  it('uses higher base bitrate + maintain-resolution for screen', () => {
    const cam = computeVideoEncoding('camera', '1080p', '30', 'high');
    const screen = computeVideoEncoding('screen', '1080p', '30', 'high');
    expect(screen.maxBitrate!).toBeGreaterThan(cam.maxBitrate!);
    expect(screen.degradationPreference).toBe('maintain-resolution');
  });

  it('carries the selected framerate through and defaults bad input to 30', () => {
    expect(computeVideoEncoding('camera', '720p', '60', 'high').maxFramerate).toBe(60);
    expect(computeVideoEncoding('camera', '720p', 'nonsense', 'high').maxFramerate).toBe(30);
  });

  it('prices framerate into the bitrate: 60 fps costs more than 30, sub-linearly', () => {
    // Pricing it at nothing let 60 fps share the 30 fps ceiling, halving the
    // per-frame budget; maintain-resolution then paid it back in dropped frames.
    const at15 = computeVideoEncoding('screen', '1080p', '15', 'high').maxBitrate!;
    const at30 = computeVideoEncoding('screen', '1080p', '30', 'high').maxBitrate!;
    const at60 = computeVideoEncoding('screen', '1080p', '60', 'high').maxBitrate!;
    expect(at15).toBeLessThan(at30);
    expect(at60).toBeGreaterThan(at30);
    expect(at60).toBeLessThan(at30 * 2); // inter-frame prediction absorbs most of it
    expect(at30).toBe(4_500_000); // 30 fps is the base row: the table is unchanged there
  });

  it('leaves the framerate price off the uncapped and thumbnail paths', () => {
    expect(computeVideoEncoding('screen', '1080p', '60', 'max').maxBitrate).toBeUndefined();
    expect(computeVideoEncoding('camera', '1080p', '60', 'high', 'thumbnail')).toEqual(
      computeVideoEncoding('camera', '1080p', '30', 'high', 'thumbnail'),
    );
  });

  it('falls back to the 720p row for unknown resolutions', () => {
    const unknown = computeVideoEncoding('camera', 'weird', '30', 'high');
    const known720 = computeVideoEncoding('camera', '720p', '30', 'high');
    expect(unknown.maxBitrate).toBe(known720.maxBitrate);
  });

  it('returns fixed tiny ceilings for the thumbnail role, ignoring tier/resolution', () => {
    const thumb = computeVideoEncoding('camera', '1080p', '60', 'max', 'thumbnail');
    expect(thumb.maxBitrate).toBe(200_000);
    expect(thumb.maxFramerate).toBe(15);
    expect(thumb.scaleResolutionDownTo).toEqual({ maxWidth: 426, maxHeight: 240 });
    expect(thumb.scaleResolutionDownBy).toBeUndefined();
    // Even a 'max' screen thumbnail is capped tiny (protects the full mesh).
    const screenThumb = computeVideoEncoding('screen', '4K', '60', 'max', 'thumbnail');
    expect(screenThumb).toEqual(thumb);
  });
});

describe('applyUploadBudget', () => {
  it('splits the budget across viewers (min of tier cap and budget/viewers)', () => {
    const cap = computeVideoEncoding('screen', '1080p', '30', 'max'); // uncapped tier
    // 4 viewers → budget / 4.
    expect(applyUploadBudget(cap, 4, 12_000_000).maxBitrate).toBe(3_000_000);
    // 1 viewer → whole budget (still a hard ceiling, even for 'max').
    expect(applyUploadBudget(cap, 1, 12_000_000).maxBitrate).toBe(12_000_000);
  });

  it('keeps the lower user-tier cap when the tier is stricter than the budget share', () => {
    const saver = computeVideoEncoding('screen', '480p', '30', 'saver'); // small cap
    const capped = applyUploadBudget(saver, 1, 12_000_000);
    expect(capped.maxBitrate).toBe(saver.maxBitrate); // tier wins at 1 viewer
  });

  it('floors viewers at 1 so a zero-watcher stage never divides by zero', () => {
    const cap = computeVideoEncoding('screen', '1080p', '30', 'max');
    expect(applyUploadBudget(cap, 0, 12_000_000).maxBitrate).toBe(12_000_000);
  });

  it('bounds total stage upload at ~budget regardless of viewer count', () => {
    const cap = computeVideoEncoding('screen', '4K', '60', 'max');
    for (const viewers of [1, 3, 7]) {
      const perViewer = applyUploadBudget(cap, viewers, 12_000_000).maxBitrate!;
      expect(perViewer * viewers).toBeLessThanOrEqual(12_000_000);
    }
  });

  it('treats a <= 0 / non-finite budget as unlimited (returns the tier cap unchanged)', () => {
    const highCap = computeVideoEncoding('screen', '1080p', '30', 'high');
    expect(applyUploadBudget(highCap, 7, 0)).toEqual(highCap);
    expect(applyUploadBudget(highCap, 7, Infinity)).toEqual(highCap);
    // 'max' tier + unlimited budget stays truly uncapped.
    const maxCap = computeVideoEncoding('screen', '1080p', '30', 'max');
    expect(applyUploadBudget(maxCap, 7, 0).maxBitrate).toBeUndefined();
  });
});

describe('applyResolutionDerate', () => {
  const enc = (maxBitrate: number, maxFramerate: number) => ({
    maxBitrate,
    maxFramerate,
    degradationPreference: 'maintain-resolution' as const,
  });

  it('leaves a healthy bitrate-per-pixel alone', () => {
    // 1080p30 at 4.5 Mbps = 0.072 bpp, well clear of the screen floor.
    const enc1080 = applyResolutionDerate(enc(4_500_000, 30), 'screen', '1080p');
    expect(enc1080.scaleResolutionDownBy).toBeUndefined();
  });

  it('downscales when the bitrate cannot carry the pixels', () => {
    // The headline case: 4K to 4 watchers on the default budget is 3 Mbps = 0.012 bpp.
    const scale = applyResolutionDerate(enc(3_000_000, 30), 'screen', '4K').scaleResolutionDownBy!;
    expect(scale).toBeGreaterThan(1);
    // Lands near 1080p, which is what that bitrate can actually hold.
    expect(2160 / scale).toBeGreaterThan(900);
    expect(2160 / scale).toBeLessThan(1200);
  });

  it('counts framerate, so 60 fps derates where 30 fps does not', () => {
    const at30 = applyResolutionDerate(enc(3_000_000, 30), 'screen', '1080p');
    const at60 = applyResolutionDerate(enc(3_000_000, 60), 'screen', '1080p');
    expect(at30.scaleResolutionDownBy).toBeUndefined();
    expect(at60.scaleResolutionDownBy).toBeGreaterThan(1);
  });

  it('holds camera to a looser floor than screen', () => {
    const bps = 2_100_000; // 0.034 bpp at 1080p30: past screen's deadband, inside camera's
    expect(applyResolutionDerate(enc(bps, 30), 'camera', '1080p').scaleResolutionDownBy)
      .toBeUndefined();
    expect(applyResolutionDerate(enc(bps, 30), 'screen', '1080p').scaleResolutionDownBy)
      .toBeGreaterThan(1);
  });

  it('caps the derate and never derates an uncapped encoding', () => {
    expect(applyResolutionDerate(enc(50_000, 60), 'screen', '4K').scaleResolutionDownBy).toBe(4);
    const uncapped = { maxFramerate: 30, degradationPreference: 'balanced' as const };
    expect(applyResolutionDerate(uncapped, 'screen', '4K')).toEqual(uncapped);
  });

  it('falls back to the 720p pixel count for an unknown resolution', () => {
    expect(applyResolutionDerate(enc(3_000_000, 30), 'screen', 'weird')).toEqual(
      applyResolutionDerate(enc(3_000_000, 30), 'screen', '720p'),
    );
  });
});

describe('computeStageEncoding', () => {
  it('composes tier cap, budget share and derate in that order', () => {
    const tier = computeVideoEncoding('screen', '4K', '30', 'high');
    const budgeted = applyUploadBudget(tier, 4, 12_000_000);
    expect(computeStageEncoding('screen', '4K', '30', 'high', 4, 12)).toEqual(
      applyResolutionDerate(budgeted, 'screen', '4K'),
    );
  });

  it('stops a higher resolution costing quality once the budget binds', () => {
    // The trap this exists for: at a fixed budget share more pixels meant fewer
    // bits each, so raising the setting made the picture strictly worse.
    const at1080 = computeStageEncoding('screen', '1080p', '30', 'high', 4, 12);
    const at4k = computeStageEncoding('screen', '4K', '30', 'high', 4, 12);
    expect(at4k.maxBitrate).toBe(at1080.maxBitrate); // the same share of the budget
    expect(2160 / (at4k.scaleResolutionDownBy ?? 1)).toBeGreaterThan(900);
  });

  it('leaves a comfortable stage untouched', () => {
    const solo = computeStageEncoding('screen', '1080p', '30', 'high', 1, 12);
    expect(solo.maxBitrate).toBe(4_500_000);
    expect(solo.scaleResolutionDownBy).toBeUndefined();
  });
});

describe('resolutionLabel', () => {
  it('keeps the preset name when nothing was derated', () => {
    expect(resolutionLabel('4K')).toBe('4K');
    expect(resolutionLabel('1080p', 1)).toBe('1080p');
  });

  it('reports the height actually encoded when derated', () => {
    expect(resolutionLabel('4K', 2)).toBe('1080p');
    expect(resolutionLabel('1080p', 4)).toBe('270p');
  });
});

describe('computeMeshEncoding', () => {
  it('makes both camera + screen thumbnails when we hold no stage', () => {
    const mesh = computeMeshEncoding('720p', '30', '1080p', '60', 'balanced', 'balanced', null, 0, 20, true);
    expect(mesh.camera).toEqual(computeVideoEncoding('camera', '720p', '30', 'balanced', 'thumbnail'));
    expect(mesh.screen).toEqual(computeVideoEncoding('screen', '1080p', '60', 'balanced', 'thumbnail'));
    expect(mesh.mic).toEqual(computeAudioEncoding('balanced'));
    expect(mesh.screenAudio).toEqual(computeScreenAudioEncoding());
  });

  it('promotes only the spotlighted kind to a budget-clamped stage encoding', () => {
    const mesh = computeMeshEncoding('720p', '30', '1080p', '60', 'high', 'high', 'screen', 3, 20, true);
    // Screen is the stage: the whole pipeline, budget split across 3 watchers.
    expect(mesh.screen).toEqual(
      { ...computeStageEncoding('screen', '1080p', '60', 'high', 3, 20), codec: 'H264' },
    );
    // Camera stays a thumbnail.
    expect(mesh.camera).toEqual(computeVideoEncoding('camera', '720p', '30', 'high', 'thumbnail'));
  });

  it('promotes the camera when it is the spotlighted kind', () => {
    const mesh = computeMeshEncoding('720p', '30', '1080p', '60', 'high', 'high', 'camera', 1, 20, true);
    expect(mesh.screen).toEqual(computeVideoEncoding('screen', '1080p', '60', 'high', 'thumbnail'));
    expect(mesh.camera.scaleResolutionDownBy).toBeUndefined(); // stage, not thumbnail
  });
});

describe('the stage codec', () => {
  it('puts H.264 on the screen stage only, with hardware', () => {
    const mesh = computeMeshEncoding('720p', '30', '1080p', '60', 'high', 'high', 'screen', 2, 20, true);
    expect(mesh.screen.codec).toBe('H264');
    expect(mesh.camera.codec).toBeUndefined();
  });

  it('puts H.264 on the camera stage only, with hardware', () => {
    const mesh = computeMeshEncoding('720p', '30', '1080p', '60', 'high', 'high', 'camera', 2, 20, true);
    expect(mesh.camera.codec).toBe('H264');
    expect(mesh.screen.codec).toBeUndefined();
  });

  it('sends no H.264 without hardware or without a stage', () => {
    for (const [stage, hw] of [['screen', false], ['camera', false], [null, true]] as const) {
      const mesh = computeMeshEncoding('720p', '30', '1080p', '60', 'high', 'high', stage, 2, 20, hw);
      expect(mesh.camera.codec).toBeUndefined();
      expect(mesh.screen.codec).toBeUndefined();
    }
  });
});

describe('pickCodec', () => {
  const vp8 = { mimeType: 'video/VP8', clockRate: 90000 } as RTCRtpCodec;
  const h264 = (fmtp: string) => ({ mimeType: 'video/H264', clockRate: 90000, sdpFmtpLine: fmtp }) as RTCRtpCodec;
  const base0 = h264('level-asymmetry-allowed=1;packetization-mode=0;profile-level-id=42001f');
  const base1 = h264('level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42001f');
  const high0 = h264('level-asymmetry-allowed=1;packetization-mode=0;profile-level-id=64001f');
  const high1 = h264('level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=64001f');
  const main1 = h264('level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=4d001f');
  const constrained1 = h264('level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f');

  it('prefers High profile with packetization-mode=1 over baseline', () => {
    expect(pickCodec([vp8, base0, base1, high0, high1], 'H264')).toBe(high1);
  });

  it('never returns packetization-mode=0, sending VP8 instead', () => {
    expect(pickCodec([vp8, base0, high0], 'H264')).toBe(vp8);
  });

  // A viewer with hardware acceleration off cannot receive High, so its link takes what is left.
  it('takes Main, then Baseline, without High, whatever order they were negotiated in', () => {
    expect(pickCodec([vp8, base1, constrained1, main1], 'H264')).toBe(main1);
    expect(pickCodec([vp8, constrained1, base1], 'H264')).toBe(base1);
  });

  // Measured: Constrained Baseline runs on OpenH264 even beside NVENC, which would end H.264 for the session.
  it('never picks Constrained Baseline, sending VP8 instead', () => {
    expect(pickCodec([vp8, constrained1], 'H264')).toBe(vp8);
  });

  it('returns the VP8 entry for VP8', () => {
    expect(pickCodec([base1, vp8, high1], 'VP8')).toBe(vp8);
  });

  it('returns undefined before negotiation', () => {
    expect(pickCodec([], 'H264')).toBeUndefined();
    expect(pickCodec([], 'VP8')).toBeUndefined();
  });
});

describe('softwareH264', () => {
  const report = (mimeType: string, powerEfficientEncoder?: boolean, frameHeight = 1080) => [
    { id: 'o', type: 'outbound-rtp', kind: 'video', codecId: 'c', powerEfficientEncoder, frameHeight },
    { id: 'c', type: 'codec', mimeType },
  ];

  it('is true for H.264 on a software encoder', () => {
    expect(softwareH264(report('video/H264', false))).toBe(true);
  });

  it('is false for H.264 too small for a hardware encoder, as a thumbnail to a peer without VP8 is', () => {
    expect(softwareH264(report('video/H264', false, 240))).toBe(false);
    expect(softwareH264(report('video/H264', false, 359))).toBe(false);
    expect(softwareH264(report('video/H264', false, 360))).toBe(true);
  });

  it('is false for H.264 on a hardware encoder', () => {
    expect(softwareH264(report('video/H264', true))).toBe(false);
  });

  it('is false for VP8 on a software encoder', () => {
    expect(softwareH264(report('video/VP8', false))).toBe(false);
  });

  it('is false when the encoder flag is absent', () => {
    expect(softwareH264(report('video/H264'))).toBe(false);
  });
});

describe('computeAudioEncoding', () => {
  it('pins every mic tier: mono, DTX on, explicitly capped', () => {
    // Every tier states a number: the tier that left this undefined fell back to
    // libwebrtc's 32 kbps default, i.e. below the tier beneath it (measured).
    for (const [tier, bps] of [
      ['high', 48_000],
      ['balanced', 40_000],
      ['saver', 24_000],
    ] as const) {
      const enc = computeAudioEncoding(tier);
      expect(enc.maxAverageBitrate).toBe(bps);
      expect(enc.stereo).toBe(false);
      expect(enc.dtx).toBe(true);
    }
  });

  it('is always capped; no tier may fall through to the codec default', () => {
    for (const tier of ['high', 'balanced', 'saver'] as const) {
      expect(computeAudioEncoding(tier).maxAverageBitrate).toBeGreaterThan(0);
    }
  });
});

describe('computeScreenAudioEncoding', () => {
  it('is stereo, DTX-free, and richer than any mic tier', () => {
    const enc = computeScreenAudioEncoding();
    expect(enc.stereo).toBe(true);
    expect(enc.dtx).toBe(false); // DTX chops music
    expect(enc.maxAverageBitrate).toBeGreaterThan(computeAudioEncoding('high').maxAverageBitrate);
  });

  it('does not vary with the mic tier: it is not a user setting', () => {
    expect(computeScreenAudioEncoding()).toEqual(computeScreenAudioEncoding());
  });
});

describe('formatBitrate', () => {
  it("renders 'Uncapped' for undefined", () => {
    expect(formatBitrate(undefined)).toBe('Uncapped');
  });

  it('renders Mbps with one decimal, trimming a trailing .0', () => {
    expect(formatBitrate(4_500_000)).toBe('4.5 Mbps');
    expect(formatBitrate(2_000_000)).toBe('2 Mbps');
    expect(formatBitrate(8_000_000)).toBe('8 Mbps');
  });

  it('renders sub-Mbps values as rounded kbps', () => {
    expect(formatBitrate(48_000)).toBe('48 kbps');
    expect(formatBitrate(24_000)).toBe('24 kbps');
  });
});
