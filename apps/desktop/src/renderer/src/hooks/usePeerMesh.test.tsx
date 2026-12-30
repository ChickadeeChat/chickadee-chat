// @vitest-environment jsdom
import { cleanup, renderHook, act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClientMessage, ServerMessage } from '@chickadee/shared';
import type { SeenPeer } from '../lib/peerBoxes';
import {
  FakeMediaStream,
  FakePeerConnection,
  installMediaDevices,
  installRtcFakes,
  lastPeerConnection,
  latest,
  sending,
  track,
  withDevices,
} from '../webrtc/rtcFakes';
import {
  HEALTH_TICK_MS,
  ICE_RESTART_VERIFY_MS,
  MAX_RELINK_ATTEMPTS,
  MESH_CONNECT_TIMEOUT_MS,
  PRESENCE_GRACE_MS,
  RELINK_VERIFY_MS,
  STALL_AFTER_MS,
} from '../webrtc/connectionHealthPolicy';
import { OFFER_RESEND_MS } from '../webrtc/peerLink';
import { WEAK_FLIP_TICKS } from '../webrtc/linkQualityPolicy';
import { useLinkQuality } from '../lib/linkQuality';
import { computeMeshEncoding } from '../webrtc/encodingParams';
import { REHOME_FOLLOW_MS, REHOME_GRACE_MS } from '../webrtc/meshLogic';
import { resetPresence, writePresence } from '../lib/presence';
import { joinRoom, leaveRoom, readCurrentRoom, resetCurrentRoom } from '../lib/currentRoom';
import { holdMic, readLocalCapture, resetLocalCapture, startScreenShare, stopScreenShare, toggleCamera } from '../lib/localCapture';
import { readRemoteMedia, resetRemoteMedia } from '../lib/remoteMedia';
import { writeSetting, writeSettings } from '../lib/settings';
import type { StageKind } from '../lib/stage';
import { usePeerMesh } from './usePeerMesh';
import type { ConnectionStatus } from './useSignaling';

// The verdict itself is proved in spaceCipher.test.ts; here it is whatever each test says.
const gate = vi.hoisted(() => ({
  verdicts: {} as Record<string, string>,
  listeners: new Set<() => void>(),
}));
vi.mock('../lib/spaceCipher', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/spaceCipher')>()),
  linkVerdict: (p: { userId: string }) => gate.verdicts[p.userId] ?? 'allow',
  // Sealing itself is proved in spaceCipher.test.ts: here a box is the payload's JSON, and junk opens to null.
  sealSignal: (_to: string, _type: string, _requestId: string | null, payload: object, send: (box: string) => void) => send(JSON.stringify(payload)),
  openSignal: (_from: string, _type: string, _requestId: string | null, box: string, deliver: (payload: object | null) => void) => {
    try {
      deliver(JSON.parse(box) as object);
    } catch {
      deliver(null);
    }
  },
  onLinkVerdicts: (listener: () => void) => {
    gate.listeners.add(listener);
    return () => gate.listeners.delete(listener);
  },
}));
// The network check would open a real probe connection among the fake links.
const health = vi.hoisted(() => ({ playCue: vi.fn(), checkNetwork: vi.fn() }));
vi.mock('../lib/sfx', async (importOriginal) => ({ ...(await importOriginal<typeof import('../lib/sfx')>()), playCue: health.playCue }));
vi.mock('../lib/natCheck', async (importOriginal) => ({ ...(await importOriginal<typeof import('../lib/natCheck')>()), checkNetwork: health.checkNetwork }));

/**
 * Hook-level tests for the mesh's link lifecycle.
 *
 * The escalation ladder itself is proved in connectionHealthPolicy.test.ts; what
 * is exercised here is the wiring around it, what feeds it `packetsNow`, and
 * whether its verdict actually reaches restartIce and the relink teardown. That
 * half had no coverage, and it is where the pure ladder's guarantees are either
 * honoured or quietly dropped.
 *
 * usePeerMesh takes three methods off `signaling` and reads the status and the
 * roster from the presence store, so the transport fake is small;
 * RTCPeerConnection comes from the shared rtcFakes, the same way
 * useSignaling.test.ts stubs WebSocket. A mirror set on the Local SeenPeer is logged
 * as the message it goes out as, beside everything sent directly.
 */

const peer = (id: string): SeenPeer =>
  ({ id, userId: `u-${id}`, displayName: id, videoSubscriptions: [], wantsVideo: false }) as unknown as SeenPeer;

/** A peer subscribed to us; a docked one hears our share's audio but renders no video. */
const viewer = (id: string, docked = false): SeenPeer => ({ ...peer(id), videoSubscriptions: ['u-me'], wantsVideo: !docked });

/** The settings the mesh reads from the store. */
const STORED = {
  noiseSuppression: 'standard',
  echoCancellation: true,
  autoGainControl: true,
  inputDeviceId: '',
  cameraDeviceId: '',
  cameraResolution: '720p',
  cameraFramerate: '30',
  screenResolution: '1080p',
  screenFramerate: '60',
  videoQuality: 'high',
  audioQuality: 'high',
  uploadBudgetMbps: 0,
  hardwareAcceleration: true,
} as const;

/** In a room, the mesh with its transport. */
function setup(
  status: ConnectionStatus = 'connected',
  { stageKind }: { stageKind?: StageKind } = {},
) {
  // Our stage, as the room's spotlight names it.
  writePresence((s) => ({ ...s, status, ...(stageKind && { selfId: 'self-1', spotlightHolderId: 'self-1', spotlightKind: stageKind }) }));
  joinRoom('room-1');
  const listeners = new Set<(msg: ServerMessage) => void>();
  const sent: ClientMessage[] = [];
  const told = new Map<string, string>();
  const base = {
    send: (msg: ClientMessage) => void sent.push(msg),
    // The Local SeenPeer sends a mirror only when its value changed.
    setMirror: (type: string, payload: object) => {
      const key = JSON.stringify(payload);
      if (told.get(type) === key) return;
      told.set(type, key);
      sent.push({ type, ...payload } as ClientMessage);
    },
    subscribe: (fn: (msg: ServerMessage) => void) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };

  renderHook(() =>
    usePeerMesh(base as unknown as Parameters<typeof usePeerMesh>[0], {
      iceServers: [],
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
  const setPeers = (peers: SeenPeer[]): void => {
    act(() => writePresence((s) => ({ ...s, peers })));
  };
  return { deliver, sent, setPeers };
}

const welcome = (peers: SeenPeer[], selfId = 'self-1'): ServerMessage =>
  ({ type: 'welcome', selfId, peers, rooms: [] }) as unknown as ServerMessage;

/** A welcome of a fresh Space join, the only kind a re-home follows. */
const freshWelcome = (peers: SeenPeer[], selfId = 'self-1'): ServerMessage =>
  ({ type: 'welcome', selfId, peers, rooms: [], ownerId: null }) as unknown as ServerMessage;

/** Flush the microtasks and React updates a delivered message starts. */
const settle = async (): Promise<void> => {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
};

const flush = async (): Promise<void> => {
  await act(async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  });
};

let restore: () => void;

beforeEach(() => {
  gate.verdicts = {};
  health.playCue.mockClear();
  health.checkNetwork.mockClear();
  resetPresence();
  resetLocalCapture();
  resetCurrentRoom();
  resetRemoteMedia();
  writeSettings({
    ...STORED,
    spaces: [{ id: 's', name: 'S', rooms: ['room-1', 'room-2'].map((id) => ({ id, label: id, icon: 'i' })) }],
    activeSpaceId: 's',
  });
  restore = installRtcFakes();
  // No mic in jsdom: the hook is designed to fall through to listen-only rather
  // than skip link creation, which is exactly the path under test here.
  installMediaDevices({ getUserMedia: () => Promise.reject(new Error('no mic')) });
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

  it('rebuilds every link on a fresh-join welcome that follows no reconnect, since our id is fresh', async () => {
    const { deliver, setPeers } = setup();
    setPeers([peer('a'), peer('b')]);
    deliver(welcome([peer('a'), peer('b')]));
    await settle();
    const first = [...FakePeerConnection.instances];

    deliver(freshWelcome([peer('a'), peer('b')], 'self-2'));
    await settle();

    expect(first.every((pc) => pc.closed)).toBe(true);
    expect(FakePeerConnection.instances).toHaveLength(4);
  });

  // A room change keeps our id and the SeenPeer behind it, which the new room learns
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

  // 'self-1' sorts before 'y' and 'z', so we are the polite end of both pairs.
  it('as the polite end, drops only its own half on an inbound relink, and waits for the offer', async () => {
    const { deliver, setPeers } = setup();
    setPeers([peer('y'), peer('z')]);
    deliver(welcome([peer('y'), peer('z')]));
    await settle();
    const [pcY, pcZ] = FakePeerConnection.instances;

    deliver({ type: 'relink', from: 'y' } as unknown as ServerMessage);
    await settle();

    expect(pcY!.closed).toBe(true);
    expect(pcZ!.closed).toBe(false);
    // Deliberately NOT rebuilt here: the sender's fresh offer follows on the
    // same socket and recreates it. Building one now would race that offer with
    // a second connection.
    expect(FakePeerConnection.instances).toHaveLength(2);
  });

  it('rebuilds a relinked peer from its own side if the offer never arrives', async () => {
    vi.useFakeTimers();
    const { deliver, setPeers } = setup();
    setPeers([peer('z')]);
    deliver(welcome([peer('z')]));
    await settle();

    deliver({ type: 'relink', from: 'z' } as unknown as ServerMessage);
    await settle();
    expect(FakePeerConnection.instances).toHaveLength(1);

    // The reconcile backstop: a peer still in presence with no link gets one.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(MESH_CONNECT_TIMEOUT_MS * 2);
    });
    expect(FakePeerConnection.instances.length).toBeGreaterThan(1);
  });
});

describe('the link gate', () => {
  const verdictLands = (userId: string, verdict: string): void => {
    gate.verdicts[`u-${userId}`] = verdict;
    act(() => {
      for (const listener of gate.listeners) listener();
    });
  };

  it('opens no connection to a peer that lacks the key, at join or in the welcome', async () => {
    gate.verdicts['u-a'] = 'they-lack-key';
    const { deliver, setPeers } = setup();
    setPeers([peer('a')]);
    deliver(welcome([]));
    deliver({ type: 'peer-joined', peer: peer('a') } as unknown as ServerMessage);
    deliver(welcome([peer('a')], 'self-2'));
    await settle();
    expect(FakePeerConnection.instances).toHaveLength(0);
  });

  it("queues a pending peer's offer and replays it once the verdict allows", async () => {
    gate.verdicts['u-a'] = 'pending';
    const { deliver, setPeers } = setup();
    setPeers([peer('a')]);
    deliver(offer('a'));
    await settle();
    expect(FakePeerConnection.instances).toHaveLength(0);

    verdictLands('a', 'allow');
    await settle();
    expect(FakePeerConnection.instances).toHaveLength(1);
    expect(FakePeerConnection.instances[0]!.remoteDescription).toBeTruthy();
  });

  it("drops a denied peer's offer for good", async () => {
    gate.verdicts['u-a'] = 'we-lack-key';
    const { deliver, setPeers } = setup();
    setPeers([peer('a')]);
    deliver(offer('a'));
    verdictLands('a', 'allow');
    await settle();
    expect(FakePeerConnection.instances).toHaveLength(0);
  });

  it('closes the link of a peer that becomes denied, and leaves a pending one alone', async () => {
    const { deliver, setPeers } = setup();
    setPeers([peer('a'), peer('b')]);
    deliver(welcome([peer('a'), peer('b')]));
    await settle();
    const [a, b] = FakePeerConnection.instances;

    verdictLands('b', 'pending');
    expect(b!.closed).toBe(false);
    verdictLands('a', 'they-lack-key');
    expect(a!.closed).toBe(true);
    expect(b!.closed).toBe(false);
  });
});

describe('our own mirrors', () => {
  it('announces the camera as it starts and as it stops', async () => {
    withDevices();
    const { sent } = setup();
    sent.length = 0;
    const camera = (): boolean[] => sent.flatMap((m) => (m.type === 'cam-state' ? [m.on] : []));

    act(() => toggleCamera());
    await flush();
    expect(readLocalCapture().camera).not.toBeNull();
    expect(camera()).toEqual([true]);

    act(() => toggleCamera());
    expect(camera()).toEqual([true, false]);
  });

  // Leaving stops the camera without going through its stop, and whatever the
  // Local SeenPeer last recorded is what the next socket is told.
  it('records the camera off when we leave the room', async () => {
    const { captured } = withDevices();
    const { sent } = setup();
    const camera = (): boolean[] => sent.flatMap((m) => (m.type === 'cam-state' ? [m.on] : []));

    act(() => toggleCamera());
    await flush();
    act(() => leaveRoom());
    expect(camera().at(-1)).toBe(false);
    expect(latest(captured.camera, 'video').stop).toHaveBeenCalled();
  });

  it('announces the share as its wire stream, null once stopped, and the same id after a restart', async () => {
    withDevices();
    const { sent } = setup();
    sent.length = 0;
    const announced = (): (string | null)[] => sent.flatMap((m) => (m.type === 'screen-state' ? [m.streamId] : []));

    await startShare();
    const [id] = announced();
    expect(id).toMatch(/^stream-/);

    act(() => stopScreenShare());
    await startShare();
    expect(announced()).toEqual([id, null, id]);
  });

  it('leaves telling a new socket about the camera to the Local SeenPeer', async () => {
    withDevices();
    const { deliver, sent } = setup();
    deliver(welcome([]));
    await flush();
    act(() => toggleCamera());
    await flush();

    const before = sent.length;
    deliver(welcome([], 'self-2'));
    await flush();
    expect(sent.slice(before).filter((m) => m.type === 'cam-state')).toEqual([]);
  });
});

/** In a room with `peers`, the mic open and one connection per peer, in roster order. */
async function inRoom(peers: SeenPeer[], { noMic, stageKind }: { noMic?: boolean; stageKind?: StageKind } = {}) {
  const devices = withDevices({ noMic });
  const room = setup('connected', { stageKind });
  room.setPeers(peers);
  room.deliver(welcome(peers));
  await flush();
  return { ...room, ...devices, pcs: [...FakePeerConnection.instances] };
}
const offer = (from: string): ServerMessage =>
  ({ type: 'offer', from, box: JSON.stringify({ sdp: { type: 'offer', sdp: 'v=0\r\n' } }) }) as unknown as ServerMessage;
const candidateFrom = (from: string, candidate = 'c'): ServerMessage =>
  ({ type: 'ice-candidate', from, box: JSON.stringify({ candidate: { candidate } }) }) as unknown as ServerMessage;
const sinkState = (from: string, wantsVideo: boolean): ServerMessage =>
  ({ type: 'sink-state', from, subscriptions: ['u-me'], wantsVideo }) as unknown as ServerMessage;

const startCamera = async (): Promise<void> => {
  act(() => toggleCamera());
  await flush();
};
const startShare = async (): Promise<void> => {
  act(() => startScreenShare('window:1:0', true));
  await flush();
};

/**
 * What each link sends, asserted on the senders of the connections themselves,
 * so it holds whichever module decides it.
 */
describe('what each peer is sent', () => {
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

  it("links a welcome's peers while the mic is still opening, and gives each the mic once it opens", async () => {
    const { captured, openMic } = withDevices({ holdMic: true });
    const { deliver, setPeers } = setup();
    setPeers([peer('a'), peer('b')]);
    deliver(welcome([peer('a'), peer('b')]));
    expect(FakePeerConnection.instances).toHaveLength(2);
    openMic();
    await flush();

    for (const pc of FakePeerConnection.instances) expect(sending(pc)).toEqual([latest(captured.mic, 'audio')]);
  });

  it('sends the camera only to a peer who watches us, from the moment they start', async () => {
    const { deliver, captured, pcs: [a, b] } = await inRoom([viewer('a'), peer('b')]);
    await startCamera();
    const camera = latest(captured.camera, 'video');
    expect(sending(a!)).toContain(camera);
    expect(sending(b!)).not.toContain(camera);

    deliver(sinkState('b', true));
    expect(sending(b!)).toContain(camera);
  });

  it("sends a share's audio to everyone subscribed and its video only to those watching", async () => {
    const { captured, pcs: [watching, docked, other] } = await inRoom([viewer('a'), viewer('c', true), peer('b')]);
    await startShare();
    const video = latest(captured.screen, 'video');
    const audio = latest(captured.screen, 'audio');

    expect(sending(watching!)).toEqual(expect.arrayContaining([video, audio]));
    expect(sending(docked!)).toContain(audio);
    expect(sending(docked!)).not.toContain(video);
    expect(sending(other!)).toEqual([latest(captured.mic, 'audio')]);
  });

  it('holds video from a viewer who docks, keeping every line, the voice and the game audio', async () => {
    const { deliver, captured, pcs: [a] } = await inRoom([viewer('a')]);
    await startCamera();
    await startShare();
    expect(a!.senders).toHaveLength(4);

    deliver(sinkState('a', false));
    expect(sending(a!)).toEqual([latest(captured.mic, 'audio'), null, latest(captured.screen, 'audio'), null]);
  });

  it('reuses one line per kind when the camera and the share restart', async () => {
    const { captured, pcs: [a] } = await inRoom([viewer('a')]);
    await startCamera();
    await startShare();
    const lines = [...a!.senders];

    act(() => toggleCamera());
    act(() => stopScreenShare());
    expect(sending(a!)).toEqual([latest(captured.mic, 'audio'), null, null, null]);

    await startCamera();
    await startShare();
    expect(a!.senders.map((s) => lines.indexOf(s))).toEqual([0, 1, 2, 3]);
    expect(sending(a!)).toEqual([
      latest(captured.mic, 'audio'),
      latest(captured.camera, 'video'),
      latest(captured.screen, 'audio'),
      latest(captured.screen, 'video'),
    ]);
  });

  it('brings a peer who joins or relinks mid-call up to the camera and the share', async () => {
    const { deliver, setPeers, captured } = await inRoom([viewer('a')]);
    await startCamera();
    await startShare();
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

    const built = FakePeerConnection.instances.length;
    deliver({ type: 'relink', from: 'a' } as unknown as ServerMessage);
    await flush();
    expect(FakePeerConnection.instances).toHaveLength(built + 1);
    expect(sending(lastPeerConnection())).toHaveLength(4);
    expect(sending(lastPeerConnection())).toEqual(expect.arrayContaining(everything));
  });

  // A viewer groups tracks by stream id and plays voice from the camera's stream.
  it('adds a camera started after a mic switch to the stream the voice went out under', async () => {
    const { deliver, captured, pcs: [a, b] } = await inRoom([viewer('a'), peer('b')]);
    act(() => writeSetting('inputDeviceId', 'usb'));
    await flush();
    await startCamera();
    deliver(sinkState('b', true));

    expect(captured.mic).toHaveLength(2);
    for (const pc of [a!, b!]) {
      const [voice, camera] = pc.senders;
      expect(sending(pc)).toEqual([latest(captured.mic, 'audio'), latest(captured.camera, 'video')]);
      expect(camera!.streams.map((s) => s.id)).toEqual(voice!.streams.map((s) => s.id));
    }
  });

  it('sends a camera without a mic, and shows it in our own view', async () => {
    const { captured, pcs: [a] } = await inRoom([viewer('a')], { noMic: true });
    await startCamera();
    const camera = latest(captured.camera, 'video');

    expect(readLocalCapture().camera).not.toBeNull();
    expect(readLocalCapture().camera?.getVideoTracks()).toEqual([camera]);
    expect(sending(a!)).toEqual([camera]);
  });

  it("keeps the first audio line for a mic that opens after a share on a link built without one", async () => {
    const { captured, plugMic, deviceChange, pcs: [a] } = await inRoom([viewer('a')], { noMic: true });
    await startShare();
    plugMic();
    deviceChange();
    await flush();

    expect(a!.senders.find((s) => s.track?.kind === 'audio')?.track).toBe(latest(captured.mic, 'audio'));
  });

  it("sends a mic that opens after the camera under the camera's stream id", async () => {
    const { deliver, captured, plugMic, deviceChange, pcs: [a, b] } = await inRoom([viewer('a'), peer('b')], { noMic: true });
    await startCamera();
    plugMic();
    deviceChange();
    await flush();
    deliver(sinkState('b', true));

    for (const pc of [a!, b!]) {
      expect(sending(pc)).toHaveLength(2);
      expect(sending(pc)).toEqual(expect.arrayContaining([latest(captured.mic, 'audio'), latest(captured.camera, 'video')]));
      expect(new Set(pc.senders.map((s) => s.streams[0]?.id)).size).toBe(1);
    }
  });

  it("sends a mic Settings kept to the next room's links", async () => {
    const { deliver, setPeers, captured } = await inRoom([]);
    holdMic();
    act(() => leaveRoom());

    act(() => void joinRoom('room-2'));
    setPeers([peer('a')]);
    deliver(welcome([peer('a')]));
    await flush();
    expect(captured.mic).toHaveLength(1);
    expect(sending(lastPeerConnection())).toEqual([latest(captured.mic, 'audio')]);
  });

  it("caps every line at its kind's encoding", async () => {
    const { pcs: [a] } = await inRoom([viewer('a')]);
    await startCamera();
    await startShare();
    const encoding = computeMeshEncoding(
      STORED.cameraResolution, STORED.cameraFramerate, STORED.screenResolution, STORED.screenFramerate,
      STORED.videoQuality, STORED.audioQuality, null, 0, STORED.uploadBudgetMbps, true,
    );
    const caps = [
      encoding.mic.maxAverageBitrate,
      encoding.camera.maxBitrate,
      encoding.screenAudio.maxAverageBitrate,
      encoding.screen.maxBitrate,
    ];

    expect(caps.every((cap) => typeof cap === 'number')).toBe(true);
    expect(a!.senders.map((s) => s.parameters.encodings[0]!.maxBitrate)).toEqual(caps);
  });

  it('splits the upload budget among the viewers presence says watch our stage', async () => {
    writeSetting('uploadBudgetMbps', 2);
    const { pcs: [a], setPeers, captured } = await inRoom([viewer('a')], { stageKind: 'screen' });
    await startShare();
    const stageCap = (watchers: number): number | undefined =>
      computeMeshEncoding(
        STORED.cameraResolution, STORED.cameraFramerate, STORED.screenResolution, STORED.screenFramerate,
        STORED.videoQuality, STORED.audioQuality, 'screen', watchers, 2, true,
      ).screen.maxBitrate;
    const screenCap = (): number | undefined =>
      a!.senders.find((s) => s.track === latest(captured.screen, 'video'))!.parameters.encodings[0]!.maxBitrate;
    expect(stageCap(2)).not.toBe(stageCap(1));

    expect(screenCap()).toBe(stageCap(1));
    setPeers([viewer('a'), viewer('b')]);
    await flush();
    expect(screenCap()).toBe(stageCap(2));
  });
});

describe('what we receive', () => {
  // A peer whose mic opens after their camera sends it under the camera's stream id.
  it('reports a voice that joins a camera stream already playing, in the same stream', async () => {
    const { deliver, setPeers } = setup();
    setPeers([peer('a')]);
    deliver(welcome([peer('a')]));
    await settle();
    const pc = lastPeerConnection();
    const video = track('video');
    const theirs = new FakeMediaStream([video]) as unknown as MediaStream;

    act(() => pc.ontrack?.({ streams: [theirs] }));
    expect(readRemoteMedia().media.a?.cameraStream).toBe(theirs);
    expect(readRemoteMedia().media.a?.cameraAudioId).toBeNull();

    const voice = track('audio');
    theirs.addTrack(voice);
    act(() => pc.ontrack?.({ streams: [theirs] }));
    expect(readRemoteMedia().media.a?.cameraStream).toBe(theirs);
    expect(readRemoteMedia().media.a?.cameraAudioId).toBe(voice.id);
  });

  // A room switch keeps a share running and sends no screen-state: the id rides only on peer-joined.
  it('sorts the streams of a peer who joins mid-share by the share id its join carries', async () => {
    const { deliver, setPeers } = setup();
    deliver(welcome([]));
    await settle();
    const voice = new FakeMediaStream([track('audio')]) as unknown as MediaStream;
    const screen = new FakeMediaStream([track('audio'), track('video')]) as unknown as MediaStream;
    const sharer = { ...peer('a'), screenStreamId: screen.id } as SeenPeer;
    setPeers([sharer]);
    deliver({ type: 'peer-joined', peer: sharer } as unknown as ServerMessage);
    await settle();

    const pc = lastPeerConnection();
    act(() => pc.ontrack?.({ streams: [voice] }));
    act(() => pc.ontrack?.({ streams: [screen] }));
    expect(readRemoteMedia().media.a?.cameraStream).toBe(voice);
    expect(readRemoteMedia().media.a?.screenStream).toBe(screen);
  });
});

/**
 * What the mesh holds per peer (its link, what it sent us, the share id it
 * announced, what it wants from us, its health), and which events forget it.
 */
describe('what the mesh keeps of each peer', () => {
  /** A stream of theirs, arriving on `pc` as the far end sends it. */
  const arrive = (pc: FakePeerConnection, stream: MediaStream): void => act(() => pc.ontrack?.({ streams: [stream] }));
  const theirShare = (): MediaStream => new FakeMediaStream([track('video')]) as unknown as MediaStream;
  const tick = async (ms: number): Promise<void> => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  };

  // An offer is the one way back that says nothing about what the peer wants.
  it('forgets a peer who leaves: what it wanted from us and the share it announced', async () => {
    const share = theirShare();
    const { deliver, captured, pcs: [a] } = await inRoom([{ ...viewer('a'), screenStreamId: share.id }]);
    await startCamera();
    const camera = latest(captured.camera, 'video');
    expect(sending(a!)).toContain(camera);

    deliver({ type: 'peer-left', peerId: 'a' } as unknown as ServerMessage);
    expect(a!.closed).toBe(true);
    expect(readRemoteMedia().media.a).toBeUndefined();

    deliver(offer('a'));
    await flush();
    const rebuilt = lastPeerConnection();
    expect(sending(rebuilt)).not.toContain(camera);
    arrive(rebuilt, share);
    expect(readRemoteMedia().media.a?.cameraStream).toBe(share);
    expect(readRemoteMedia().media.a?.screenStream).toBeNull();
  });

  it('closes the link of a peer gone from the roster once the grace runs out', async () => {
    vi.useFakeTimers();
    const { deliver, setPeers } = setup();
    setPeers([peer('a')]);
    deliver(welcome([peer('a')]));
    await settle();
    const a = lastPeerConnection();
    a.setConnectionState('connected');

    setPeers([]);
    await tick(PRESENCE_GRACE_MS + HEALTH_TICK_MS * 2);
    expect(a.closed).toBe(true);
    expect(readRemoteMedia().media.a).toBeUndefined();
  });

  it('sends an offer the peer never answered again from a health tick, once, then relinks the pair', async () => {
    vi.useFakeTimers();
    const { deliver, sent, setPeers } = setup();
    setPeers([peer('a')]);
    deliver(welcome([peer('a')]));
    await settle();
    const a = lastPeerConnection();
    a.setConnectionState('connected');
    act(() => void a.onnegotiationneeded?.());
    await flush();
    const offers = (): number => sent.filter((m) => m.type === 'offer').length;
    expect(offers()).toBe(1);

    await tick(OFFER_RESEND_MS + HEALTH_TICK_MS);
    expect(offers()).toBe(2);
    expect(sent.some((m) => m.type === 'relink')).toBe(false);

    await tick(OFFER_RESEND_MS + HEALTH_TICK_MS);
    expect(sent.some((m) => m.type === 'relink')).toBe(true);
    expect(a.closed).toBe(true);
  });

  it("reads each link's ping and loss every health tick, and patches its tile only when it turns weak", async () => {
    vi.useFakeTimers();
    const { deliver, setPeers } = setup();
    setPeers([peer('a')]);
    deliver(welcome([peer('a')]));
    await settle();
    const a = lastPeerConnection();
    a.setConnectionState('connected');
    a.extraStats = [
      { id: 'pair', type: 'candidate-pair', currentRoundTripTime: 0.4 },
      { id: 'transport', type: 'transport', selectedCandidatePairId: 'pair' },
    ];
    const reading = renderHook(() => useLinkQuality('a'));
    await tick(HEALTH_TICK_MS * (WEAK_FLIP_TICKS - 1));
    expect(reading.result.current).toEqual({ rttMs: 400, loss: null });
    expect(readRemoteMedia().media.a?.weak).toBe(false);
    await tick(HEALTH_TICK_MS);
    expect(readRemoteMedia().media.a?.weak).toBe(true);
  });

  it('drops the stage back to VP8 when a health tick sees H.264 on a software encoder', async () => {
    vi.useFakeTimers();
    const vp8 = { mimeType: 'video/VP8', clockRate: 90000 } as RTCRtpCodec;
    const h264 = { mimeType: 'video/H264', clockRate: 90000, sdpFmtpLine: 'packetization-mode=1;profile-level-id=64001f' } as RTCRtpCodec;
    const { pcs: [a] } = await inRoom([viewer('a')], { stageKind: 'screen' });
    await startShare();
    for (const sender of a!.senders) (sender.parameters as { codecs: RTCRtpCodec[] }).codecs = [vp8, h264];
    a!.setConnectionState('connected');
    const stage = a!.senders.find((s) => s.parameters.encodings[0]!.codec === h264);
    expect(stage).toBeDefined();
    const shareTrack = readLocalCapture().screen!.getVideoTracks()[0]!;
    expect(shareTrack.contentHint).toBe('motion');

    a!.extraStats = [
      { id: 'out', type: 'outbound-rtp', kind: 'video', codecId: 'codec', powerEfficientEncoder: false, frameHeight: 1080 },
      { id: 'codec', type: 'codec', mimeType: 'video/H264' },
    ];
    await tick(HEALTH_TICK_MS);
    expect(stage!.parameters.encodings[0]!.codec).toBe(vp8);
    expect(shareTrack.contentHint).toBe('detail');
  });

  // Off, Chromium has no hardware H.264 encoder, so waiting for a health tick would mean seconds in software.
  it('starts the stage on VP8 when the app launched with hardware acceleration off', async () => {
    writeSetting('hardwareAcceleration', false);
    const vp8 = { mimeType: 'video/VP8', clockRate: 90000 } as RTCRtpCodec;
    const h264 = { mimeType: 'video/H264', clockRate: 90000, sdpFmtpLine: 'packetization-mode=1;profile-level-id=42001f' } as RTCRtpCodec;
    const { pcs: [a] } = await inRoom([viewer('a')], { stageKind: 'screen' });
    await startShare();
    for (const sender of a!.senders) (sender.parameters as { codecs: RTCRtpCodec[] }).codecs = [vp8, h264];
    a!.setConnectionState('connected');

    expect(a!.senders.some((s) => s.parameters.encodings[0]!.codec === h264)).toBe(false);
    expect(readLocalCapture().screen!.getVideoTracks()[0]!.contentHint).toBe('detail');
  });

  it('forgets what a peer gone from the roster wanted from us', async () => {
    vi.useFakeTimers();
    const { deliver, setPeers, captured, pcs: [a] } = await inRoom([viewer('a')]);
    await startCamera();
    a!.setConnectionState('connected');

    setPeers([]);
    await tick(PRESENCE_GRACE_MS + HEALTH_TICK_MS * 2);
    expect(a!.closed).toBe(true);
    // Back in the roster, so the offer is admitted: nothing of what it wanted survives.
    setPeers([peer('a')]);
    deliver(offer('a'));
    await flush();
    expect(sending(lastPeerConnection())).not.toContain(latest(captured.camera, 'video'));
  });

  it('forgets every peer on a welcome that is not a re-home, its share id and health pill included', async () => {
    vi.useFakeTimers();
    const share = theirShare();
    const { deliver, setPeers } = setup('connected');
    setPeers([peer('a')]);
    deliver(welcome([{ ...peer('a'), screenStreamId: share.id }]));
    await settle();
    const first = lastPeerConnection();
    arrive(first, share);
    expect(readRemoteMedia().media.a?.screenStream).toBe(share);
    // A stall the monitor is recovering from.
    first.setConnectionState('connected');
    first.inboundAudioPackets = 10;
    await tick(HEALTH_TICK_MS + STALL_AFTER_MS + HEALTH_TICK_MS);
    expect(health.playCue).toHaveBeenLastCalledWith('connection-warn');
    health.playCue.mockClear();

    deliver(freshWelcome([peer('a')], 'self-2'));
    await settle();
    expect(readRemoteMedia().media).toEqual({
      a: expect.objectContaining({ cameraStream: null, screenStream: null, health: 'ok' }),
    });
    // The share id went with the room that announced it.
    arrive(lastPeerConnection(), share);
    expect(readRemoteMedia().media.a?.cameraStream).toBe(share);
    // A fresh link is not a recovery.
    await tick(HEALTH_TICK_MS * 2);
    expect(health.playCue).not.toHaveBeenCalled();
  });

  it('keeps what a relinking peer told us, and counts its fresh link from zero', async () => {
    vi.useFakeTimers();
    const share = theirShare();
    const { deliver, sent, setPeers } = setup();
    setPeers([peer('z')]);
    deliver(welcome([{ ...peer('z'), screenStreamId: share.id }]));
    await settle();
    const first = lastPeerConnection();
    arrive(first, share);
    first.setConnectionState('connected');
    first.inboundAudioPackets = 500;
    await tick(HEALTH_TICK_MS);

    deliver({ type: 'relink', from: 'z' } as unknown as ServerMessage);
    expect(readRemoteMedia().media.z).toMatchObject({ cameraStream: null, screenStream: null, connectionState: 'new' });
    deliver(offer('z'));
    await settle();
    const rebuilt = lastPeerConnection();
    expect(rebuilt).not.toBe(first);
    arrive(rebuilt, share);
    expect(readRemoteMedia().media.z?.screenStream).toBe(share);

    // Against the old connection's count, a few packets a tick would read as a stall.
    rebuilt.setConnectionState('connected');
    for (let i = 1; i <= 6; i += 1) {
      rebuilt.inboundAudioPackets = i * 5;
      await tick(HEALTH_TICK_MS);
    }
    expect(rebuilt.restartIceCalls).toBe(0);
    expect(sent.some((m) => m.type === 'relink')).toBe(false);
  });

  it("drops a relinking peer's old streams with its link", async () => {
    const { deliver, setPeers } = setup();
    setPeers([peer('a')]);
    deliver(welcome([peer('a')]));
    await settle();
    const voice = new FakeMediaStream([track('audio')]) as unknown as MediaStream;
    arrive(lastPeerConnection(), voice);
    expect(readRemoteMedia().media.a?.cameraStream).toBe(voice);

    deliver({ type: 'relink', from: 'a' } as unknown as ServerMessage);
    // Anything that re-sorts its streams before the rebuilt link delivers any.
    deliver({ type: 'screen-state', from: 'a', streamId: null } as unknown as ServerMessage);
    expect(readRemoteMedia().media.a?.cameraStream).toBeNull();
  });

  it('rebuilds a link that never connects with what the peer told us, and gives up after three tries', async () => {
    vi.useFakeTimers();
    const share = theirShare();
    const { sent, captured, pcs: [first] } = await inRoom([{ ...viewer('a'), screenStreamId: share.id }]);
    await startCamera();
    const camera = latest(captured.camera, 'video');
    const relinks = (): number => sent.filter((m) => m.type === 'relink').length;

    await tick(MESH_CONNECT_TIMEOUT_MS + HEALTH_TICK_MS);
    expect(relinks()).toBe(1);
    expect(first!.closed).toBe(true);
    const rebuilt = lastPeerConnection();
    expect(sending(rebuilt)).toContain(camera);
    arrive(rebuilt, share);
    expect(readRemoteMedia().media.a?.screenStream).toBe(share);

    // The attempt count outlives each rebuilt connection.
    await tick(RELINK_VERIFY_MS * MAX_RELINK_ATTEMPTS);
    expect(relinks()).toBe(MAX_RELINK_ATTEMPTS);
    expect(readRemoteMedia().media.a?.health).toBe('unreachable');
    expect(health.playCue).toHaveBeenLastCalledWith('connection-lost');
    expect(health.checkNetwork).toHaveBeenCalledOnce();
  });

  it('keeps the room while a link lives once signaling has given up, and leaves it when the last one ends', async () => {
    const { deliver, setPeers } = setup();
    setPeers([peer('a'), peer('b')]);
    deliver(welcome([peer('a'), peer('b')]));
    await settle();
    const [a, b] = FakePeerConnection.instances;
    act(() => {
      a!.setConnectionState('connected');
      b!.setConnectionState('connected');
    });

    act(() => writePresence((s) => ({ ...s, status: 'error' })));
    act(() => a!.setConnectionState('failed'));
    expect(readCurrentRoom()).toBe('room-1');
    expect(b!.closed).toBe(false);

    act(() => b!.setConnectionState('closed'));
    expect(readCurrentRoom()).toBeNull();
  });

  it('leaves the room when signaling gives up and the only link never connected', async () => {
    const { deliver, setPeers } = setup();
    setPeers([peer('a')]);
    deliver(welcome([peer('a')]));
    await settle();
    expect(FakePeerConnection.instances).toHaveLength(1);

    act(() => writePresence((s) => ({ ...s, status: 'error' })));
    expect(readCurrentRoom()).toBeNull();
  });

  it('leaves the room at once when signaling gives up with no link alive', () => {
    setup();
    act(() => writePresence((s) => ({ ...s, status: 'error' })));
    expect(readCurrentRoom()).toBeNull();
  });

  it('closes every link and forgets every peer when we leave the room', async () => {
    const { deliver, setPeers } = setup();
    setPeers([peer('a'), peer('b')]);
    deliver(welcome([peer('a'), peer('b')]));
    await settle();

    act(() => leaveRoom());
    expect(FakePeerConnection.instances.every((pc) => pc.closed)).toBe(true);
    expect(readRemoteMedia().media).toEqual({});
  });

  it("closes the old room's links at a direct room switch, before the server answers", async () => {
    const { deliver, setPeers } = setup();
    setPeers([peer('a')]);
    deliver(welcome([peer('a')]));
    await settle();

    act(() => void joinRoom('room-2'));

    expect(FakePeerConnection.instances.every((pc) => pc.closed)).toBe(true);
  });

  it("keeps a link only to the latest welcome's peers when a second welcome lands right after the first", async () => {
    const { deliver, setPeers } = setup();
    setPeers([peer('b')]);
    deliver(welcome([peer('a')]));
    deliver(welcome([peer('b')]));
    await flush();

    expect(FakePeerConnection.instances.filter((pc) => !pc.closed)).toHaveLength(1);
  });

  it('opens no link to a peer of the room we left when its candidate was already in flight', async () => {
    const { deliver, setPeers } = setup();
    setPeers([peer('a')]);
    deliver(welcome([peer('a')]));
    await settle();

    act(() => leaveRoom());
    // Relayed before the server saw our leave: the socket delivers it after the mesh forgot the room.
    deliver(candidateFrom('a'));
    await flush();

    expect(FakePeerConnection.instances.every((pc) => pc.closed)).toBe(true);
  });

  it('opens no link from a signal of a peer presence puts in another room', async () => {
    const { deliver } = setup();
    act(() => writePresence((s) => ({ ...s, spacePresence: [{ peer: peer('b'), roomId: 'room-elsewhere' }] })));
    deliver(candidateFrom('b'));
    await flush();

    expect(FakePeerConnection.instances).toHaveLength(0);
  });
});

describe('the sealed handshake', () => {
  const ofType = (sent: ClientMessage[], type: string): ClientMessage[] => sent.filter((m) => m.type === type);

  // 'self-1' sorts before 'z': we are the polite end, which takes an offer after sending its own.
  it("sends a link's offer, answer and candidates only as boxes", async () => {
    const { deliver, sent, setPeers } = setup();
    setPeers([peer('z')]);
    deliver(welcome([peer('z')]));
    await settle();
    const pc = lastPeerConnection();
    act(() => void pc.onnegotiationneeded?.());
    await flush();
    act(() => pc.onicecandidate?.({ candidate: { toJSON: () => ({ candidate: 'c' }) } as RTCIceCandidate }));
    deliver(offer('z'));
    await flush();

    for (const type of ['offer', 'answer', 'ice-candidate']) {
      const messages = ofType(sent, type);
      expect(messages, type).toHaveLength(1);
      expect(messages[0], type).toEqual({ type, to: 'z', box: expect.any(String) });
    }
    expect(JSON.parse((ofType(sent, 'ice-candidate')[0] as unknown as { box: string }).box)).toEqual({ candidate: { candidate: 'c' } });
  });

  it('refuses a box that does not open, logging it once per peer per link', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const refused = (): number => warn.mock.calls.filter(([line]) => line === '[mesh] a handshake refused').length;
    const { deliver, setPeers } = setup();
    setPeers([peer('a')]);
    deliver(welcome([peer('a')]));
    await settle();
    const pc = lastPeerConnection();

    const junk = { type: 'ice-candidate', from: 'a', box: 'junk' } as unknown as ServerMessage;
    deliver(junk);
    deliver(junk);
    deliver({ type: 'offer', from: 'a', box: 'junk' } as unknown as ServerMessage);
    await flush();
    expect(pc.addedCandidates).toEqual([]);
    expect(pc.remoteDescription).toBeNull();
    expect(refused()).toBe(1);

    deliver({ type: 'relink', from: 'a' } as unknown as ServerMessage);
    await settle();
    deliver(junk);
    await flush();
    expect(refused()).toBe(2);
  });

  it('gives the link what an opened box holds, in the order sent', async () => {
    const { deliver, setPeers } = setup();
    setPeers([peer('a')]);
    deliver(welcome([peer('a')]));
    await settle();
    const pc = lastPeerConnection();

    deliver(offer('a'));
    deliver(candidateFrom('a', 'one'));
    deliver(candidateFrom('a', 'two'));
    await flush();
    expect(pc.remoteDescription).toMatchObject({ type: 'offer' });
    expect(pc.addedCandidates).toEqual([{ candidate: 'one' }, { candidate: 'two' }]);
  });

  it('opens what was queued before the link in the order sent, once the peer is admitted', async () => {
    gate.verdicts['u-a'] = 'pending';
    const { deliver, setPeers } = setup();
    setPeers([peer('a')]);
    deliver(offer('a'));
    deliver(candidateFrom('a', 'one'));
    deliver(candidateFrom('a', 'two'));
    await settle();
    expect(FakePeerConnection.instances).toHaveLength(0);

    act(() => {
      gate.verdicts['u-a'] = 'allow';
      for (const listener of gate.listeners) listener();
    });
    await flush();
    const pc = lastPeerConnection();
    expect(pc.remoteDescription).toMatchObject({ type: 'offer' });
    expect(pc.addedCandidates).toEqual([{ candidate: 'one' }, { candidate: 'two' }]);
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
  });

  it('logs the candidate types once when a link first connects', async () => {
    vi.useFakeTimers();
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const { deliver, setPeers } = setup();
    setPeers([peer('a')]);
    deliver(welcome([peer('a')]));
    await settle();
    const pc = FakePeerConnection.instances[0]!;
    pc.extraStats = [
      { id: 'l', type: 'local-candidate', candidateType: 'host' },
      { id: 'r', type: 'remote-candidate', candidateType: 'host' },
      { id: 'p', type: 'candidate-pair', localCandidateId: 'l', remoteCandidateId: 'r' },
      { id: 't', type: 'transport', selectedCandidatePairId: 'p' },
    ];
    pc.setConnectionState('connected');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(HEALTH_TICK_MS * 3);
    });
    expect(info.mock.calls.filter(([line]) => line === '[mesh] a connected host/host')).toHaveLength(1);
  });

  it('logs a pair that never connects as unreachable', async () => {
    vi.useFakeTimers();
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const { deliver, setPeers } = setup();
    setPeers([peer('a')]);
    deliver(welcome([peer('a')]));
    await settle();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(MESH_CONNECT_TIMEOUT_MS + HEALTH_TICK_MS + RELINK_VERIFY_MS * MAX_RELINK_ATTEMPTS);
    });
    expect(info.mock.calls.filter(([line]) => line === '[mesh] a unreachable')).toHaveLength(1);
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

// 'self-1' sorts after 'a' and before 'z': we are the impolite end of a pair with
// 'a', which builds every relinked pair, and the polite end of one with 'z'.
describe('a relink between the two ends', () => {
  const tick = async (ms: number): Promise<void> => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  };
  const relinkFrom = (from: string): ServerMessage => ({ type: 'relink', from }) as unknown as ServerMessage;
  const relinks = (sent: ClientMessage[]): number => sent.filter((m) => m.type === 'relink').length;

  /** In a room with `id`, the link built, connected and receiving. */
  async function linked(id: string) {
    vi.useFakeTimers();
    const room = setup();
    room.setPeers([peer(id)]);
    room.deliver(welcome([peer(id)]));
    await settle();
    const pc = lastPeerConnection();
    pc.setConnectionState('connected');
    pc.inboundAudioPackets = 10;
    await tick(HEALTH_TICK_MS);
    return { ...room, pc };
  }

  it('as the impolite end, rebuilds its half when the polite end asks', async () => {
    const { deliver, pc } = await linked('a');
    deliver(relinkFrom('a'));
    await settle();
    // At once, not at the next health tick.
    expect(readRemoteMedia().media.a?.health).toBe('recovering');
    expect(pc.closed).toBe(true);
    expect(FakePeerConnection.instances).toHaveLength(2);
    expect(lastPeerConnection().closed).toBe(false);
  });

  it('as the polite end, asks for a relink and builds nothing until the offer', async () => {
    vi.useFakeTimers();
    const { deliver, sent, setPeers } = setup();
    setPeers([peer('z')]);
    deliver(welcome([peer('z')]));
    await settle();
    const first = lastPeerConnection();

    await tick(MESH_CONNECT_TIMEOUT_MS + HEALTH_TICK_MS);
    expect(relinks(sent)).toBe(1);
    expect(first.closed).toBe(true);
    expect(FakePeerConnection.instances).toHaveLength(1);

    deliver(offer('z'));
    await settle();
    expect(FakePeerConnection.instances).toHaveLength(2);
  });

  it("as the impolite end, keeps the link it built when the polite end's relink crosses it", async () => {
    vi.useFakeTimers();
    const { deliver, sent, setPeers } = setup();
    setPeers([peer('a')]);
    deliver(welcome([peer('a')]));
    await settle();
    await tick(MESH_CONNECT_TIMEOUT_MS + HEALTH_TICK_MS);
    expect(relinks(sent)).toBe(1);
    const rebuilt = lastPeerConnection();

    deliver(relinkFrom('a'));
    await settle();
    expect(rebuilt.closed).toBe(false);
    expect(FakePeerConnection.instances).toHaveLength(2);
  });

  it('spends no relink of its own on a pair the other end rebuilt mid-restart', async () => {
    const { deliver, sent, pc } = await linked('z');
    // Frozen from here, so the ladder restarts ICE...
    await tick(STALL_AFTER_MS);
    expect(pc.restartIceCalls).toBe(1);
    // ...and the far end's relink lands before that restart's deadline.
    await tick(ICE_RESTART_VERIFY_MS - HEALTH_TICK_MS);
    deliver(relinkFrom('z'));
    deliver(offer('z'));
    await settle();

    // The rebuilt link has carried nothing yet when the restart's deadline passes.
    await tick(HEALTH_TICK_MS * 2);
    expect(relinks(sent)).toBe(0);
  });
});

describe('re-home across a signaling host change', () => {
  const rh = (id: string, over: object = {}): SeenPeer => ({ ...peer(id), caps: ['rehome'], ...over }) as SeenPeer;
  const moved = (id: string, to: string): SeenPeer => ({ ...rh(id), id: to });
  const plain = (id: string, over: object = {}): SeenPeer => ({ ...peer(id), caps: [], ...over }) as SeenPeer;
  const setStatus = (status: ConnectionStatus): void => act(() => writePresence((s) => ({ ...s, status })));
  const connect = (pc: FakePeerConnection): void => act(() => pc.setConnectionState('connected'));
  const tick = async (ms: number): Promise<void> => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  };

  /** One connected link per peer, then the signaling server is lost. */
  async function connectedThenLost(peers: SeenPeer[]) {
    const mesh = setup();
    mesh.setPeers(peers);
    mesh.deliver(welcome(peers));
    await settle();
    for (const pc of FakePeerConnection.instances) connect(pc);
    setStatus('reconnecting');
    return mesh;
  }

  it('keeps the link of a rehome peer that returns under a new id, and moves its media', async () => {
    const { deliver, setPeers, sent } = await connectedThenLost([rh('a')]);
    const pc = FakePeerConnection.instances[0]!;

    deliver(freshWelcome([moved('a', 'a2')], 'self-2'));
    await settle();
    setPeers([moved('a', 'a2')]);

    expect(pc.closed).toBe(false);
    expect(FakePeerConnection.instances).toHaveLength(1);
    expect(Object.keys(readRemoteMedia().media)).toEqual(['a2']);
    expect(readRemoteMedia().carried).toEqual([]);

    deliver(offer('a2'));
    await flush();
    expect(sent).toContainEqual(expect.objectContaining({ type: 'answer', to: 'a2' }));
  });

  it("keeps the link of a peer that stayed, when the server says it marked our drop and the peer carries it", async () => {
    const stayed = rh('a', { caps: ['rehome', 'carry'] });
    const { deliver, setPeers } = await connectedThenLost([stayed, rh('b')]);
    const [a, b] = [...FakePeerConnection.instances];

    deliver({ ...(freshWelcome([stayed, rh('b')], 'self-2') as object), carry: true } as unknown as ServerMessage);
    await settle();
    setPeers([stayed, rh('b')]);

    expect(a!.closed).toBe(false);
    expect(b!.closed).toBe(true);
    expect(FakePeerConnection.instances).toHaveLength(3);
  });

  it('rebuilds a peer under an unchanged id and a peer without the cap', async () => {
    const { deliver, setPeers } = await connectedThenLost([rh('a'), plain('b')]);
    const first = [...FakePeerConnection.instances];

    deliver(freshWelcome([rh('a'), plain('b', { id: 'b2' })], 'self-2'));
    await settle();
    setPeers([rh('a'), plain('b', { id: 'b2' })]);

    expect(first.every((pc) => pc.closed)).toBe(true);
    expect(FakePeerConnection.instances).toHaveLength(4);
  });

  it('rebuilds everything when the welcome follows a deliberate join', async () => {
    const { deliver } = await connectedThenLost([rh('a')]);
    setStatus('connecting');
    const pc = FakePeerConnection.instances[0]!;

    deliver(freshWelcome([moved('a', 'a2')], 'self-2'));
    await settle();

    expect(pc.closed).toBe(true);
    expect(FakePeerConnection.instances).toHaveLength(2);
  });

  it('carries a link whose peer is absent, re-keys it when the peer arrives, and sends to the new id', async () => {
    vi.useFakeTimers();
    const { deliver, setPeers, sent } = await connectedThenLost([rh('a')]);
    const pc = FakePeerConnection.instances[0]!;

    deliver(freshWelcome([], 'self-2'));
    await settle();
    setStatus('connected');
    expect(readRemoteMedia().carried.map((c) => c.id)).toEqual(['a']);
    expect(readRemoteMedia().carried[0]!.speaking).toBe(false);

    // Neither the reconcile backstop nor the health monitor reaches a carried link.
    await tick(PRESENCE_GRACE_MS + HEALTH_TICK_MS * 2);
    expect(pc.closed).toBe(false);

    deliver({ type: 'peer-joined', peer: moved('a', 'a2') } as unknown as ServerMessage);
    setPeers([moved('a', 'a2')]);
    await settle();
    expect(pc.closed).toBe(false);
    expect(FakePeerConnection.instances).toHaveLength(1);
    expect(readRemoteMedia().carried).toEqual([]);
    expect(Object.keys(readRemoteMedia().media)).toEqual(['a2']);

    deliver(offer('a2'));
    await flush();
    expect(sent).toContainEqual(expect.objectContaining({ type: 'answer', to: 'a2' }));
  });

  it('keeps the carried list itself when an uncarried link closes', async () => {
    const { deliver, setPeers } = await connectedThenLost([rh('a')]);
    deliver(freshWelcome([plain('b')], 'self-2'));
    await settle();
    setPeers([plain('b')]);
    setStatus('connected');
    const carried = readRemoteMedia().carried;
    expect(carried.map((c) => c.id)).toEqual(['a']);
    expect(FakePeerConnection.instances).toHaveLength(2);

    deliver({ type: 'peer-left', peerId: 'b' } as unknown as ServerMessage);
    await settle();

    expect(FakePeerConnection.instances[1]!.closed).toBe(true);
    expect(readRemoteMedia().carried).toBe(carried);
  });

  it('closes a carried link once the grace passes', async () => {
    vi.useFakeTimers();
    const { deliver } = await connectedThenLost([rh('a')]);
    const pc = FakePeerConnection.instances[0]!;
    deliver(freshWelcome([], 'self-2'));
    await settle();
    setStatus('connected');

    await tick(REHOME_GRACE_MS + HEALTH_TICK_MS * 2);
    expect(pc.closed).toBe(true);
    expect(readRemoteMedia().carried).toEqual([]);
    expect(readRemoteMedia().media).toEqual({});
  });

  describe('a peer that moves the call', () => {
    /** In a call on a backup host, so a host above ours exists to follow a mover to; `onBackup: false` is the primary. */
    const inCall = async (peers: SeenPeer[], onBackup = true) => {
      const mesh = setup();
      mesh.setPeers(peers);
      mesh.deliver(welcome(peers));
      await settle();
      for (const pc of FakePeerConnection.instances) connect(pc);
      act(() => writePresence((s) => ({ ...s, usingFallback: onBackup })));
      return mesh;
    };
    const left = (peerId: string): ServerMessage => ({ type: 'peer-left', peerId }) as unknown as ServerMessage;

    it('keeps its connected link as carried across its peer-left, and re-keys it when it arrives', async () => {
      const { deliver, setPeers } = await inCall([rh('a')]);
      const pc = FakePeerConnection.instances[0]!;

      deliver({ type: 'rehome', from: 'a' } as unknown as ServerMessage);
      deliver(left('a'));
      setPeers([]);
      expect(pc.closed).toBe(false);
      expect(readRemoteMedia().carried.map((c) => c.id)).toEqual(['a']);

      deliver({ type: 'peer-joined', peer: moved('a', 'a2') } as unknown as ServerMessage);
      setPeers([moved('a', 'a2')]);
      await settle();
      expect(pc.closed).toBe(false);
      expect(readRemoteMedia().carried).toEqual([]);
      expect(Object.keys(readRemoteMedia().media)).toEqual(['a2']);
    });

    it('closes the link of a mover on the primary, where no host above exists to follow it to', async () => {
      const { deliver, setPeers } = await inCall([rh('a')], false);
      const pc = FakePeerConnection.instances[0]!;
      deliver({ type: 'rehome', from: 'a' } as unknown as ServerMessage);
      deliver(left('a'));
      setPeers([]);
      expect(pc.closed).toBe(true);
      expect(readRemoteMedia().carried).toEqual([]);
    });

    it("closes a mover's carried link once the follow window passes without us following", async () => {
      vi.useFakeTimers();
      const { deliver, setPeers } = await inCall([rh('a')]);
      const pc = FakePeerConnection.instances[0]!;
      deliver({ type: 'rehome', from: 'a' } as unknown as ServerMessage);
      deliver(left('a'));
      setPeers([]);
      expect(pc.closed).toBe(false);
      await tick(REHOME_FOLLOW_MS + HEALTH_TICK_MS * 2);
      expect(pc.closed).toBe(true);
      expect(readRemoteMedia().carried).toEqual([]);
    });

    it('closes the link of a peer that leaves long after a rehome it never followed', async () => {
      vi.useFakeTimers();
      const { deliver, setPeers } = await inCall([rh('a')]);
      const pc = FakePeerConnection.instances[0]!;

      // Any member may announce a move; a kick or ban that comes later is a departure, not that move.
      deliver({ type: 'rehome', from: 'a' } as unknown as ServerMessage);
      await tick(60_000);
      deliver(left('a'));
      setPeers([]);
      expect(pc.closed).toBe(true);
      expect(readRemoteMedia().carried).toEqual([]);
    });

    it('carries the connected link of a dropped peer that carries, on the primary too, and re-keys it when it reconnects', async () => {
      vi.useFakeTimers();
      const dropper = rh('a', { caps: ['rehome', 'carry'] });
      const { deliver, setPeers } = await inCall([dropper], false);
      const pc = FakePeerConnection.instances[0]!;

      deliver({ type: 'peer-left', peerId: 'a', dropped: true } as unknown as ServerMessage);
      setPeers([]);
      expect(pc.closed).toBe(false);
      expect(readRemoteMedia().carried.map((c) => c.id)).toEqual(['a']);
      await tick(REHOME_FOLLOW_MS + HEALTH_TICK_MS * 2);
      expect(pc.closed).toBe(false);

      deliver({ type: 'peer-joined', peer: { ...dropper, id: 'a2' } } as unknown as ServerMessage);
      setPeers([{ ...dropper, id: 'a2' }]);
      await settle();
      expect(pc.closed).toBe(false);
      expect(FakePeerConnection.instances).toHaveLength(1);
      expect(Object.keys(readRemoteMedia().media)).toEqual(['a2']);
    });

    it('closes the link of a dropped peer that does not carry, and of a dropped one not connected', async () => {
      const { deliver, setPeers } = await inCall([rh('a'), rh('b', { caps: ['rehome', 'carry'] })]);
      const [a, b] = [...FakePeerConnection.instances];
      act(() => b!.setConnectionState('disconnected'));
      deliver({ type: 'peer-left', peerId: 'a', dropped: true } as unknown as ServerMessage);
      deliver({ type: 'peer-left', peerId: 'b', dropped: true } as unknown as ServerMessage);
      setPeers([]);
      expect(a!.closed).toBe(true);
      expect(b!.closed).toBe(true);
      expect(readRemoteMedia().carried).toEqual([]);
    });

    it('closes the link of a peer that left without announcing it', async () => {
      const { deliver, setPeers } = await inCall([rh('a')]);
      const pc = FakePeerConnection.instances[0]!;

      deliver(left('a'));
      setPeers([]);
      expect(pc.closed).toBe(true);
      expect(readRemoteMedia().carried).toEqual([]);
    });
  });

  it('rebuilds when a carried peer returns without the cap', async () => {
    const { deliver } = await connectedThenLost([rh('a')]);
    const pc = FakePeerConnection.instances[0]!;
    deliver(freshWelcome([], 'self-2'));
    await settle();

    deliver({ type: 'peer-joined', peer: plain('a', { id: 'a2' }) } as unknown as ServerMessage);
    await settle();
    expect(pc.closed).toBe(true);
  });
});
