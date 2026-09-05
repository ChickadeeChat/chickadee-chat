import { describe, it, expect } from 'vitest';
import { deriveMediaProfile, encodingSignature, mediaSettingsSignature, type MediaSettings } from './mediaProfile';

const BASE: MediaSettings = {
  noiseSuppression: true,
  echoCancellation: true,
  autoGainControl: true,
  inputDeviceId: 'mic-1',
  micVolume: 1,
  cameraDeviceId: '',
  cameraResolution: '720p',
  cameraFramerate: '30',
  screenResolution: '1080p',
  screenFramerate: '60',
  videoQuality: 'high',
  audioQuality: 'high',
  stageKind: null,
  stageWatcherCount: 0,
  uploadBudgetBps: 12_000_000,
};

describe('deriveMediaProfile', () => {
  it('pins the selected input device and mirrors the processing flags', () => {
    const c = deriveMediaProfile({ ...BASE, noiseSuppression: false }).micConstraintsFor('mic-1');
    expect(c.deviceId).toEqual({ exact: 'mic-1' });
    expect(c.noiseSuppression).toBe(false);
    expect(c.echoCancellation).toBe(true);
  });

  it('an empty deviceId keeps the processing flags but pins no device', () => {
    // The retry after a device disappears must not re-pin the id that failed.
    const c = deriveMediaProfile({ ...BASE, autoGainControl: false }).micConstraintsFor('');
    expect(c.deviceId).toBeUndefined();
    expect(c.autoGainControl).toBe(false);
  });

  it('camera and screen capture resolve independently', () => {
    const p = deriveMediaProfile({
      ...BASE,
      cameraResolution: '480p',
      cameraFramerate: '15',
      screenResolution: '1440p',
      screenFramerate: '60',
    });
    expect(p.cameraConstraintsFor('').frameRate).toEqual({ ideal: 15 });
    expect(p.screenConstraints.frameRate).toEqual({ ideal: 60 });
    expect(p.cameraConstraintsFor('').width).not.toEqual(p.screenConstraints.width);
  });

  it('falls back to the per-kind default resolution for an unknown value', () => {
    const p = deriveMediaProfile({ ...BASE, cameraResolution: 'nonsense', screenResolution: 'nonsense' });
    expect(p.cameraConstraintsFor('').height).toEqual({ ideal: 720 });
    expect(p.screenConstraints.height).toEqual({ ideal: 1080 });
  });

  it('pins the chosen camera, and the retry after it vanishes pins nothing', () => {
    const p = deriveMediaProfile({ ...BASE, cameraDeviceId: 'cam-1' });
    expect(p.cameraConstraintsFor('cam-1').deviceId).toEqual({ exact: 'cam-1' });
    expect(p.cameraConstraintsFor('').deviceId).toBeUndefined();
    // The screen path never takes a device and must not inherit the camera's.
    expect(p.screenConstraints.deviceId).toBeUndefined();
  });

  it('keeps the settings it was derived from, so a fast-path setter can re-derive', () => {
    const p = deriveMediaProfile(BASE);
    expect(p.settings).toEqual(BASE);
    expect(deriveMediaProfile({ ...p.settings, micVolume: 2 }).micVolume).toBe(2);
  });

  it('carries the stage role into the encoding', () => {
    const off = deriveMediaProfile(BASE);
    const on = deriveMediaProfile({ ...BASE, stageKind: 'screen', stageWatcherCount: 2 });
    expect(on.encoding).not.toEqual(off.encoding);
  });

  it('divides the upload budget between stage watchers', () => {
    const one = deriveMediaProfile({ ...BASE, stageKind: 'screen', stageWatcherCount: 1 });
    const four = deriveMediaProfile({ ...BASE, stageKind: 'screen', stageWatcherCount: 4 });
    expect(four.encoding.screen.maxBitrate!).toBeLessThan(one.encoding.screen.maxBitrate!);
  });
});

describe('mediaSettingsSignature', () => {
  it('is stable for equal values in a different object', () => {
    expect(mediaSettingsSignature({ ...BASE })).toBe(mediaSettingsSignature({ ...BASE }));
  });

  it('changes for every field that affects capture or encoding', () => {
    const base = mediaSettingsSignature(BASE);
    const variants: Partial<MediaSettings>[] = [
      { noiseSuppression: false },
      { echoCancellation: false },
      { autoGainControl: false },
      { inputDeviceId: 'mic-2' },
      { micVolume: 1.5 },
      { cameraDeviceId: 'cam-2' },
      { cameraResolution: '1080p' },
      { cameraFramerate: '60' },
      { screenResolution: '720p' },
      { screenFramerate: '30' },
      { videoQuality: 'saver' },
      { audioQuality: 'saver' },
      { stageKind: 'camera' },
      { stageWatcherCount: 3 },
      { uploadBudgetBps: 0 },
    ];
    for (const v of variants) {
      expect(mediaSettingsSignature({ ...BASE, ...v }), JSON.stringify(v)).not.toBe(base);
    }
  });

  it('covers every field of MediaSettings', () => {
    // A field added to MediaSettings but not to the signature would silently
    // stop reaching the mesh: the profile would never be re-derived for it.
    const base = mediaSettingsSignature(BASE);
    for (const key of Object.keys(BASE) as (keyof MediaSettings)[]) {
      const v = BASE[key];
      const changed = typeof v === 'boolean' ? !v
        : typeof v === 'number' ? v + 7
        : v === null ? 'camera'
        : `${v}-x`;
      expect(
        mediaSettingsSignature({ ...BASE, [key]: changed } as MediaSettings),
        `"${key}" is missing from mediaSettingsSignature`,
      ).not.toBe(base);
    }
  });
});

describe('encodingSignature', () => {
  it('ignores the mic and capture-device fields', () => {
    // Sender parameters get re-applied on every change of this signature, so a
    // mic-volume drag must not appear in it.
    const base = encodingSignature(BASE);
    for (const v of [
      { micVolume: 2 },
      { inputDeviceId: 'mic-9' },
      // A camera pick must not push setParameters to every link either.
      { cameraDeviceId: 'cam-9' },
      { noiseSuppression: false },
      { echoCancellation: false },
      { autoGainControl: false },
    ] as Partial<MediaSettings>[]) {
      expect(encodingSignature({ ...BASE, ...v }), JSON.stringify(v)).toBe(base);
    }
  });

  it('changes for every input that alters the encoding', () => {
    const base = encodingSignature(BASE);
    for (const v of [
      { cameraResolution: '1080p' },
      { cameraFramerate: '60' },
      { screenResolution: '720p' },
      { screenFramerate: '30' },
      { videoQuality: 'saver' },
      { audioQuality: 'saver' },
      { stageKind: 'camera' },
      { stageWatcherCount: 3 },
      { uploadBudgetBps: 0 },
    ] as Partial<MediaSettings>[]) {
      expect(encodingSignature({ ...BASE, ...v }), JSON.stringify(v)).not.toBe(base);
    }
  });
});
