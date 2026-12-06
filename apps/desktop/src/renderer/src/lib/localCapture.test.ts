// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetSettingsPatch, SETTINGS_BACKUP_KIND } from '@chickadee/shared';
import { installMediaDevices, latest, withDevices } from '../webrtc/rtcFakes';
import { joinRoom, leaveRoom, resetCurrentRoom } from './currentRoom';
import {
  holdMic,
  readLocalCapture,
  readOutbound,
  resetLocalCapture,
  setMicEnabled,
  startScreenShare,
  stopScreenShare,
  subscribeLocalCapture,
  subscribeOutbound,
  toggleCamera,
  voiceInput,
} from './localCapture';
import { readMicAnalyser, resetMicLevel } from './micLevel';
import { readSetting, writeSetting, writeSettings } from './settings';
import { importSettings } from './settingsBackup';
import { readToasts, resetToasts } from './toasts';
import { readTransmitting, resetTransmitting } from './transmit';

const { playCue } = vi.hoisted(() => ({ playCue: vi.fn(() => true) }));
vi.mock('./sfx', async (importOriginal) => ({ ...(await importOriginal<typeof import('./sfx')>()), playCue }));

/** Off, there is no AudioContext and the raw stream is sent, as jsdom has none; on, a fake graph records its volume and a fake voice bus is the stream sent. */
const graph = vi.hoisted(() => ({ on: false, built: [] as number[], outputs: [] as unknown[], buses: [] as { gate: { gain: { value: number; setTargetAtTime: ReturnType<typeof vi.fn>; cancelScheduledValues: ReturnType<typeof vi.fn> } }; stream: MediaStream; track: { stop: ReturnType<typeof vi.fn> } }[], ctx: { currentTime: 0 } as unknown as AudioContext, sources: [] as { connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> }[], gainNode: { gain: { value: 0 }, disconnect: () => {} }, analyserNode: { disconnect: () => {} } as unknown as AnalyserNode }));
vi.mock('./audioContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./audioContext')>()),
  getSharedAudioContext: () => (graph.on ? graph.ctx : null),
}));
vi.mock('../webrtc/mediaConstraints', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../webrtc/mediaConstraints')>()),
  createVoiceBus: (_ctx: AudioContext, open: boolean) => {
    const track = { stop: vi.fn(), enabled: true };
    const stream = { id: 'bus', getTracks: () => [track], getAudioTracks: () => [track], getVideoTracks: () => [] } as unknown as MediaStream;
    const gate = { gain: { value: open ? 1 : 0, setTargetAtTime: vi.fn(), cancelScheduledValues: vi.fn() } };
    graph.buses.push({ gate, stream, track });
    const destination = { id: 'destination' };
    return { gate, destination, stream };
  },
  createMicProcessingGraph: (_ctx: AudioContext, _stream: MediaStream, volume: number, output: unknown) => {
    graph.built.push(volume);
    graph.outputs.push(output);
    graph.gainNode.gain.value = volume;
    const source = { connect: vi.fn((n: unknown) => n), disconnect: vi.fn() };
    graph.sources.push(source);
    return { source, gainNode: graph.gainNode, analyserNode: graph.analyserNode };
  },
}));

const rnnoise = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock('./rnnoise', () => ({ createRnnoiseNode: (ctx: AudioContext) => rnnoise.create(ctx) }));

/** The next createRnnoiseNode call hands its settlers to the test. */
function controlledNode() {
  const node = { connect: vi.fn((n: unknown) => n), disconnect: vi.fn() };
  const settle = {} as { resolve: () => void; reject: (e: unknown) => void };
  rnnoise.create.mockImplementationOnce(
    () =>
      new Promise((resolve, reject) => {
        settle.resolve = () => resolve(node);
        settle.reject = reject;
      }),
  );
  return { node, settle };
}

/**
 * The real module over fake devices. Every writer of the input device and the
 * three processing switches (Settings, the control bar, Reset, Import) reaches the
 * live mic through the setting effects the module registers at import, and what
 * is open follows the current room by itself.
 */

const flush = async (): Promise<void> => {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
};

function fakeMic(id: string) {
  const track = {
    stop: vi.fn(),
    enabled: true,
    onended: null as (() => void) | null,
  };
  const stream = { id, getTracks: () => [track], getAudioTracks: () => [track], getVideoTracks: () => [], addTrack: vi.fn() };
  return { stream: stream as unknown as MediaStream, track };
}

/** Every mic getUserMedia call in order: the device it pinned ('' = system default) and its settlers. */
let requests: { deviceId: string; audio: MediaTrackConstraints; resolve: (s: MediaStream) => void; reject: (e: unknown) => void }[];

/** Devices that hand each mic request to the test to settle. */
function controlledMic(): void {
  installMediaDevices({
    getUserMedia: (c: MediaStreamConstraints) =>
      new Promise<MediaStream>((resolve, reject) => {
        const exact = ((c.audio as MediaTrackConstraints).deviceId as { exact?: string } | undefined)?.exact;
        requests.push({ deviceId: exact ?? '', audio: c.audio as MediaTrackConstraints, resolve, reject });
      }),
  });
  // jsdom has no AudioContext: the shared one logs and the raw-stream path runs.
  vi.spyOn(console, 'error').mockImplementation(() => {});
}

beforeEach(() => {
  resetLocalCapture();
  resetCurrentRoom();
  resetToasts();
  resetTransmitting();
  resetMicLevel();
  writeSettings({
    ...resetSettingsPatch(),
    spaces: [{ id: 's', name: 'S', rooms: ['room-1', 'room-2'].map((id) => ({ id, label: id, icon: 'i' })) }],
    activeSpaceId: 's',
  });
  requests = [];
  rnnoise.create.mockReset();
  rnnoise.create.mockReturnValue(new Promise(() => {}));
});

afterEach(() => {
  resetLocalCapture();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  graph.on = false;
  graph.built.length = 0;
  graph.outputs.length = 0;
  graph.buses.length = 0;
  graph.sources.length = 0;
});

/** The mic live on `deviceId`, held outside a room. */
async function liveMic(deviceId = '') {
  controlledMic();
  writeSettings({ inputDeviceId: deviceId });
  const release = holdMic();
  const initial = fakeMic('initial');
  requests.shift()!.resolve(initial.stream);
  await flush();
  return { initial, release };
}

describe('mic volume', () => {
  it('builds the graph at the stored volume and applies a change to the live gain without a render', async () => {
    graph.on = true;
    writeSetting('micVolume', 1.5);
    await liveMic();
    expect(graph.built).toEqual([1.5]);

    const seen = vi.fn();
    subscribeLocalCapture(seen);
    writeSetting('micVolume', 0.4);
    expect(graph.gainNode.gain.value).toBe(0.4);
    expect(seen).not.toHaveBeenCalled();
  });
});

describe('the mic analyser', () => {
  it('is published with the mic and withdrawn when the mic is released', async () => {
    graph.on = true;
    const { release } = await liveMic();
    expect(readMicAnalyser()).toBe(graph.analyserNode);

    release();
    expect(readMicAnalyser()).toBeNull();
  });
});

describe('input device', () => {
  it('switches the live mic when written, as the control bar and Settings do', async () => {
    const { initial } = await liveMic();

    writeSetting('inputDeviceId', 'usb');
    expect(requests.map((r) => r.deviceId)).toEqual(['usb']);
    const usb = fakeMic('usb');
    requests.shift()!.resolve(usb.stream);
    await flush();

    expect(readLocalCapture().mic).toBe(usb.stream);
    expect(readOutbound().mic).toBe(usb.stream);
    expect(initial.track.stop).toHaveBeenCalled();
  });

  it('switches back to the system default on Reset', async () => {
    await liveMic('usb');

    writeSettings(resetSettingsPatch());
    expect(requests.map((r) => r.deviceId)).toEqual(['']);
    const fallback = fakeMic('default');
    requests.shift()!.resolve(fallback.stream);
    await flush();

    expect(readLocalCapture().mic).toBe(fallback.stream);
  });

  it('applies a device written before the mic is open on its first acquisition', async () => {
    controlledMic();
    writeSetting('inputDeviceId', 'usb');
    expect(requests).toHaveLength(0);

    holdMic();
    expect(requests.map((r) => r.deviceId)).toEqual(['usb']);
  });

  it('stops a switch that a newer one superseded while it was acquiring', async () => {
    await liveMic();

    writeSetting('inputDeviceId', 'a');
    writeSetting('inputDeviceId', 'b');
    const [older, newer] = requests;
    const a = fakeMic('a');
    const b = fakeMic('b');
    // The superseded one lands last, which is when it would otherwise win.
    newer!.resolve(b.stream);
    await flush();
    older!.resolve(a.stream);
    await flush();

    expect(readLocalCapture().mic).toBe(b.stream);
    expect(a.track.stop).toHaveBeenCalled();
    expect(b.track.stop).not.toHaveBeenCalled();
  });

  it('reports no failure from a switch that a newer one superseded', async () => {
    await liveMic();

    writeSetting('inputDeviceId', 'busy');
    writeSetting('inputDeviceId', 'b');
    const [older, newer] = requests;
    newer!.resolve(fakeMic('b').stream);
    await flush();
    older!.reject(new DOMException('in use', 'NotReadableError'));
    await flush();

    expect(readToasts()).toEqual([]);
  });

  it('keeps only the newest mic when the device vanishes mid-switch', async () => {
    await liveMic();

    writeSetting('inputDeviceId', 'gone');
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

    expect(readLocalCapture().mic).toBe(current.stream);
    expect(superseded.track.stop).toHaveBeenCalled();
    expect(current.track.stop).not.toHaveBeenCalled();
  });

  it('opens a device picked after the mic failed', async () => {
    controlledMic();
    holdMic();
    requests.shift()!.reject(new DOMException('in use', 'NotReadableError'));
    await flush();
    expect(readLocalCapture().micFailed).toBe(true);

    writeSetting('inputDeviceId', 'usb');
    expect(requests.map((r) => r.deviceId)).toEqual(['usb']);
  });

  it('opens a device picked while the mic was opening once that open settles', async () => {
    controlledMic();
    holdMic();
    writeSetting('inputDeviceId', 'usb');
    requests.shift()!.resolve(fakeMic('default').stream);
    await flush();

    expect(requests.map((r) => r.deviceId)).toEqual(['usb']);
  });
});

describe('whether we transmit', () => {
  it('follows the mic without notifying the capture store', async () => {
    await liveMic();
    expect(readTransmitting()).toBe(true);
    const seen = vi.fn();
    subscribeLocalCapture(seen);

    setMicEnabled(false);
    expect(readTransmitting()).toBe(false);
    setMicEnabled(true);
    expect(readTransmitting()).toBe(true);
    expect(seen).not.toHaveBeenCalled();
  });

  it('stops when the mic dies or is released', async () => {
    const { initial, release } = await liveMic();
    initial.track.onended?.();
    expect(readTransmitting()).toBe(false);

    // The mic is still wanted, so a dead one is reopened at once.
    requests.shift()!.resolve(fakeMic('again').stream);
    await flush();
    expect(readTransmitting()).toBe(true);

    release();
    expect(readTransmitting()).toBe(false);
  });

  // The gate decides before any mic exists: at join the mic arrives after it.
  it('starts a mic acquired later in the state the gate last asked for', async () => {
    controlledMic();
    let release = (): void => {};
    const acquire = async (): Promise<ReturnType<typeof fakeMic>> => {
      release = holdMic();
      const mic = fakeMic('mic');
      requests.shift()!.resolve(mic.stream);
      await flush();
      return mic;
    };

    setMicEnabled(false);
    expect((await acquire()).track.enabled).toBe(false);
    expect(readTransmitting()).toBe(false);

    // A released mic leaves the decision standing for the next one.
    release();
    expect((await acquire()).track.enabled).toBe(false);

    // So does a failed one: the gate opened before the mic, then the first attempt failed.
    release();
    setMicEnabled(true);
    release = holdMic();
    requests.shift()!.reject(new Error('no device'));
    await flush();
    release();
    expect((await acquire()).track.enabled).toBe(true);
    expect(readTransmitting()).toBe(true);
  });
});

describe('the voice bus', () => {
  const bus = () => graph.buses[0]!;

  it('is Outbound.mic right after joining a room, before getUserMedia resolves', () => {
    graph.on = true;
    withDevices({ holdMic: true });
    joinRoom('room-1');

    expect(graph.buses).toHaveLength(1);
    expect(readOutbound().mic).toBe(bus().stream);
    expect(readLocalCapture().mic).toBeNull();
  });

  it('is built once and builds the device graph into its gate', async () => {
    graph.on = true;
    withDevices();
    joinRoom('room-1');
    await flush();

    expect(graph.buses).toHaveLength(1);
    expect(graph.outputs).toEqual([bus().gate]);
    expect(readLocalCapture().mic).toBe(bus().stream);
  });

  it('is the same stream across a device switch, a mic death and reopen, and a leave and rejoin', async () => {
    graph.on = true;
    const { captured } = withDevices();
    joinRoom('room-1');
    await flush();
    const stream = bus().stream;

    writeSetting('inputDeviceId', 'usb');
    await flush();
    expect(readOutbound().mic).toBe(stream);
    expect(graph.built).toHaveLength(2);

    latest(captured.mic, 'audio').onended?.(new Event('ended'));
    expect(readOutbound().mic).toBe(stream);
    expect(readLocalCapture().mic).toBeNull();
    await flush();
    expect(readOutbound().mic).toBe(stream);
    expect(readLocalCapture().mic).toBe(stream);

    leaveRoom();
    expect(readOutbound().mic).toBeNull();
    joinRoom('room-2');
    await flush();
    expect(readOutbound().mic).toBe(stream);
    expect(graph.buses).toHaveLength(1);
  });

  it('is the typed-speech input only while the bus is what we send', async () => {
    withDevices();
    joinRoom('room-1');
    await flush();
    expect(voiceInput()).toBeNull();
    leaveRoom();

    graph.on = true;
    joinRoom('room-1');
    await flush();
    expect(voiceInput()).toEqual({ id: 'destination' });

    leaveRoom();
    expect(voiceInput()).toBeNull();
  });

  it('is withdrawn when we leave', async () => {
    graph.on = true;
    withDevices();
    joinRoom('room-1');
    await flush();

    leaveRoom();
    expect(readOutbound().mic).toBeNull();
    expect(readLocalCapture().mic).toBeNull();
  });

  it('is still sent when getUserMedia rejects, while the device mic stays absent', async () => {
    graph.on = true;
    withDevices({ noMic: true });
    joinRoom('room-1');
    await flush();

    expect(readOutbound().mic).toBe(bus().stream);
    expect(readLocalCapture()).toMatchObject({ mic: null, micFailed: true });
  });

  it('ramps its gate with the gate decision, with or without a device mic', async () => {
    graph.on = true;
    withDevices({ noMic: true });
    joinRoom('room-1');
    await flush();
    const { gain } = bus().gate;

    setMicEnabled(false);
    expect(gain.setTargetAtTime).toHaveBeenLastCalledWith(0, 0, 0.004);
    expect(gain.cancelScheduledValues).toHaveBeenCalledWith(0);
    setMicEnabled(true);
    expect(gain.setTargetAtTime).toHaveBeenLastCalledWith(1, 0, 0.004);
    expect(readTransmitting()).toBe(false);
  });

  it('transmits only with a device mic installed and the gate open, and leaves track.enabled alone', async () => {
    graph.on = true;
    withDevices();
    joinRoom('room-1');
    await flush();
    expect(readTransmitting()).toBe(true);

    setMicEnabled(false);
    expect(readTransmitting()).toBe(false);
    expect(bus().gate.gain.setTargetAtTime).toHaveBeenLastCalledWith(0, 0, 0.004);
    setMicEnabled(true);
    expect(readTransmitting()).toBe(true);
    expect(bus().stream.getAudioTracks()[0]!.enabled).toBe(true);
  });

  it('opens closed when the gate asked for it before the bus existed', () => {
    graph.on = true;
    withDevices({ holdMic: true });
    setMicEnabled(false);
    joinRoom('room-1');

    expect(bus().gate.gain.value).toBe(0);
  });

  it('never has its tracks stopped by a switch, a death or a release', async () => {
    graph.on = true;
    const { captured } = withDevices();
    const release = holdMic();
    await flush();

    writeSetting('inputDeviceId', 'usb');
    await flush();
    latest(captured.mic, 'audio').onended?.(new Event('ended'));
    await flush();
    release();

    expect(bus().track.stop).not.toHaveBeenCalled();
  });
});

describe('processing switches', () => {
  it.each([
    ['noiseSuppression', 'off', { noiseSuppression: false }],
    ['echoCancellation', false, { echoCancellation: false }],
    ['autoGainControl', false, { autoGainControl: false }],
  ] as const)('%s reopens the live mic once with the new constraint', async (key, value, expected) => {
    const { initial } = await liveMic();

    writeSetting(key, value as never);
    await flush();

    expect(requests).toHaveLength(1);
    expect(requests[0].audio).toMatchObject(expected);
    requests.shift()!.resolve(fakeMic('next').stream);
    await flush();
    expect(initial.track.stop).toHaveBeenCalled();
    expect(readLocalCapture().mic).not.toBeNull();
  });

  it('go back to their defaults in ONE reopen on Reset', async () => {
    writeSettings({ noiseSuppression: 'off', echoCancellation: false, autoGainControl: false });
    await flush();
    const { initial } = await liveMic();

    writeSettings(resetSettingsPatch());
    await flush();

    expect(requests).toHaveLength(1);
    expect(requests[0].audio).toMatchObject({ noiseSuppression: true, echoCancellation: 'all', autoGainControl: true });
    requests.shift()!.resolve(fakeMic('next').stream);
    await flush();
    expect(initial.track.stop).toHaveBeenCalled();
  });

  it('reopen nothing when no mic is wanted', async () => {
    controlledMic();
    writeSettings({ noiseSuppression: 'off', echoCancellation: false, autoGainControl: false });
    await flush();

    expect(requests).toHaveLength(0);
  });

  // One switch off at a time, so a transposed argument to buildMicAudioConstraints fails.
  it('each open a new mic in their own constraint', async () => {
    const opened: MediaTrackConstraints[] = [];
    installMediaDevices({
      getUserMedia: (c: MediaStreamConstraints) => {
        opened.push(c.audio as MediaTrackConstraints);
        return Promise.resolve(fakeMic('mic').stream);
      },
    });
    for (const off of ['echoCancellation', 'autoGainControl', 'noiseSuppression'] as const) {
      writeSettings({
        echoCancellation: off !== 'echoCancellation',
        autoGainControl: off !== 'autoGainControl',
        noiseSuppression: off === 'noiseSuppression' ? 'off' : 'standard',
      });
      await flush();
      const release = holdMic();
      await flush();
      release();
    }

    expect(opened.map((c) => [c.echoCancellation, c.autoGainControl, c.noiseSuppression])).toEqual([
      [false, true, true],
      ['all', false, true],
      ['all', true, false],
    ]);
  });
});

describe('strong noise suppression', () => {
  it("routes source -> node -> gain only once the node loads, then drops Chromium's suppressor", async () => {
    graph.on = true;
    const { node, settle } = controlledNode();
    await liveMic();

    writeSetting('noiseSuppression', 'strong');
    await flush();
    expect(rnnoise.create).toHaveBeenCalledTimes(1);
    expect(graph.sources[0].connect).not.toHaveBeenCalledWith(node);
    expect(requests.at(-1)!.audio.noiseSuppression).toBe(true);
    requests.length = 0;

    settle.resolve();
    await flush();

    expect(graph.sources[0].connect).toHaveBeenLastCalledWith(node);
    expect(node.connect).toHaveBeenCalledWith(graph.gainNode);
    expect(requests).toHaveLength(1);
    expect(requests[0].audio.noiseSuppression).toBe(false);
  });

  it("opens a mic that starts while the node loads with Chromium's suppressor on", () => {
    graph.on = true;
    controlledNode();
    writeSetting('noiseSuppression', 'strong');
    controlledMic();
    holdMic();

    expect(rnnoise.create).toHaveBeenCalledTimes(1);
    expect(requests[0].audio.noiseSuppression).toBe(true);
  });

  it("goes back to Standard by routing source -> gain directly and re-enabling Chromium's suppressor", async () => {
    graph.on = true;
    const { node, settle } = controlledNode();
    await liveMic();
    writeSetting('noiseSuppression', 'strong');
    settle.resolve();
    await flush();
    requests.length = 0;

    writeSetting('noiseSuppression', 'standard');
    await flush();

    expect(graph.sources[0].connect).toHaveBeenLastCalledWith(graph.gainNode);
    expect(node.disconnect).toHaveBeenCalled();
    expect(requests).toHaveLength(1);
    expect(requests[0].audio.noiseSuppression).toBe(true);
  });

  it('Off opens and reopens with false and never loads the node', async () => {
    graph.on = true;
    writeSetting('noiseSuppression', 'off');
    await flush();
    controlledMic();
    holdMic();
    expect(requests[0].audio.noiseSuppression).toBe(false);
    const initial = fakeMic('initial');
    requests.shift()!.resolve(initial.stream);
    await flush();
    writeSetting('noiseSuppression', 'standard');
    writeSetting('noiseSuppression', 'off');
    await flush();

    expect(initial.track.stop).not.toHaveBeenCalled();
    expect(requests).toHaveLength(1);
    expect(requests[0].audio.noiseSuppression).toBe(false);
    expect(rnnoise.create).not.toHaveBeenCalled();
  });

  it("a failed load toasts, keeps Chromium's suppressor, and a later trigger retries", async () => {
    graph.on = true;
    const first = controlledNode();
    await liveMic();
    writeSetting('noiseSuppression', 'strong');
    first.settle.reject(new Error('no wasm'));
    await flush();

    expect(readToasts().map((t) => t.text)).toContain('Strong noise suppression could not start. Using Standard.');
    expect(requests.at(-1)!.audio.noiseSuppression).toBe(true);
    requests.length = 0;

    const second = controlledNode();
    writeSetting('noiseSuppression', 'standard');
    writeSetting('noiseSuppression', 'strong');
    second.settle.resolve();
    await flush();

    expect(rnnoise.create).toHaveBeenCalledTimes(2);
    expect(requests.at(-1)!.audio.noiseSuppression).toBe(false);
  });

  it('a device switch reroutes the new source through the same node', async () => {
    graph.on = true;
    const { node, settle } = controlledNode();
    await liveMic();
    writeSetting('noiseSuppression', 'strong');
    settle.resolve();
    await flush();

    requests.length = 0;
    writeSetting('inputDeviceId', 'usb');
    requests.shift()!.resolve(fakeMic('usb').stream);
    await flush();

    expect(graph.sources).toHaveLength(2);
    expect(graph.sources[0].disconnect).toHaveBeenCalled();
    expect(graph.sources[1].connect).toHaveBeenLastCalledWith(node);
    expect(node.connect).toHaveBeenLastCalledWith(graph.gainNode);
    expect(rnnoise.create).toHaveBeenCalledTimes(1);
  });

  it("without an AudioContext keeps Chromium's suppressor on and never loads", () => {
    writeSetting('noiseSuppression', 'strong');
    controlledMic();
    holdMic();

    expect(requests[0].audio.noiseSuppression).toBe(true);
    expect(rnnoise.create).not.toHaveBeenCalled();
  });
});

describe('Import', () => {
  it('reopens the mic once for the processing switches a backup carries, and never moves the mic device', async () => {
    await liveMic();

    // Hand-edited: the export policy refuses a device id even when the file carries one.
    importSettings(
      JSON.stringify({
        kind: SETTINGS_BACKUP_KIND,
        version: 1,
        exportedAt: '2026-09-18T00:00:00.000Z',
        settings: { inputDeviceId: 'usb', noiseSuppression: 'off', echoCancellation: false, autoGainControl: false },
      }),
    );

    await flush();

    expect(requests).toHaveLength(1);
    expect(requests[0].audio).toMatchObject({ noiseSuppression: false, echoCancellation: false, autoGainControl: false });
    expect(requests[0].deviceId).toBe('');
    expect(readSetting('inputDeviceId')).toBe('');
  });
});

describe('capture settings', () => {
  it('opens the chosen mic and camera, and forgets a choice whose device is gone', async () => {
    writeSettings({ inputDeviceId: 'gone-mic', cameraDeviceId: 'gone-cam' });
    const { captured } = withDevices({ gone: ['gone-mic', 'gone-cam'] });
    joinRoom('room-1');
    await flush();
    toggleCamera();
    await flush();

    expect(captured.mic).toHaveLength(1);
    expect(captured.camera).toHaveLength(1);
    expect(readLocalCapture().camera).not.toBeNull();
    expect(readSetting('inputDeviceId')).toBe('');
    expect(readSetting('cameraDeviceId')).toBe('');
  });
});

describe('when we leave the room', () => {
  it('releases the mic, camera and screen share', async () => {
    const { captured } = withDevices();
    joinRoom('room-1');
    toggleCamera();
    startScreenShare('window:1:0', true);
    await flush();
    expect(readLocalCapture()).toMatchObject({ micFailed: false });
    expect(readLocalCapture().mic).not.toBeNull();

    leaveRoom();

    expect(latest(captured.mic, 'audio').stop).toHaveBeenCalled();
    expect(latest(captured.camera, 'video').stop).toHaveBeenCalled();
    expect(latest(captured.screen, 'video').stop).toHaveBeenCalled();
    expect(readLocalCapture()).toEqual({ mic: null, micFailed: false, camera: null, screen: null, screenSource: null });
    expect(readOutbound()).toEqual({ mic: null, camera: null, screen: null });
  });

  it('stops the camera and screen share at once, and the mic only once Settings lets it go', async () => {
    const { captured } = withDevices();
    joinRoom('room-1');
    const release = holdMic();
    toggleCamera();
    startScreenShare('window:1:0', true);
    await flush();

    leaveRoom();
    expect(latest(captured.camera, 'video').stop).toHaveBeenCalled();
    expect(latest(captured.screen, 'video').stop).toHaveBeenCalled();
    expect(latest(captured.mic, 'audio').stop).not.toHaveBeenCalled();
    expect(readLocalCapture()).toMatchObject({ camera: null, screen: null });

    release();
    expect(latest(captured.mic, 'audio').stop).toHaveBeenCalled();
    expect(readLocalCapture().mic).toBeNull();
  });

  it('counts holds, and a release twice is a no-op', async () => {
    const { captured } = withDevices();
    const first = holdMic();
    const second = holdMic();
    await flush();
    expect(captured.mic).toHaveLength(1);

    first();
    first();
    expect(readLocalCapture().mic).not.toBeNull();
    second();
    expect(readLocalCapture().mic).toBeNull();
  });

  it('opens the mic for Settings outside a room', async () => {
    const { captured } = withDevices();
    holdMic();
    await flush();

    expect(captured.mic).toHaveLength(1);
    expect(readLocalCapture().mic?.getAudioTracks()).toEqual([latest(captured.mic, 'audio')]);
  });

  it('switches the device of a mic Settings kept', async () => {
    const { captured } = withDevices();
    joinRoom('room-1');
    holdMic();
    await flush();
    leaveRoom();

    writeSetting('inputDeviceId', 'usb');
    await flush();
    expect(captured.mic).toHaveLength(2);
    expect(readLocalCapture().mic?.getAudioTracks()).toEqual([latest(captured.mic, 'audio')]);
  });

  it('keeps the camera, the share and the mic across a direct room switch', async () => {
    const { captured } = withDevices();
    joinRoom('room-1');
    toggleCamera();
    startScreenShare('window:1:0', true);
    await flush();
    const before = readLocalCapture();

    joinRoom('room-2');
    await flush();
    expect(readLocalCapture()).toBe(before);
    expect(captured.mic).toHaveLength(1);
    expect(latest(captured.camera, 'video').stop).not.toHaveBeenCalled();
    expect(latest(captured.screen, 'video').stop).not.toHaveBeenCalled();
  });

  it('never starts a camera still opening when we leave while Settings holds the mic', async () => {
    const { captured, openCamera } = withDevices({ holdCamera: true });
    joinRoom('room-1');
    holdMic();
    await flush();

    toggleCamera();
    leaveRoom();
    openCamera();
    await flush();
    expect(readLocalCapture().camera).toBeNull();
    expect(readOutbound().camera).toBeNull();
    expect(latest(captured.camera, 'video').stop).toHaveBeenCalled();
  });

  it('stops a mic still opening when we leave and rejoin, keeping only the new one', async () => {
    const { captured, openMic } = withDevices({ holdMic: true });
    joinRoom('room-1');
    await flush();

    leaveRoom();
    joinRoom('room-2');
    await flush();
    openMic();
    openMic();
    await flush();
    expect(captured.mic).toHaveLength(2);
    expect(captured.mic[0]!.getTracks()[0]!.stop).toHaveBeenCalled();
    expect(readLocalCapture().mic?.getAudioTracks()).toEqual([latest(captured.mic, 'audio')]);
  });

  it('opens no camera outside a room, even once Settings holds the mic', async () => {
    const { captured } = withDevices();
    joinRoom('room-1');
    await flush();

    leaveRoom();
    holdMic();
    await flush();
    toggleCamera();
    await flush();
    expect(captured.camera).toHaveLength(0);
    expect(readLocalCapture().camera).toBeNull();
  });
});

describe('the camera', () => {
  it('cues a press that starts or stops it, and none where nothing can start', async () => {
    const { captured } = withDevices();
    playCue.mockClear();
    toggleCamera();
    await flush();
    expect(captured.camera).toHaveLength(0);
    expect(playCue).not.toHaveBeenCalled();

    joinRoom('room-1');
    await flush();
    toggleCamera();
    await flush();
    toggleCamera();
    expect(playCue.mock.calls).toEqual([['camera-on'], ['camera-off']]);
  });

  it('is cancelled by a press while it is opening', async () => {
    const { captured, openCamera } = withDevices({ holdCamera: true });
    joinRoom('room-1');
    await flush();

    toggleCamera();
    toggleCamera();
    openCamera();
    await flush();
    expect(readLocalCapture().camera).toBeNull();
    expect(readOutbound().camera).toBeNull();
    expect(latest(captured.camera, 'video').stop).toHaveBeenCalled();
  });

  it('restarts on a pick while live, and the stale fallback does not restart it twice', async () => {
    const { captured } = withDevices({ gone: ['gone-cam'] });
    joinRoom('room-1');
    toggleCamera();
    await flush();
    const first = latest(captured.camera, 'video');

    writeSetting('cameraDeviceId', 'cam-b');
    await flush();
    expect(captured.camera).toHaveLength(2);
    expect(first.stop).toHaveBeenCalled();

    writeSetting('cameraDeviceId', 'gone-cam');
    await flush();
    expect(captured.camera).toHaveLength(3);
    expect(readSetting('cameraDeviceId')).toBe('');
    expect(readLocalCapture().camera?.getVideoTracks()).toEqual([latest(captured.camera, 'video')]);
  });

  it('never publishes the camera as off across a pick, so a spotlighted camera keeps the stage', async () => {
    withDevices();
    joinRoom('room-1');
    toggleCamera();
    await flush();
    const before = readLocalCapture().camera;
    const seen: (MediaStream | null)[] = [];
    const stop = subscribeLocalCapture(() => seen.push(readLocalCapture().camera));
    const sent: (MediaStream | null)[] = [];
    const stopOutbound = subscribeOutbound((out) => sent.push(out.camera));

    writeSetting('cameraDeviceId', 'cam-b');
    await flush();
    stop();
    stopOutbound();

    expect(seen).not.toContain(null);
    expect(sent).not.toContain(null);
    expect(readLocalCapture().camera).not.toBe(before);
    expect(before!.getVideoTracks()[0]!.stop).toHaveBeenCalled();
  });

  it('turns the camera off when the camera a pick switched to fails to open', async () => {
    withDevices();
    joinRoom('room-1');
    toggleCamera();
    await flush();
    vi.spyOn(navigator.mediaDevices, 'getUserMedia').mockRejectedValueOnce(new DOMException('in use', 'NotReadableError'));

    writeSetting('cameraDeviceId', 'cam-b');
    await flush();

    expect(readLocalCapture().camera).toBeNull();
    expect(readOutbound().camera).toBeNull();
  });

  it('opens a camera picked while the camera was opening, discarding the old device', async () => {
    const { captured, openCamera } = withDevices({ holdCamera: true });
    joinRoom('room-1');
    toggleCamera();
    writeSetting('cameraDeviceId', 'cam-b');
    openCamera();
    await flush();
    openCamera();
    await flush();

    // The pick reopens on cam-b, as the mic does for a device written while its open is pending.
    expect(captured.camera).toHaveLength(2);
    expect(readLocalCapture().camera?.getVideoTracks()).toEqual([latest(captured.camera, 'video')]);
  });

  it('is stopped when the device ends it', async () => {
    withDevices();
    joinRoom('room-1');
    toggleCamera();
    await flush();

    readLocalCapture().camera!.getVideoTracks()[0]!.onended?.(new Event('ended'));
    expect(readLocalCapture().camera).toBeNull();
    expect(readOutbound().camera).toBeNull();
  });
});

describe('a missing mic', () => {
  it('is the only time devices are watched, since a watch starts Chromium video capture', async () => {
    withDevices();
    const watch = vi.spyOn(navigator.mediaDevices, 'addEventListener');
    const enumerate = vi.spyOn(navigator.mediaDevices, 'enumerateDevices');
    joinRoom('room-1');
    await flush();
    expect(readLocalCapture().mic).not.toBeNull();
    expect(watch).not.toHaveBeenCalled();
    expect(enumerate).not.toHaveBeenCalled();
  });

  it('is retried on a device change while the mic is wanted', async () => {
    const { plugMic, deviceChange } = withDevices({ noMic: true });
    joinRoom('room-1');
    await flush();
    expect(readLocalCapture()).toMatchObject({ mic: null, micFailed: true });

    plugMic();
    deviceChange();
    await flush();
    expect(readLocalCapture().mic).not.toBeNull();
    expect(readLocalCapture().micFailed).toBe(false);
  });

  it('is not retried once the mic is no longer wanted', async () => {
    const { captured, plugMic, deviceChange } = withDevices({ noMic: true });
    joinRoom('room-1');
    await flush();
    leaveRoom();

    plugMic();
    deviceChange();
    await flush();
    expect(captured.mic).toHaveLength(0);
    expect(readLocalCapture()).toMatchObject({ mic: null, micFailed: false });
  });

  it('is replaced at once when the open mic dies', async () => {
    const { captured } = withDevices();
    joinRoom('room-1');
    await flush();

    latest(captured.mic, 'audio').onended?.(new Event('ended'));
    await flush();
    expect(captured.mic).toHaveLength(2);
    expect(readLocalCapture().mic?.getAudioTracks()).toEqual([latest(captured.mic, 'audio')]);
    expect(readLocalCapture().micFailed).toBe(false);
    expect(readToasts().map((t) => t.text)).toContain('Microphone disconnected.');
  });
});

describe('the screen share', () => {
  const stopScreenAudioCapture = vi.fn();
  beforeEach(() => stopScreenAudioCapture.mockClear());

  /** Settles the pick that main is answering. */
  function pendingPick() {
    let answer: (mode: string) => void = () => {};
    const setShareSource = vi.fn(() => new Promise<string>((resolve) => (answer = resolve)));
    Object.assign(window.chickadee, { setShareSource, stopScreenAudioCapture });
    return { setShareSource, answer: (mode: string) => answer(mode) };
  }

  it('stops the native audio capture when the pick was torn down by a leave', async () => {
    const { captured } = withDevices();
    const pick = pendingPick();
    joinRoom('room-1');
    startScreenShare('window:1:0', true);
    leaveRoom();
    pick.answer('process');
    await flush();

    expect(stopScreenAudioCapture).toHaveBeenCalled();
    expect(latest(captured.screen, 'video').stop).toHaveBeenCalled();
    expect(readLocalCapture().screen).toBeNull();
    expect(readOutbound().screen).toBeNull();
  });

  it('stops it when getDisplayMedia fails after a process-audio pick', async () => {
    withDevices();
    Object.assign(window.chickadee, { stopScreenAudioCapture, setShareSource: vi.fn(() => Promise.resolve('process')) });
    vi.spyOn(navigator.mediaDevices, 'getDisplayMedia').mockRejectedValueOnce(new Error('denied'));
    joinRoom('room-1');
    startScreenShare('window:1:0', true);
    await flush();

    expect(stopScreenAudioCapture).toHaveBeenCalled();
    expect(readLocalCapture().screen).toBeNull();
  });

  const SOUNDLESS = "Couldn't capture this window's sound, so you're sharing video only.";

  it("shares a window's video and says so when its own sound can't be captured", async () => {
    withDevices();
    Object.assign(window.chickadee, { stopScreenAudioCapture, setShareSource: vi.fn(() => Promise.resolve('none')) });
    const display = vi.spyOn(navigator.mediaDevices, 'getDisplayMedia');
    joinRoom('room-1');
    startScreenShare('window:1:0', true);
    await flush();

    expect(display).toHaveBeenCalledWith(expect.objectContaining({ audio: false }));
    expect(readLocalCapture().screen).not.toBeNull();
    expect(readToasts().map((t) => t.text)).toContain(SOUNDLESS);
  });

  it('says nothing about sound that was not asked for', async () => {
    withDevices();
    Object.assign(window.chickadee, { stopScreenAudioCapture, setShareSource: vi.fn(() => Promise.resolve('none')) });
    joinRoom('room-1');
    startScreenShare('window:1:0', false);
    await flush();

    expect(readLocalCapture().screen).not.toBeNull();
    expect(readToasts().map((t) => t.text)).not.toContain(SOUNDLESS);
  });

  it('ignores a second pick while the first is in flight', async () => {
    withDevices();
    const { setShareSource, answer } = pendingPick();
    joinRoom('room-1');
    startScreenShare('screen:1', false);
    startScreenShare('screen:2', false);
    answer('none');
    await flush();

    expect(setShareSource).toHaveBeenCalledTimes(1);
  });

  it('starts only in a room', async () => {
    const { captured } = withDevices();
    startScreenShare('screen:1', false);
    await flush();

    expect(captured.screen).toHaveLength(0);
    expect(readLocalCapture().screen).toBeNull();
  });

  describe('a source switch', () => {
    const rawOf = (stream: MediaStream) => stream.getTracks();

    function processAudio() {
      const generators: { stop: ReturnType<typeof vi.fn>; kind: string }[] = [];
      vi.stubGlobal(
        'MediaStreamTrackGenerator',
        class {
          kind = 'audio';
          id = `gen-${generators.length}`;
          stop = vi.fn();
          writable = { getWriter: () => ({ write: () => Promise.resolve(), close: () => Promise.resolve() }) };
          constructor() {
            generators.push(this);
          }
        },
      );
      return generators;
    }

    async function sharing(mode: string) {
      const devices = withDevices();
      const setShareSource = vi.fn(() => Promise.resolve(mode));
      Object.assign(window.chickadee, {
        stopScreenAudioCapture,
        setShareSource,
        onScreenAudioFrame: () => vi.fn(),
        onScreenAudioCaptureEnded: () => vi.fn(),
      });
      joinRoom('room-1');
      startScreenShare('screen:1', true);
      await flush();
      return { ...devices, setShareSource };
    }

    it('keeps the wire stream, swaps in the new tracks and stops the old capture', async () => {
      const { captured } = await sharing('system');
      const wire = readOutbound().screen!;
      const first = rawOf(captured.screen[0]!);
      const sent: (MediaStream | null)[] = [];
      const off = subscribeOutbound((out) => sent.push(out.screen));

      startScreenShare('screen:2', true);
      await flush();
      off();

      expect(readOutbound().screen).toBe(wire);
      expect(sent).toEqual([wire]);
      expect(wire.getTracks()).toEqual(rawOf(captured.screen[1]!));
      for (const track of first) expect(track.stop).toHaveBeenCalled();
      expect(readLocalCapture().screenSource).toBe('screen:2');
      expect(readLocalCapture().screen).toBe(captured.screen[1]);
    });

    it('keeps the process-audio generator from window to window, and drops it for none', async () => {
      const generators = processAudio();
      const { captured, setShareSource } = await sharing('process');
      const wire = readOutbound().screen!;
      expect(generators).toHaveLength(1);

      startScreenShare('window:2:0', true);
      await flush();
      expect(generators).toHaveLength(1);
      expect(wire.getTracks()).toContain(generators[0]);
      expect(generators[0]!.stop).not.toHaveBeenCalled();
      expect(wire.getTracks()).toHaveLength(rawOf(captured.screen[1]!).length + 1);

      setShareSource.mockResolvedValueOnce('none');
      startScreenShare('screen:1', false);
      await flush();
      expect(wire.getTracks()).not.toContain(generators[0]);
      expect(generators[0]!.stop).toHaveBeenCalled();
    });

    it('ends the share when the new capture fails', async () => {
      const { setShareSource } = await sharing('system');
      setShareSource.mockResolvedValueOnce('none');
      vi.spyOn(navigator.mediaDevices, 'getDisplayMedia').mockRejectedValueOnce(new Error('denied'));
      startScreenShare('screen:2', false);
      await flush();

      expect(readLocalCapture().screen).toBeNull();
      expect(readOutbound().screen).toBeNull();
    });

    it('discards the new capture when the share is stopped meanwhile', async () => {
      const { captured } = await sharing('system');
      const pick = pendingPick();
      startScreenShare('screen:2', false);
      stopScreenShare();
      pick.answer('system');
      await flush();

      expect(readLocalCapture().screen).toBeNull();
      for (const track of rawOf(captured.screen[1]!)) expect(track.stop).toHaveBeenCalled();
    });
  });

  it('records the share as stopped, and sends the same wire stream after a restart', async () => {
    withDevices();
    joinRoom('room-1');
    startScreenShare('screen:1', false);
    await flush();
    const wire = readOutbound().screen;
    expect(wire?.id).toMatch(/^stream-/);
    expect(readLocalCapture().screen).not.toBeNull();

    stopScreenShare();
    expect(readOutbound().screen).toBeNull();
    expect(readLocalCapture().screen).toBeNull();

    startScreenShare('screen:1', false);
    await flush();
    expect(readOutbound().screen).toBe(wire);
  });
});
