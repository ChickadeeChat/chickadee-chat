// @vitest-environment jsdom
import { renderHook, act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClientMessage, Peer, ServerMessage } from '@chickadee/shared';
import { FakePeerConnection, installRtcFakes } from '../webrtc/rtcFakes';
import { HEALTH_TICK_MS, MESH_CONNECT_TIMEOUT_MS } from '../webrtc/connectionHealthPolicy';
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

function setup(status: ConnectionStatus = 'connected') {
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
      media: {} as never,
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

/** A capture stream of one track, with what the mesh calls on either kind. */
function fakeStream(kind: 'audio' | 'video'): MediaStream {
  const tracks = [{ kind, stop: vi.fn(), enabled: true, onended: null, contentHint: '' }];
  return {
    id: `${kind}-stream`,
    getTracks: () => tracks,
    getAudioTracks: () => tracks.filter((t) => t.kind === 'audio'),
    getVideoTracks: () => tracks.filter((t) => t.kind === 'video'),
    addTrack: vi.fn(),
    removeTrack: vi.fn(),
  } as unknown as MediaStream;
}

/** A mic and a camera, so the camera has a stream to join. */
function withCamera(): void {
  Object.defineProperty(globalThis.navigator, 'mediaDevices', {
    configurable: true,
    value: {
      getUserMedia: (c: MediaStreamConstraints) => Promise.resolve(fakeStream(c.video ? 'video' : 'audio')),
      enumerateDevices: () => Promise.resolve([]),
    },
  });
  // jsdom has no AudioContext: the shared one logs, and the raw mic stream is used.
  vi.spyOn(console, 'error').mockImplementation(() => {});
}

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
  restore();
  vi.useRealTimers();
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
    withCamera();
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
    withCamera();
    const { view, sent } = setup();
    const camera = (): boolean[] => sent.flatMap((m) => (m.type === 'cam-state' ? [m.on] : []));

    act(() => view.result.current.toggleCamera());
    await flush();
    act(() => view.result.current.teardown());
    expect(camera().at(-1)).toBe(false);
  });

  it('leaves telling a new socket about the camera to the Local Peer', async () => {
    withCamera();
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
