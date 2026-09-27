// @vitest-environment jsdom
import { cleanup, renderHook, act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClientMessage, Peer, ServerMessage } from '@chickadee/shared';
import { FakeMediaStream, FakePeerConnection, installRtcFakes, lastPeerConnection } from '../webrtc/rtcFakes';
import { HEALTH_TICK_MS, MESH_CONNECT_TIMEOUT_MS } from '../webrtc/connectionHealthPolicy';
import { deriveMediaProfile, type MediaSettings } from '../webrtc/mediaProfile';
import { resetPresence, writePresence } from '../lib/presence';
import { usePeerMesh } from './usePeerMesh';
import type { ConnectionStatus } from './useSignaling';

/**
 * Hook-level tests for the mesh's link lifecycle.
 *
 * The escalation ladder itself is proved in connectionHealthPolicy.test.ts; what
 * is exercised here is the wiring around it — what feeds it `packetsNow`, and
 * whether its verdict actually reaches restartIce and the relink teardown. That
 * half had no coverage, and it is where the pure ladder's guarantees are either
 * honoured or quietly dropped.
 *
 * usePeerMesh takes three methods off `signaling` and reads the status and the
 * roster from the presence store, so the transport fake is small;
 * RTCPeerConnection comes from the shared rtcFakes, the same way
 * useSignaling.test.ts stubs WebSocket. A mirror set on the Local Peer is logged
 * as the message it goes out as, beside everything sent directly.
 */

const peer = (id: string): Peer =>
  ({ id, userId: `u-${id}`, displayName: id, videoSubscriptions: [], wantsVideo: false }) as unknown as Peer;

/** A peer subscribed to us; a docked one hears our share's audio but renders no video. */
const viewer = (id: string, docked = false): Peer => ({ ...peer(id), videoSubscriptions: ['u-me'], wantsVideo: !docked });

function setup(status: ConnectionStatus = 'connected', media = {} as MediaSettings) {
  writePresence((s) => ({ ...s, status }));
  const listeners = new Set<(msg: ServerMessage) => void>();
  const sent: ClientMessage[] = [];
  const base = {
    send: (msg: ClientMessage) => void sent.push(msg),
    setMirror: (type: string, payload: object) => void sent.push({ type, ...payload } as ClientMessage),
    subscribe: (fn: (msg: ServerMessage) => void) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };

  const view = renderHook(() =>
    usePeerMesh(base as unknown as Parameters<typeof usePeerMesh>[0], {
      iceServers: [],
      media,
      userId: 'u-me',
    }),
  );

  const deliver = (msg: ServerMessage): void => {
    act(() => {
      for (const fn of listeners) fn(msg);
    });
  };

  /**
   * The roster the hook sees as presence. Load-bearing: the reconcile backstop
   * closes any link whose peer is absent from it, so a test that only delivers
   * a welcome without setting this has its links swept ~10s later.
   */
  const setPeers = (peers: Peer[]): void => {
    act(() => writePresence((s) => ({ ...s, peers })));
  };
  return { view, deliver, sent, setPeers };
}

const welcome = (peers: Peer[], selfId = 'self-1'): ServerMessage =>
  ({ type: 'welcome', selfId, peers, rooms: [] }) as unknown as ServerMessage;

/** Let the awaited ensureLocalStream() settle so links are actually built. */
const settle = async (): Promise<void> => {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
};

let made = 0;
const track = (kind: 'audio' | 'video'): MediaStreamTrack =>
  ({ kind, id: `${kind}-${(made += 1)}`, stop: vi.fn(), enabled: true, onended: null, contentHint: '' }) as unknown as MediaStreamTrack;

/**
 * A mic, a camera and a window to share. Each capture is a fresh stream of fresh
 * tracks, kept in order. With `holdMic` the mic opens only on `openMic()`; with
 * `noMic` there is none until `plugMic()`.
 */
function withDevices({ holdMic = false, noMic = false } = {}) {
  const captured = { mic: [] as MediaStream[], camera: [] as MediaStream[], screen: [] as MediaStream[] };
  const held: (() => void)[] = [];
  let missing = noMic;
  const capture = (kind: keyof typeof captured, tracks: MediaStreamTrack[]): MediaStream => {
    const stream = new FakeMediaStream(tracks) as unknown as MediaStream;
    captured[kind].push(stream);
    return stream;
  };
  vi.stubGlobal('MediaStream', FakeMediaStream);
  Object.defineProperty(globalThis.navigator, 'mediaDevices', {
    configurable: true,
    value: {
      getUserMedia: (c: MediaStreamConstraints) => {
        if (c.video) return Promise.resolve(capture('camera', [track('video')]));
        if (missing) return Promise.reject(new DOMException('no mic', 'NotFoundError'));
        if (!holdMic) return Promise.resolve(capture('mic', [track('audio')]));
        return new Promise<MediaStream>((resolve) => held.push(() => resolve(capture('mic', [track('audio')]))));
      },
      getDisplayMedia: () => Promise.resolve(capture('screen', [track('video'), track('audio')])),
      enumerateDevices: () => Promise.resolve([]),
    },
  });
  // 'system': the display capture carries the share's audio itself.
  window.chickadee = { setShareSource: () => Promise.resolve('system') } as unknown as typeof window.chickadee;
  // jsdom has no AudioContext: the shared one logs, and the raw mic stream is sent.
  vi.spyOn(console, 'error').mockImplementation(() => {});
  return {
    captured,
    openMic: () => held.shift()?.(),
    plugMic: () => {
      missing = false;
    },
  };
}

/** The newest capture's track of `kind`. */
const latest = (streams: MediaStream[], kind: 'audio' | 'video'): MediaStreamTrack =>
  streams.at(-1)!.getTracks().find((t) => t.kind === kind)!;

/** The track each of a connection's senders carries now; null is a held line. */
const sending = (pc: FakePeerConnection): (MediaStreamTrack | null)[] => pc.senders.map((s) => s.track);

const flush = async (): Promise<void> => {
  await act(async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  });
};

let restore: () => void;

beforeEach(() => {
  resetPresence();
  restore = installRtcFakes();
  // No mic in jsdom: the hook is designed to fall through to listen-only rather
  // than skip link creation, which is exactly the path under test here.
  Object.defineProperty(globalThis.navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: () => Promise.reject(new Error('no mic')), enumerateDevices: () => Promise.resolve([]) },
  });
});

afterEach(() => {
  cleanup();
  restore();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('link lifecycle', () => {
  it('opens one connection per peer in the welcome roster', async () => {
    const { deliver, setPeers } = setup();
    setPeers([peer('a'), peer('b')]);
    deliver(welcome([peer('a'), peer('b')]));
    await settle();
    expect(FakePeerConnection.instances).toHaveLength(2);
  });

  it('closes a link when its peer leaves', async () => {
    const { deliver, setPeers } = setup();
    setPeers([peer('a')]);
    deliver(welcome([peer('a')]));
    await settle();
    const pc = FakePeerConnection.instances[0]!;

    deliver({ type: 'peer-left', peerId: 'a' } as unknown as ServerMessage);
    expect(pc.closed).toBe(true);
  });

  it('rebuilds every link on a reconnect welcome, since our id is fresh', async () => {
    const { deliver, setPeers } = setup();
    setPeers([peer('a'), peer('b')]);
    deliver(welcome([peer('a'), peer('b')]));
    await settle();
    const first = [...FakePeerConnection.instances];

    deliver(welcome([peer('a'), peer('b')], 'self-2'));
    await settle();

    expect(first.every((pc) => pc.closed)).toBe(true);
    expect(FakePeerConnection.instances).toHaveLength(4);
  });

  // A room change keeps our id and the Peer behind it, which the new room learns
  // from peer-joined; a reconnect's join carries the profile as it is now.
  it('never tells the room our profile, after a room change or a reconnect', async () => {
    const { deliver, setPeers, sent } = setup();
    const told = (): string[] =>
      sent.map((m) => m.type).filter((t) => ['avatar-state', 'voice-state', 'accent-state'].includes(t));
    setPeers([peer('a')]);
    deliver(welcome([peer('a')]));
    await settle();
    const inFirstRoom = FakePeerConnection.instances[0]!;

    setPeers([peer('b')]);
    deliver(welcome([peer('b')]));
    await settle();
    // The links still go, since the room we left holds none of these peers.
    expect(inFirstRoom.closed).toBe(true);
    expect(FakePeerConnection.instances).toHaveLength(2);
    expect(told()).toEqual([]);

    deliver(welcome([peer('b')], 'self-2'));
    await settle();
    expect(told()).toEqual([]);
  });

  it('drops only its own half on an inbound relink, and waits for the offer', async () => {
    const { deliver, setPeers } = setup();
    setPeers([peer('a'), peer('b')]);
    deliver(welcome([peer('a'), peer('b')]));
    await settle();
    const [pcA, pcB] = FakePeerConnection.instances;

    deliver({ type: 'relink', from: 'a' } as unknown as ServerMessage);
    await settle();

    expect(pcA!.closed).toBe(true);
    expect(pcB!.closed).toBe(false);
    // Deliberately NOT rebuilt here: the sender's fresh offer follows on the
    // same socket and recreates it. Building one now would race that offer with
    // a second connection.
    expect(FakePeerConnection.instances).toHaveLength(2);
  });

  it('rebuilds a relinked peer from its own side if the offer never arrives', async () => {
    vi.useFakeTimers();
    const { deliver, setPeers } = setup();
    setPeers([peer('a')]);
    deliver(welcome([peer('a')]));
    await settle();

    deliver({ type: 'relink', from: 'a' } as unknown as ServerMessage);
    await settle();
    expect(FakePeerConnection.instances).toHaveLength(1);

    // The reconcile backstop: a peer still in presence with no link gets one.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(MESH_CONNECT_TIMEOUT_MS * 2);
    });
    expect(FakePeerConnection.instances.length).toBeGreaterThan(1);
  });
});

describe('our own mirrors', () => {
  it('announces the camera as it starts and as it stops', async () => {
    withDevices();
    const { view, sent } = setup();
    sent.length = 0;
    const camera = (): boolean[] => sent.flatMap((m) => (m.type === 'cam-state' ? [m.on] : []));

    act(() => view.result.current.toggleCamera());
    await flush();
    expect(view.result.current.cameraEnabled).toBe(true);
    expect(camera()).toEqual([true]);

    act(() => view.result.current.toggleCamera());
    expect(camera()).toEqual([true, false]);
  });

  // Teardown stops the camera without going through its stop, and whatever the
  // Local Peer last recorded is what the next socket is told.
  it('records the camera off when the mesh is torn down', async () => {
    const { captured } = withDevices();
    const { view, sent } = setup();
    const camera = (): boolean[] => sent.flatMap((m) => (m.type === 'cam-state' ? [m.on] : []));

    act(() => view.result.current.toggleCamera());
    await flush();
    act(() => view.result.current.teardown());
    expect(camera().at(-1)).toBe(false);
    expect(latest(captured.camera, 'video').stop).toHaveBeenCalled();
  });

  it('leaves telling a new socket about the camera to the Local Peer', async () => {
    withDevices();
    const { view, deliver, sent } = setup();
    deliver(welcome([]));
    await flush();
    act(() => view.result.current.toggleCamera());
    await flush();

    const before = sent.length;
    deliver(welcome([], 'self-2'));
    await flush();
    expect(sent.slice(before).filter((m) => m.type === 'cam-state')).toEqual([]);
  });
});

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

/**
 * What each link sends, asserted on the senders of the connections themselves,
 * so it holds whichever module decides it.
 */
describe('what each peer is sent', () => {
  /** In a room with `peers`, the mic open and one connection per peer, in roster order. */
  async function inRoom(peers: Peer[], { media, noMic }: { media?: MediaSettings; noMic?: boolean } = {}) {
    const devices = withDevices({ noMic });
    const room = setup('connected', media);
    room.setPeers(peers);
    room.deliver(welcome(peers));
    await flush();
    return { ...room, ...devices, pcs: [...FakePeerConnection.instances] };
  }
  const offer = (from: string): ServerMessage =>
    ({ type: 'offer', from, sdp: { type: 'offer', sdp: 'v=0\r\n' } }) as unknown as ServerMessage;
  const sinkState = (from: string, wantsVideo: boolean): ServerMessage =>
    ({ type: 'sink-state', from, subscriptions: ['u-me'], wantsVideo }) as unknown as ServerMessage;

  type View = ReturnType<typeof setup>['view'];
  const startCamera = async (view: View): Promise<void> => {
    act(() => view.result.current.toggleCamera());
    await flush();
  };
  const startShare = async (view: View): Promise<void> => {
    act(() => view.result.current.startScreenShare('window:1:0', true));
    await flush();
  };

  // Their offer lands while our mic is still opening, leaving a receive-only mic line.
  it("gives a mic that opens after a peer's offer that offer's line", async () => {
    const { captured, openMic } = withDevices({ holdMic: true });
    const { deliver, setPeers } = setup();
    setPeers([peer('a')]);
    deliver(welcome([peer('a')]));
    deliver(offer('a'));
    await flush();
    openMic();
    await flush();

    expect(FakePeerConnection.instances).toHaveLength(1);
    expect(sending(lastPeerConnection())).toEqual([latest(captured.mic, 'audio')]);
  });

  it('sends the camera only to a peer who watches us, from the moment they start', async () => {
    const { view, deliver, captured, pcs: [a, b] } = await inRoom([viewer('a'), peer('b')]);
    await startCamera(view);
    const camera = latest(captured.camera, 'video');
    expect(sending(a!)).toContain(camera);
    expect(sending(b!)).not.toContain(camera);

    deliver(sinkState('b', true));
    expect(sending(b!)).toContain(camera);
  });

  it("sends a share's audio to everyone subscribed and its video only to those watching", async () => {
    const { view, captured, pcs: [watching, docked, other] } = await inRoom([viewer('a'), viewer('c', true), peer('b')]);
    await startShare(view);
    const video = latest(captured.screen, 'video');
    const audio = latest(captured.screen, 'audio');

    expect(sending(watching!)).toEqual(expect.arrayContaining([video, audio]));
    expect(sending(docked!)).toContain(audio);
    expect(sending(docked!)).not.toContain(video);
    expect(sending(other!)).toEqual([latest(captured.mic, 'audio')]);
  });

  it('holds video from a viewer who docks, keeping every line, the voice and the game audio', async () => {
    const { view, deliver, captured, pcs: [a] } = await inRoom([viewer('a')]);
    await startCamera(view);
    await startShare(view);
    expect(a!.senders).toHaveLength(4);

    deliver(sinkState('a', false));
    expect(sending(a!)).toEqual([latest(captured.mic, 'audio'), null, latest(captured.screen, 'audio'), null]);
  });

  it('reuses one line per kind when the camera and the share restart', async () => {
    const { view, captured, pcs: [a] } = await inRoom([viewer('a')]);
    await startCamera(view);
    await startShare(view);
    const lines = [...a!.senders];

    act(() => view.result.current.toggleCamera());
    act(() => view.result.current.stopScreenShare());
    expect(sending(a!)).toEqual([latest(captured.mic, 'audio'), null, null, null]);

    await startCamera(view);
    await startShare(view);
    expect(a!.senders.map((s) => lines.indexOf(s))).toEqual([0, 1, 2, 3]);
    expect(sending(a!)).toEqual([
      latest(captured.mic, 'audio'),
      latest(captured.camera, 'video'),
      latest(captured.screen, 'audio'),
      latest(captured.screen, 'video'),
    ]);
  });

  it('brings a peer who joins or relinks mid-call up to the camera and the share', async () => {
    const { view, deliver, setPeers, captured } = await inRoom([viewer('a')]);
    await startCamera(view);
    await startShare(view);
    const everything = [
      latest(captured.mic, 'audio'),
      latest(captured.camera, 'video'),
      latest(captured.screen, 'audio'),
      latest(captured.screen, 'video'),
    ];

    setPeers([viewer('a'), viewer('c')]);
    deliver({ type: 'peer-joined', peer: viewer('c') } as unknown as ServerMessage);
    expect(sending(lastPeerConnection())).toHaveLength(4);
    expect(sending(lastPeerConnection())).toEqual(expect.arrayContaining(everything));

    deliver({ type: 'relink', from: 'a' } as unknown as ServerMessage);
    deliver(offer('a'));
    await flush();
    expect(sending(lastPeerConnection())).toHaveLength(4);
    expect(sending(lastPeerConnection())).toEqual(expect.arrayContaining(everything));
  });

  // A viewer groups tracks by stream id and plays voice from the camera's stream.
  it('adds a camera started after a mic switch to the stream the voice went out under', async () => {
    const { view, deliver, captured, pcs: [a, b] } = await inRoom([viewer('a'), peer('b')]);
    act(() => view.result.current.setInputDevice('usb'));
    await flush();
    await startCamera(view);
    deliver(sinkState('b', true));

    expect(captured.mic).toHaveLength(2);
    for (const pc of [a!, b!]) {
      const [voice, camera] = pc.senders;
      expect(sending(pc)).toEqual([latest(captured.mic, 'audio'), latest(captured.camera, 'video')]);
      expect(camera!.streams.map((s) => s.id)).toEqual(voice!.streams.map((s) => s.id));
    }
  });

  it('sends a camera without a mic, and shows it in our own view', async () => {
    const { view, captured, pcs: [a] } = await inRoom([viewer('a')], { noMic: true });
    await startCamera(view);
    const camera = latest(captured.camera, 'video');

    expect(view.result.current.cameraEnabled).toBe(true);
    expect(view.result.current.localCameraStream?.getVideoTracks()).toEqual([camera]);
    expect(sending(a!)).toEqual([camera]);
  });

  it("sends a mic that opens after the camera under the camera's stream id", async () => {
    const { view, deliver, captured, plugMic, pcs: [a, b] } = await inRoom([viewer('a'), peer('b')], { noMic: true });
    await startCamera(view);
    plugMic();
    act(() => view.result.current.prepareMedia());
    await flush();
    deliver(sinkState('b', true));

    for (const pc of [a!, b!]) {
      expect(sending(pc)).toHaveLength(2);
      expect(sending(pc)).toEqual(expect.arrayContaining([latest(captured.mic, 'audio'), latest(captured.camera, 'video')]));
      expect(new Set(pc.senders.map((s) => s.streams[0]?.id)).size).toBe(1);
    }
  });

  it("caps every line at its kind's encoding", async () => {
    const { view, pcs: [a] } = await inRoom([viewer('a')], { media: MEDIA });
    await startCamera(view);
    await startShare(view);
    const { encoding } = deriveMediaProfile(MEDIA);
    const caps = [
      encoding.mic.maxAverageBitrate,
      encoding.camera.maxBitrate,
      encoding.screenAudio.maxAverageBitrate,
      encoding.screen.maxBitrate,
    ];

    expect(caps.every((cap) => typeof cap === 'number')).toBe(true);
    expect(a!.senders.map((s) => s.parameters.encodings[0]!.maxBitrate)).toEqual(caps);
  });
});

describe('what we receive', () => {
  // A peer whose mic opens after their camera sends it under the camera's stream id.
  it('reports a voice that joins a camera stream already playing, in the same stream', async () => {
    const { view, deliver, setPeers } = setup();
    setPeers([peer('a')]);
    deliver(welcome([peer('a')]));
    await settle();
    const pc = lastPeerConnection();
    const video = track('video');
    const theirs = new FakeMediaStream([video]) as unknown as MediaStream;

    act(() => pc.ontrack?.({ streams: [theirs] }));
    expect(view.result.current.remote.a?.cameraStream).toBe(theirs);
    expect(view.result.current.remote.a?.cameraAudioId).toBeNull();

    const voice = track('audio');
    theirs.addTrack(voice);
    act(() => pc.ontrack?.({ streams: [theirs] }));
    expect(view.result.current.remote.a?.cameraStream).toBe(theirs);
    expect(view.result.current.remote.a?.cameraAudioId).toBe(voice.id);
  });
});

describe('health monitor wiring', () => {
  it('restarts ICE on a link whose packets freeze, then relinks it', async () => {
    vi.useFakeTimers();
    const { deliver, sent, setPeers } = setup();
    setPeers([peer('a')]);
    deliver(welcome([peer('a')]));
    await settle();

    const pc = FakePeerConnection.instances[0]!;
    pc.setConnectionState('connected');
    // One live sample first: the ladder only escalates a link it has seen
    // receiving, so a peer with no mic sender is never dragged through it.
    pc.inboundAudioPackets = 10;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(HEALTH_TICK_MS);
    });
    expect(pc.restartIceCalls).toBe(0);

    // Now freeze the count. Opus DTX means even a muted peer emits comfort
    // noise, so a flat count is transport death rather than silence.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(MESH_CONNECT_TIMEOUT_MS);
    });
    expect(pc.restartIceCalls).toBeGreaterThan(0);

    // Still frozen after the restart: escalate to a scoped relink, which asks
    // the far end to drop its half rather than rebuilding the whole mesh.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(MESH_CONNECT_TIMEOUT_MS * 2);
    });
    expect(sent.some((m) => m.type === 'relink')).toBe(true);
    expect(sent.some((m) => m.type === 'relink')).toBe(true);
  });

  it('does not poll while the signaling socket is down', async () => {
    vi.useFakeTimers();
    const { deliver, setPeers } = setup('reconnecting');
    setPeers([peer('a')]);
    deliver(welcome([peer('a')]));
    await settle();
    const pc = FakePeerConnection.instances[0]!;
    pc.setConnectionState('connected');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(MESH_CONNECT_TIMEOUT_MS * 3);
    });
    // Restart and relink both need the relay, so the mesh idles by design.
    expect(pc.restartIceCalls).toBe(0);
  });
});
