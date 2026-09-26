// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readSettingsBackup, resetSettingsPatch, SETTINGS_BACKUP_KIND } from '@chickadee/shared';
import { onSettingChange, readSetting, writeSetting, writeSettings } from '../lib/settings';
import { readTransmitting, resetTransmitting } from '../lib/transmit';
import { deriveMediaProfile, type MediaSettings } from '../webrtc/mediaProfile';
import type { PeerLink } from '../webrtc/peerLink';
import { useLocalMedia, type LocalMediaArgs } from './useLocalMedia';

/**
 * The mic settings as App binds them: every writer of the input device and the
 * three processing switches (Settings, the control bar, Reset, Import) reaches
 * the live mic through the store's setting effects rather than through a handler
 * beside one control.
 */

const MEDIA: MediaSettings = {
  noiseSuppression: true,
  echoCancellation: true,
  autoGainControl: true,
  inputDeviceId: '',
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
  uploadBudgetBps: 0,
};

function fakeMic(id: string) {
  const track = {
    stop: vi.fn(),
    applyConstraints: vi.fn((_constraints: MediaTrackConstraints) => Promise.resolve()),
    enabled: true,
    onended: null as (() => void) | null,
  };
  const stream = { id, getTracks: () => [track], getAudioTracks: () => [track], addTrack: vi.fn() };
  return { stream: stream as unknown as MediaStream, track };
}

/** Every constraint applied to a live mic, merged; the call count says whether any repeated. */
const applied = (mic: ReturnType<typeof fakeMic>): MediaTrackConstraints =>
  Object.assign({}, ...mic.track.applyConstraints.mock.calls.map(([constraints]) => constraints));

/** Every getUserMedia call in order: the device it pinned ('' = system default) and its settlers. */
let requests: { deviceId: string; resolve: (s: MediaStream) => void; reject: (e: unknown) => void }[];

beforeEach(() => {
  requests = [];
  Object.defineProperty(globalThis.navigator, 'mediaDevices', {
    configurable: true,
    value: {
      getUserMedia: (c: MediaStreamConstraints) =>
        new Promise<MediaStream>((resolve, reject) => {
          const exact = ((c.audio as MediaTrackConstraints).deviceId as { exact?: string } | undefined)?.exact;
          requests.push({ deviceId: exact ?? '', resolve, reject });
        }),
    },
  });
  // jsdom has no AudioContext: the shared one logs and the raw-stream path runs.
  vi.spyOn(console, 'error').mockImplementation(() => {});
  resetTransmitting();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const flush = async (): Promise<void> => {
  await act(async () => {
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
  });
};

/** useLocalMedia plus App's binding lines, with the mic already live on `deviceId`. */
async function liveMic(deviceId = '') {
  writeSettings({ inputDeviceId: deviceId, noiseSuppression: true, echoCancellation: true, autoGainControl: true });
  const link = { pc: { getSenders: () => [{}] }, setLocalAudioTrack: vi.fn() };
  const args: LocalMediaArgs = {
    linksRef: { current: new Map([['peer', link as unknown as PeerLink]]) },
    profileRef: { current: deriveMediaProfile({ ...MEDIA, inputDeviceId: deviceId }) },
    videoTrackRef: { current: null },
    micVolume: 1,
    disposedRef: { current: false },
    // What App's onInputDeviceStale does.
    onInputDeviceStaleRef: { current: () => writeSetting('inputDeviceId', '') },
  };
  let renders = 0;
  const { result } = renderHook(() => {
    renders += 1;
    const media = useLocalMedia(args);
    useEffect(() => onSettingChange('inputDeviceId', media.setInputDevice), [media.setInputDevice]);
    useEffect(() => onSettingChange('noiseSuppression', media.setNoiseSuppression), [media.setNoiseSuppression]);
    useEffect(() => onSettingChange('echoCancellation', media.setEchoCancellation), [media.setEchoCancellation]);
    useEffect(() => onSettingChange('autoGainControl', media.setAutoGainControl), [media.setAutoGainControl]);
    return media;
  });

  act(() => result.current.prepareMedia());
  const initial = fakeMic('initial');
  requests.shift()!.resolve(initial.stream);
  await flush();
  return { result, link, initial, renders: () => renders };
}

describe('input device', () => {
  it('switches the live mic when written, as the control bar and Settings do', async () => {
    const { result, link, initial } = await liveMic();

    act(() => writeSetting('inputDeviceId', 'usb'));
    expect(requests.map((r) => r.deviceId)).toEqual(['usb']);
    const usb = fakeMic('usb');
    requests.shift()!.resolve(usb.stream);
    await flush();

    expect(result.current.localStream).toBe(usb.stream);
    expect(link.setLocalAudioTrack).toHaveBeenCalledWith(usb.track, usb.stream);
    expect(initial.track.stop).toHaveBeenCalled();
  });

  it('switches back to the system default on Reset', async () => {
    const { result } = await liveMic('usb');

    act(() => writeSettings(resetSettingsPatch()));
    expect(requests.map((r) => r.deviceId)).toEqual(['']);
    const fallback = fakeMic('default');
    requests.shift()!.resolve(fallback.stream);
    await flush();

    expect(result.current.localStream).toBe(fallback.stream);
  });

  it('stops a switch that a newer one superseded while it was acquiring', async () => {
    const { result } = await liveMic();

    act(() => writeSetting('inputDeviceId', 'a'));
    act(() => writeSetting('inputDeviceId', 'b'));
    const [older, newer] = requests;
    const a = fakeMic('a');
    const b = fakeMic('b');
    // The superseded one lands last, which is when it would otherwise win.
    newer!.resolve(b.stream);
    await flush();
    older!.resolve(a.stream);
    await flush();

    expect(result.current.localStream).toBe(b.stream);
    expect(a.track.stop).toHaveBeenCalled();
    expect(b.track.stop).not.toHaveBeenCalled();
  });

  it('reports no failure from a switch that a newer one superseded', async () => {
    const { result } = await liveMic();

    act(() => writeSetting('inputDeviceId', 'busy'));
    act(() => writeSetting('inputDeviceId', 'b'));
    const [older, newer] = requests;
    newer!.resolve(fakeMic('b').stream);
    await flush();
    older!.reject(new DOMException('in use', 'NotReadableError'));
    await flush();

    expect(result.current.micError).toBeNull();
  });

  it('keeps only the newest mic when the device vanishes mid-switch', async () => {
    const { result } = await liveMic();

    act(() => writeSetting('inputDeviceId', 'gone'));
    requests.shift()!.reject(new DOMException('gone', 'NotFoundError'));
    await flush();

    // The fallback clears the saved id, and that write re-enters the switch
    // before the fallback's own request goes out.
    expect(readSetting('inputDeviceId')).toBe('');
    expect(requests.map((r) => r.deviceId)).toEqual(['', '']);
    const [fromWrite, fromFallback] = requests;
    const current = fakeMic('from-write');
    const superseded = fakeMic('from-fallback');
    fromWrite!.resolve(current.stream);
    await flush();
    fromFallback!.resolve(superseded.stream);
    await flush();

    expect(result.current.localStream).toBe(current.stream);
    expect(superseded.track.stop).toHaveBeenCalled();
    expect(current.track.stop).not.toHaveBeenCalled();
  });
});

describe('links that exist before the mic opens', () => {
  it('get the mic through PeerLink, a listen-only link and one built from a peer offer alike', async () => {
    const fromOffer = { pc: { getSenders: () => [{}], addTrack: vi.fn() }, setLocalAudioTrack: vi.fn() };
    const listenOnly = { pc: { getSenders: () => [], addTrack: vi.fn() }, setLocalAudioTrack: vi.fn() };
    const args: LocalMediaArgs = {
      linksRef: { current: new Map([['a', fromOffer], ['b', listenOnly]] as unknown as [string, PeerLink][]) },
      profileRef: { current: deriveMediaProfile(MEDIA) },
      videoTrackRef: { current: null },
      micVolume: 1,
      disposedRef: { current: false },
      onInputDeviceStaleRef: { current: undefined },
    };
    const { result } = renderHook(() => useLocalMedia(args));

    act(() => result.current.prepareMedia());
    const mic = fakeMic('mic');
    requests.shift()!.resolve(mic.stream);
    await flush();

    for (const link of [fromOffer, listenOnly]) {
      expect(link.setLocalAudioTrack).toHaveBeenCalledWith(mic.track, mic.stream);
      expect(link.pc.addTrack).not.toHaveBeenCalled();
    }
  });
});

describe('whether we transmit', () => {
  it('follows the mic without re-rendering the host', async () => {
    const { result, renders } = await liveMic();
    expect(readTransmitting()).toBe(true);
    const before = renders();

    act(() => result.current.setMicEnabled(false));
    expect(readTransmitting()).toBe(false);
    act(() => result.current.setMicEnabled(true));
    expect(readTransmitting()).toBe(true);
    expect(renders()).toBe(before);
  });

  it('stops when the mic dies or is released', async () => {
    const { result, initial } = await liveMic();
    act(() => initial.track.onended?.());
    expect(readTransmitting()).toBe(false);

    act(() => result.current.prepareMedia());
    requests.shift()!.resolve(fakeMic('again').stream);
    await flush();
    expect(readTransmitting()).toBe(true);

    act(() => result.current.resetLocalMedia());
    expect(readTransmitting()).toBe(false);
  });

  // The gate decides before any mic exists: at join the mic arrives after it.
  it('starts a mic acquired later in the state the gate last asked for', async () => {
    const args: LocalMediaArgs = {
      linksRef: { current: new Map() },
      profileRef: { current: deriveMediaProfile(MEDIA) },
      videoTrackRef: { current: null },
      micVolume: 1,
      disposedRef: { current: false },
      onInputDeviceStaleRef: { current: undefined },
    };
    const { result } = renderHook(() => useLocalMedia(args));
    const acquire = async (): Promise<ReturnType<typeof fakeMic>> => {
      act(() => result.current.prepareMedia());
      const mic = fakeMic('mic');
      requests.shift()!.resolve(mic.stream);
      await flush();
      return mic;
    };

    act(() => result.current.setMicEnabled(false));
    expect((await acquire()).track.enabled).toBe(false);
    expect(readTransmitting()).toBe(false);

    // A released mic leaves the decision standing for the next one.
    act(() => result.current.resetLocalMedia());
    expect((await acquire()).track.enabled).toBe(false);

    // So does a failed one: the gate opened before the mic, then the first attempt failed.
    act(() => result.current.resetLocalMedia());
    act(() => result.current.setMicEnabled(true));
    act(() => result.current.prepareMedia());
    requests.shift()!.reject(new Error('no device'));
    await flush();
    expect((await acquire()).track.enabled).toBe(true);
    expect(readTransmitting()).toBe(true);
  });
});

describe('processing switches', () => {
  it('apply to the live mic when written, as the Settings toggles do', async () => {
    const { initial } = await liveMic();

    act(() => writeSetting('noiseSuppression', false));
    act(() => writeSetting('echoCancellation', false));
    act(() => writeSetting('autoGainControl', false));

    expect(applied(initial)).toEqual({ noiseSuppression: false, echoCancellation: false, autoGainControl: false });
    expect(initial.track.applyConstraints).toHaveBeenCalledTimes(3);
    expect(requests).toHaveLength(0);
  });

  it('go back to their defaults on the live mic on Reset', async () => {
    const { initial } = await liveMic();
    act(() => writeSettings({ noiseSuppression: false, echoCancellation: false, autoGainControl: false }));
    initial.track.applyConstraints.mockClear();

    act(() => writeSettings(resetSettingsPatch()));

    expect(applied(initial)).toEqual({ noiseSuppression: true, echoCancellation: true, autoGainControl: true });
    expect(initial.track.applyConstraints).toHaveBeenCalledTimes(3);
  });
});

describe('Import', () => {
  it('applies the processing switches a backup carries, and never moves the mic device', async () => {
    const { initial } = await liveMic();

    // Hand-edited: the export policy refuses a device id even when the file carries one.
    const restored = readSettingsBackup({
      kind: SETTINGS_BACKUP_KIND,
      version: 1,
      exportedAt: '2026-09-18T00:00:00.000Z',
      settings: { inputDeviceId: 'usb', noiseSuppression: false, echoCancellation: false, autoGainControl: false },
    });
    act(() => writeSettings(restored!));

    expect(applied(initial)).toEqual({ noiseSuppression: false, echoCancellation: false, autoGainControl: false });
    expect(initial.track.applyConstraints).toHaveBeenCalledTimes(3);
    expect(requests).toHaveLength(0);
    expect(readSetting('inputDeviceId')).toBe('');
  });
});
