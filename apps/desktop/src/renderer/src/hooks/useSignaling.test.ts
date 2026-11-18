// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, cleanup } from '@testing-library/react';
import { PROTOCOL_VERSION, ownerStatement, type ServerMessage } from '@chickadee/shared';
import { newIdentity } from '../lib/testIdentity';
import { useSignaling, type JoinParams } from './useSignaling';
import {
  CONNECT_TIMEOUT_MS,
  COOLDOWN_RECONNECT_MS,
  FAILOVER_HOLD_MS,
  FAIL_BACK_INTERVAL_MS,
  MAX_RECONNECT_MS,
  ONLINE_PROBE_TIMEOUT_MS,
  PING_INTERVAL_MS,
  PONG_TIMEOUT_MS,
} from '../lib/reconnectPolicy';
import { readPresence, resetPresence } from '../lib/presence';
import { joinRoom, leaveRoom, readCurrentRoom, resetCurrentRoom } from '../lib/currentRoom';
import { readSetting, writeSettings } from '../lib/settings';
import { joinVideo, keepWatchable } from '../lib/videoSubscriptions';
import { HIDE_GRACE_MS, useVideoOptIn } from './useVideoSubscriptions';

const CHALLENGE_NONCE = 'n'.repeat(43);

/** Minimal controllable WebSocket stand-in: enough for connect()'s handler wiring. */
class MockWebSocket {
  static instances: MockWebSocket[] = [];
  // useSignaling compares readyState against the global's constant, which the stub replaces.
  static readonly OPEN = 1;
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: ((ev: { code: number; reason: string }) => void) | null = null;
  readyState = 0;
  sent: Record<string, unknown>[] = [];

  constructor(readonly url: string) {
    MockWebSocket.instances.push(this);
  }

  send(data: string): void {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }

  /** Connects, and the server's challenge follows; the join waits on the proof, so a test awaits an act around this. */
  open(): void {
    this.readyState = 1;
    this.onopen?.();
    this.onmessage?.({ data: JSON.stringify({ type: 'challenge', nonce: CHALLENGE_NONCE }) });
  }

  /** Defaults to an abnormal drop; a test passes the code a server closes with. */
  close(code = 1006, reason = ''): void {
    this.readyState = 3;
    const cb = this.onclose;
    this.onclose = null;
    cb?.({ code, reason });
  }
}

beforeEach(() => {
  MockWebSocket.instances = [];
  vi.stubGlobal('WebSocket', MockWebSocket);
  vi.useFakeTimers();
  resetPresence();
  resetCurrentRoom();
  writeSettings({
    spaces: [{ id: 's', name: 'S', rooms: ['general', 'lounge'].map((id) => ({ id, label: id, icon: 'i' })) }],
    activeSpaceId: 's',
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Drive a joined session through 11 failed connects: the point at which
 * MAX_RECONNECT_ATTEMPTS (10) is exhausted and the cooldown branch takes over. */
function driveToExhaustion(): void {
  for (let i = 0; i < 10; i++) {
    const current = MockWebSocket.instances[MockWebSocket.instances.length - 1];
    act(() => current.close());
    act(() => {
      vi.advanceTimersByTime(MAX_RECONNECT_MS);
    });
  }
  const last = MockWebSocket.instances[MockWebSocket.instances.length - 1];
  act(() => last.close());
}

describe('useSignaling reconnect-exhaustion recovery', () => {
  it('never gives up permanently: retries at COOLDOWN_RECONNECT_MS after the fast burst is exhausted', () => {
    const { result } = renderHook(() => useSignaling());
    act(() => result.current.join(JOIN));
    expect(MockWebSocket.instances.length).toBe(1);

    driveToExhaustion();

    expect(readPresence().status).toBe('error');
    const countAtExhaustion = MockWebSocket.instances.length;

    // No new attempt until the cooldown elapses.
    act(() => {
      vi.advanceTimersByTime(COOLDOWN_RECONNECT_MS - 1);
    });
    expect(MockWebSocket.instances.length).toBe(countAtExhaustion);

    // Cooldown elapses: the client retries on its own, indefinitely.
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(MockWebSocket.instances.length).toBe(countAtExhaustion + 1);

    // And it keeps looping: exhaust again, cooldown again.
    driveToExhaustion();
    expect(readPresence().status).toBe('error');
    const countAtSecondExhaustion = MockWebSocket.instances.length;
    act(() => {
      vi.advanceTimersByTime(COOLDOWN_RECONNECT_MS);
    });
    expect(MockWebSocket.instances.length).toBe(countAtSecondExhaustion + 1);
  });

  it('await reconnect() no-ops with no should-be-connected session', () => {
    const { result } = renderHook(() => useSignaling());
    act(() => result.current.reconnect());
    expect(MockWebSocket.instances.length).toBe(0);
  });

  it('await reconnect() no-ops after leave()', () => {
    const { result } = renderHook(() => useSignaling());
    act(() => result.current.join(JOIN));
    act(() => result.current.leave());
    const countAfterLeave = MockWebSocket.instances.length;
    act(() => result.current.reconnect());
    expect(MockWebSocket.instances.length).toBe(countAfterLeave);
  });

  it('await reconnect() skips the cooldown wait and retries immediately', () => {
    const { result } = renderHook(() => useSignaling());
    act(() => result.current.join(JOIN));
    driveToExhaustion();
    expect(readPresence().status).toBe('error');
    const countAtExhaustion = MockWebSocket.instances.length;

    act(() => result.current.reconnect());

    expect(MockWebSocket.instances.length).toBe(countAtExhaustion + 1);
    expect(readPresence().status).toBe('reconnecting');

    // The pending cooldown timer was cancelled, not left to double-fire.
    act(() => {
      vi.advanceTimersByTime(COOLDOWN_RECONNECT_MS);
    });
    expect(MockWebSocket.instances.length).toBe(countAtExhaustion + 1);
  });
});

describe('useSignaling with a socket it has replaced', () => {
  /** The sockets the hook still listens to: not closed, close handler attached. */
  const listening = (): MockWebSocket[] => MockWebSocket.instances.filter((s) => s.readyState !== 3 && s.onclose);

  /** The server answers: every socket still connecting opens and joins as user1, the newest is welcomed, and its join's ghost cleanup closes the rest. */
  async function serverRound(): Promise<void> {
    for (const s of listening()) if (s.readyState === 0) await act(async () => s.open());
    const live = listening();
    act(() => live.at(-1)?.onmessage?.({ data: JSON.stringify({ type: 'welcome', selfId: `s${MockWebSocket.instances.length}`, peers: [], rooms: [] }) }));
    for (const s of live.slice(0, -1)) act(() => s.close(1005));
    // Pings answered, so the heartbeat closes nothing.
    for (const s of listening()) s.onmessage?.({ data: JSON.stringify({ type: 'pong' }) });
    act(() => {
      vi.advanceTimersByTime(MAX_RECONNECT_MS);
    });
  }

  /** Settles on one welcomed socket and opens no more. */
  async function expectSettles(): Promise<void> {
    for (let i = 0; i < 3; i++) await serverRound();
    const count = MockWebSocket.instances.length;
    for (let i = 0; i < 3; i++) await serverRound();
    expect(MockWebSocket.instances.length).toBe(count);
    expect(listening()).toHaveLength(1);
    expect(readPresence().status).toBe('connected');
  }

  // Earlier tests' hooks stay mounted, and each would answer the online event below.
  beforeEach(() => cleanup());

  it('keeps the slow retry that Reconnect replaced while it was connecting, so once the server is back the two sockets evict each other for good', async () => {
    const { result } = renderHook(() => useSignaling());
    act(() => result.current.join(JOIN));
    driveToExhaustion();
    act(() => {
      vi.advanceTimersByTime(COOLDOWN_RECONNECT_MS);
    });
    expect(readPresence().status).toBe('error');

    act(() => result.current.reconnect());

    await expectSettles();
  });

  it('keeps a socket the heartbeat was still closing when the OS said online, so its close reconnects over the socket that replaced it, for good', async () => {
    await connected();
    deliver({ type: 'welcome', selfId: 'me', peers: [], rooms: [] });
    latest().readyState = 2;

    act(() => void window.dispatchEvent(new Event('online')));

    await expectSettles();
  });
});

const SPACE_FIELDS = { rooms: [], ownerId: 'owner1', bannerDataUrl: null, uiAccentColor: null };

const PROOF = 'p'.repeat(86);
const prove = vi.fn(async (_nonce: string, _host: string) => PROOF);

const JOIN: JoinParams = {
  spaceId: 'space1',
  userId: 'user1',
  prove,
  signalingUrls: () => ['ws://localhost:8080'],
  spaceFields: () => SPACE_FIELDS,
};

const CLIP_BOX = 'QUJF'.repeat(12);
const AVATAR_BOX = 'QUJD'.repeat(12);
const STATUS_BOX = 'QUJD'.repeat(12);

const latest = (): MockWebSocket => MockWebSocket.instances[MockWebSocket.instances.length - 1];

/** Joined, in the room 'general', with the socket open. */
async function connected() {
  const view = renderHook(() => useSignaling());
  act(() => void joinRoom('general'));
  act(() => view.result.current.join({ ...JOIN }));
  await act(async () => latest().open());
  return view.result;
}

/** The socket drops, the backoff runs out and the next socket opens. */
async function reconnect(): Promise<MockWebSocket> {
  act(() => latest().close());
  act(() => {
    vi.advanceTimersByTime(MAX_RECONNECT_MS);
  });
  await act(async () => latest().open());
  return latest();
}

const ofType = (socket: MockWebSocket, type: string) => socket.sent.filter((m) => m.type === type);

describe('useSignaling with a server that goes silent', () => {
  /** A socket whose close never completes, as on a blackholed path, where onclose fires 60 s later. */
  const silent = (socket: MockWebSocket): void => {
    socket.close = () => {
      socket.readyState = 2;
    };
  };

  // Earlier tests' hooks stay mounted, and each would answer the online event below.
  beforeEach(() => cleanup());

  it('gives up a connect the server never answers, and tries the next endpoint', () => {
    const { result } = renderHook(() => useSignaling());
    act(() => result.current.join({ ...JOIN, signalingUrls: () => ['ws://primary:1', 'ws://backup:2'] }));
    silent(latest());

    act(() => {
      vi.advanceTimersByTime(CONNECT_TIMEOUT_MS);
    });

    expect(readPresence().status).toBe('reconnecting');
    act(() => {
      vi.advanceTimersByTime(MAX_RECONNECT_MS);
    });
    expect(latest().url).toBe('ws://backup:2');
  });

  it('reconnects as soon as the heartbeat expires, not once the dead socket closes', async () => {
    await connected();
    silent(latest());
    const sockets = MockWebSocket.instances.length;

    act(() => {
      vi.advanceTimersByTime(PONG_TIMEOUT_MS + PING_INTERVAL_MS);
    });

    expect(readPresence().status).toBe('reconnecting');
    act(() => {
      vi.advanceTimersByTime(MAX_RECONNECT_MS);
    });
    expect(MockWebSocket.instances).toHaveLength(sockets + 1);
  });

  it('reconnects as soon as the online probe goes unanswered', async () => {
    await connected();
    deliver({ type: 'welcome', selfId: 'me', peers: [], rooms: [] });
    silent(latest());

    act(() => void window.dispatchEvent(new Event('online')));
    act(() => {
      vi.advanceTimersByTime(ONLINE_PROBE_TIMEOUT_MS);
    });

    expect(readPresence().status).toBe('reconnecting');
  });

  it("leaves the connect that replaced one alone when the replaced one's deadline passes", async () => {
    const { result } = renderHook(() => useSignaling());
    act(() => result.current.join({ ...JOIN }));
    act(() => {
      vi.advanceTimersByTime(CONNECT_TIMEOUT_MS / 2);
    });
    act(() => void window.dispatchEvent(new Event('online')));
    await act(async () => latest().open());
    deliver({ type: 'welcome', selfId: 'me', peers: [], rooms: [] });

    act(() => {
      vi.advanceTimersByTime(CONNECT_TIMEOUT_MS / 2);
    });

    expect(readPresence().status).toBe('connected');
    expect(MockWebSocket.instances).toHaveLength(2);
  });

  // Some platforms fire online with no outage behind it.
  it('keeps a socket that answers the online probe', async () => {
    await connected();
    deliver({ type: 'welcome', selfId: 'me', peers: [], rooms: [] });

    act(() => void window.dispatchEvent(new Event('online')));
    act(() => {
      vi.advanceTimersByTime(100);
    });
    deliver({ type: 'pong' });
    act(() => {
      vi.advanceTimersByTime(ONLINE_PROBE_TIMEOUT_MS);
    });

    expect(readPresence().status).toBe('connected');
    expect(MockWebSocket.instances).toHaveLength(1);
  });
});

const deliver = (message: Record<string, unknown>) =>
  act(() => latest().onmessage?.({ data: JSON.stringify(message) }));
/** Lets a verdict that waits on a signature check land. */
const settle = () => act(async () => {});
const PEER_A = { id: 'a', userId: 'user-a', displayName: 'Ada', speaking: false };

describe('useSignaling owner pin', () => {
  beforeEach(() => cleanup());

  const pinned = async () => {
    const [creator, next] = await Promise.all([newIdentity(), newIdentity()]);
    writeSettings({ spaces: [{ id: 'space1', name: 'S', rooms: [{ id: 'general', label: 'general', icon: 'i' }], ownerId: creator.userId }], activeSpaceId: 'space1' });
    const chain = [{ gen: 1, ownerId: next.userId, sig: await creator.sign(ownerStatement('space1', 1, next.userId)) }];
    return { creator, next, chain };
  };

  it('applies nothing from a server naming an owner the record cannot follow, and walks on', async () => {
    const { next } = await pinned();
    const signaling = await connected();
    const seen: string[] = [];
    act(() => void signaling.current.subscribe((message) => seen.push(message.type)));
    const refused = latest();
    deliver({ type: 'welcome', selfId: 'me', peers: [], rooms: [], ownerId: next.userId });
    expect(seen).toEqual([]);
    expect(readPresence()).toMatchObject({ status: 'reconnecting', ownerMismatch: true });
    act(() => {
      vi.advanceTimersByTime(MAX_RECONNECT_MS);
    });
    expect(latest()).not.toBe(refused);
  });

  it('holds what follows a hand-over until it verifies, then applies it all in order', async () => {
    const { next, chain } = await pinned();
    const signaling = await connected();
    const seen: string[] = [];
    act(() => void signaling.current.subscribe((message) => seen.push(message.type)));
    deliver({ type: 'welcome', selfId: 'me', peers: [], rooms: [], ownerId: next.userId, ownerChain: chain });
    deliver({ type: 'peer-joined', peer: PEER_A });
    expect(seen).toEqual([]);
    // The signature check runs on WebCrypto, which no fake timer moves.
    await act(() => vi.waitFor(() => expect(seen).toEqual(['welcome', 'peer-joined'])));
    expect(readPresence()).toMatchObject({ status: 'connected', ownerMismatch: false });
  });

  it('applies nothing a hand-over held back once its socket has dropped', async () => {
    const { creator, next, chain } = await pinned();
    const signaling = await connected();
    const seen: string[] = [];
    act(() => void signaling.current.subscribe((message) => seen.push(message.type)));
    const dropped = latest();
    deliver({ type: 'welcome', selfId: 'me', peers: [], rooms: [], ownerId: next.userId, ownerChain: chain });
    act(() => dropped.close());
    // WebCrypto work queued after the check, so the check has answered by the time it has.
    for (let i = 0; i < 10; i++) await act(async () => void (await creator.sign('wait')));
    expect(seen).toEqual([]);
    expect(readPresence().status).toBe('reconnecting');
  });

  it('retries at once when a pasted code clears the pin a mismatch stopped on', async () => {
    const { next } = await pinned();
    await connected();
    deliver({ type: 'welcome', selfId: 'me', peers: [], rooms: [], ownerId: next.userId });
    const count = MockWebSocket.instances.length;
    act(() => writeSettings({ spaces: [{ id: 'space1', name: 'S', rooms: [{ id: 'general', label: 'general', icon: 'i' }] }] }));
    expect(MockWebSocket.instances.length).toBe(count + 1);
  });

  it('retries a waiting walk at once when the record brings new servers, and on no other write', () => {
    const rooms = [{ id: 'general', label: 'general', icon: 'i' }];
    writeSettings({ spaces: [{ id: 'space1', name: 'S', rooms }], activeSpaceId: 'space1' });
    const view = renderHook(() => useSignaling());
    let urls = ['ws://old:1'];
    act(() => view.result.current.join({ ...JOIN, signalingUrls: () => urls }));
    act(() => latest().close());
    const count = MockWebSocket.instances.length;

    act(() => writeSettings({ spaces: [{ id: 'space1', name: 'Renamed', rooms }] }));
    expect(MockWebSocket.instances.length).toBe(count);

    urls = ['ws://old:1', 'ws://new:2'];
    act(() => writeSettings({ spaces: [{ id: 'space1', name: 'Renamed', rooms, fallbackSignalingUrls: ['ws://new:2'] }] }));
    expect(MockWebSocket.instances.length).toBe(count + 1);
  });

  it('leaves a changed pin to the rejoin, which would close a retry opened here', () => {
    const rooms = [{ id: 'general', label: 'general', icon: 'i' }];
    writeSettings({ spaces: [{ id: 'space1', name: 'S', rooms }], activeSpaceId: 'space1' });
    const view = renderHook(() => useSignaling());
    let urls = ['ws://old:1'];
    act(() => view.result.current.join({ ...JOIN, signalingUrls: () => urls }));
    act(() => latest().close());
    const count = MockWebSocket.instances.length;

    urls = ['ws://new:2'];
    act(() => writeSettings({ spaces: [{ id: 'space1', name: 'S', rooms, customSignalingUrl: 'ws://new:2' }] }));
    expect(MockWebSocket.instances.length).toBe(count);
  });
});

describe('useSignaling inbound messages', () => {
  it('reach every listener and then the presence state', async () => {
    const signaling = await connected();
    const seen: string[] = [];
    act(() => void signaling.current.subscribe((message) => seen.push(message.type)));

    deliver({ type: 'welcome', selfId: 'me', peers: [PEER_A], rooms: [] });
    expect(seen).toEqual(['welcome']);
    expect(readPresence().status).toBe('connected');
    expect(readPresence().peers.map((p) => p.id)).toEqual(['a']);

    deliver({ type: 'speaking-state', from: 'a', speaking: true });
    expect(readPresence().peers[0].speaking).toBe(true);
  });

  // App holds the connection: presence it doesn't select must not re-render it.
  it('does not re-render the component that holds it when a speaking edge arrives', async () => {
    let renders = 0;
    const view = renderHook(() => {
      renders += 1;
      return useSignaling();
    });
    act(() => view.result.current.join({ ...JOIN }));
    await act(async () => latest().open());
    deliver({ type: 'welcome', selfId: 'me', peers: [PEER_A], rooms: [] });
    const before = renders;

    deliver({ type: 'speaking-state', from: 'a', speaking: true });

    expect(renders).toBe(before);
    expect(readPresence().peers[0].speaking).toBe(true);
  });

  // The order the mesh and the health policy's grace window are built around.
  it('lets a listener see presence as it was before the message it is handed', async () => {
    const signaling = await connected();
    const seen: string[] = [];
    act(() => void signaling.current.subscribe(() => seen.push(readPresence().status)));

    deliver({ type: 'welcome', selfId: 'me', peers: [], rooms: [] });

    expect(seen).toEqual(['connecting']);
    expect(readPresence().status).toBe('connected');
  });

  // Persisted onto the Space record, where App's render threw on anything but a URL list.
  it('hands on a backup server list only as the URLs it can connect to', async () => {
    const signaling = await connected();
    const seen: ServerMessage[] = [];
    act(() => void signaling.current.subscribe((message) => seen.push(message)));
    deliver({ type: 'welcome', selfId: 'me', peers: [], rooms: [] });

    deliver({ type: 'space-fallbacks-state', spaceId: 'space1', urls: [1, 'wss://ok.example', 'javascript:alert(1)'] });

    expect(seen.at(-1)).toEqual({ type: 'space-fallbacks-state', spaceId: 'space1', urls: ['wss://ok.example'] });
  });

  // Room chat's listener tokenizes the text for mentions, which threw on anything but a string.
  it('never hands a listener a chat line whose text is not a string', async () => {
    const signaling = await connected();
    const seen: string[] = [];
    act(() => void signaling.current.subscribe((message) => seen.push(message.type)));
    deliver({ type: 'welcome', selfId: 'me', peers: [], rooms: [] });

    deliver({ type: 'chat', from: 'a', userId: 'user-a', text: { html: '<b>hi</b>' }, mid: 'm1' });

    expect(seen).toEqual(['welcome']);
  });

  it('stores a peer whose name box is not one as having none, shown as Someone', async () => {
    await connected();
    deliver({ type: 'welcome', selfId: 'me', peers: [], rooms: [] });

    deliver({ type: 'space-peer-update', presence: { peer: { ...PEER_A, nameBox: 42 }, roomId: null } });

    expect(readPresence().spacePresence[0]?.peer).toMatchObject({ nameBox: '', displayName: 'Someone' });
  });
});

describe('useSignaling join payload', () => {
  it('opens every socket with a join carrying the connection it was given, in the current room', async () => {
    await connected();
    const { spaceFields: _fields, signalingUrls: _urls, prove: _prove, ...connection } = JOIN;
    expect(latest().sent[0]).toMatchObject({ type: 'join', ...connection, ...SPACE_FIELDS, room: 'general', protocol: PROTOCOL_VERSION, proof: PROOF, caps: ['rehome'] });

    const next = await reconnect();
    expect(next.sent[0]).toMatchObject({ type: 'join', spaceId: 'space1', room: 'general', userId: 'user1', proof: PROOF });
    expect(prove).toHaveBeenLastCalledWith(CHALLENGE_NONCE, 'localhost:8080');
  });

  // A server with no record of the Space seeds itself from the first join after
  // a restart, so a value from the last join() call would revert what changed
  // since, for everyone: a room list, a banner, an owner handed on.
  it("carries the Space's rooms, owner, banner and accent as they are when the socket opens, not as they were at join()", async () => {
    let fields = SPACE_FIELDS as ReturnType<JoinParams['spaceFields']>;
    const view = renderHook(() => useSignaling());
    act(() => view.result.current.join({ ...JOIN, spaceFields: () => fields }));
    await act(async () => latest().open());

    const rooms = [{ id: 'general', box: AVATAR_BOX }];
    fields = { rooms, ownerId: 'owner2', bannerBox: AVATAR_BOX, uiAccentBox: STATUS_BOX };

    expect((await reconnect()).sent[0]).toMatchObject({ type: 'join', rooms, ownerId: 'owner2', bannerBox: AVATAR_BOX, uiAccentBox: STATUS_BOX });
  });

  it('carries the soundboard manifest and the shared-folder flag as they are when the socket opens', async () => {
    const signaling = await connected();
    act(() => signaling.current.setMirror('soundboard-manifest-state', { box: CLIP_BOX }));
    act(() => signaling.current.setMirror('shared-folder-state', { shared: true }));

    expect((await reconnect()).sent[0]).toMatchObject({ type: 'join', soundboardBox: CLIP_BOX, sharedFolder: true });
  });

  // The join used to carry what the last join() call was given, so a profile
  // changed since reached a reconnected socket stale, and was fanned out stale.
  it('carries the profile and status as they are when the socket opens, not as they were at join()', async () => {
    const signaling = await connected();
    act(() => signaling.current.setMirror('avatar-state', { box: AVATAR_BOX }));
    act(() => signaling.current.setMirror('accent-state', { box: 'accent-box' }));
    act(() => signaling.current.setMirror('voice-state', { box: 'voice-box' }));
    act(() => signaling.current.setMirror('name-state', { box: 'name-box' }));
    act(() => signaling.current.setMirror('status-state', { box: STATUS_BOX }));

    expect((await reconnect()).sent[0]).toMatchObject({
      type: 'join',
      avatarBox: AVATAR_BOX,
      accentBox: 'accent-box',
      voiceBox: 'voice-box',
      nameBox: 'name-box',
      statusBox: STATUS_BOX,
    });
  });

  // The server builds the new socket's Peer with defaults for what the join does
  // not carry, so those follow it; what it carries is never sent twice.
  it('follows every join with the mirrors it does not carry, and nothing else', async () => {
    const signaling = await connected();
    act(() => signaling.current.setMirror('mic-state', { muted: true }));
    act(() => signaling.current.setMirror('deafen-state', { deafened: true }));
    act(() => signaling.current.setMirror('avatar-state', { box: AVATAR_BOX }));

    const next = await reconnect();
    expect(next.sent.map((m) => m.type)).toEqual(['join', 'mic-state', 'deafen-state']);
    expect(next.sent[1]).toEqual({ type: 'mic-state', muted: true });
  });

  it("names a room switched to over the open socket in the next socket's join", async () => {
    await connected();
    act(() => void joinRoom('lounge'));
    expect(ofType(latest(), 'join-room')).toEqual([{ type: 'join-room', room: 'lounge' }]);

    expect((await reconnect()).sent[0]).toMatchObject({ type: 'join', room: 'lounge' });
  });

  // Rejoining it would put us back in the room with no media while we see the lobby.
  it('keeps the room and what presence said once the reconnect burst gives up, so the join that lands names it', async () => {
    await connected();
    expect(latest().sent[0]).toMatchObject({ type: 'join', room: 'general' });
    deliver({ type: 'welcome', selfId: 'me', peers: [PEER_A], rooms: [] });
    driveToExhaustion();
    expect(readPresence()).toMatchObject({ status: 'error', selfId: 'me' });
    expect(readPresence().peers.map((p) => p.id)).toEqual(['a']);
    expect(readCurrentRoom()).toBe('general');

    act(() => {
      vi.advanceTimersByTime(COOLDOWN_RECONNECT_MS);
    });
    await act(async () => latest().open());
    expect(latest().sent[0]).toMatchObject({ type: 'join', room: 'general' });
  });

  it('leaves the room when the Space refuses us, and when it removes us', async () => {
    await connected();
    deliver({ type: 'join-denied', spaceId: 'space1', reason: 'space-locked' });
    await settle();
    expect(readCurrentRoom()).toBeNull();

    await connected();
    deliver({ type: 'kicked', scope: 'space', spaceId: 'space1', reason: 'kicked' });
    expect(readCurrentRoom()).toBeNull();
  });

  it("treats a move denial without the owner's word as a failed attempt, keeping the room and the record", async () => {
    writeSettings({ spaces: [{ id: 'space1', name: 'S', rooms: [{ id: 'general', label: 'general', icon: 'i' }], ownerId: 'o'.repeat(43) }], activeSpaceId: 'space1' });
    await connected();
    const refused = latest();
    deliver({ type: 'join-denied', spaceId: 'space1', reason: 'space-moved', ownerId: 'o'.repeat(43) });
    await settle();
    expect(readPresence().status).toBe('reconnecting');
    expect(readCurrentRoom()).toBe('general');
    expect(readSetting('spaces').map((sp) => sp.id)).toEqual(['space1']);
    act(() => {
      vi.advanceTimersByTime(MAX_RECONNECT_MS);
    });
    expect(latest()).not.toBe(refused);
  });

  it('drops the verdict on a denial the session has moved past', async () => {
    const signaling = await connected();
    deliver({ type: 'join-denied', spaceId: 'space1', reason: 'banned' });
    act(() => signaling.current.join({ ...JOIN, spaceId: 'space2' }));
    await settle();
    expect(readPresence().status).toBe('connecting');
  });

  it('leaves the room with the Space', async () => {
    const signaling = await connected();
    act(() => signaling.current.leave());
    expect(readCurrentRoom()).toBeNull();
  });

  it('names no room in the next join after leaving one', async () => {
    await connected();
    act(() => leaveRoom());
    expect(ofType(latest(), 'join-room')).toEqual([{ type: 'join-room', room: null }]);

    expect((await reconnect()).sent[0]).toMatchObject({ type: 'join', room: null });
  });

  it('sends the shared-folder flag once per change', async () => {
    const signaling = await connected();
    act(() => signaling.current.setMirror('shared-folder-state', { shared: true }));
    act(() => signaling.current.setMirror('shared-folder-state', { shared: true }));
    act(() => signaling.current.setMirror('shared-folder-state', { shared: false }));

    expect(ofType(latest(), 'shared-folder-state')).toEqual([
      { type: 'shared-folder-state', shared: true },
      { type: 'shared-folder-state', shared: false },
    ]);
  });
});

describe('useSignaling join proof', () => {
  it('sends nothing on a socket before its challenge is answered', async () => {
    const view = renderHook(() => useSignaling());
    act(() => view.result.current.join({ ...JOIN }));
    const socket = latest();
    socket.readyState = 1;
    socket.onopen?.();
    act(() => view.result.current.setMirror('mic-state', { muted: true }));
    expect(socket.sent).toEqual([]);

    await act(async () => socket.onmessage?.({ data: JSON.stringify({ type: 'challenge', nonce: CHALLENGE_NONCE }) }));

    expect(socket.sent[0]).toMatchObject({ type: 'join', proof: PROOF });
    expect(prove).toHaveBeenLastCalledWith(CHALLENGE_NONCE, 'localhost:8080');
  });

  it('gives up a socket whose server never sends a challenge, like a failed connect', () => {
    const view = renderHook(() => useSignaling());
    act(() => view.result.current.join({ ...JOIN }));
    act(() => {
      latest().readyState = 1;
      latest().onopen?.();
    });
    expect(readPresence().status).toBe('connecting');

    act(() => {
      vi.advanceTimersByTime(CONNECT_TIMEOUT_MS);
    });

    expect(readPresence().status).toBe('reconnecting');
    expect(MockWebSocket.instances[0].sent).toEqual([]);
  });
});

describe('useSignaling final closes', () => {
  /** Long enough for the fast burst and the slow retry both to have fired. */
  const waitOut = () =>
    act(() => {
      vi.advanceTimersByTime(MAX_RECONNECT_MS + COOLDOWN_RECONNECT_MS);
    });

  it('stops at an outdated close, leaves the room and says an update is needed', async () => {
    await connected();
    const count = MockWebSocket.instances.length;
    act(() => latest().close(4001, 'This server needs a newer Chickadee.'));
    waitOut();

    expect(MockWebSocket.instances.length).toBe(count);
    expect(readCurrentRoom()).toBeNull();
    expect(readPresence()).toMatchObject({ status: 'kicked', updateRequired: true, error: 'This Space needs a newer Chickadee' });
  });

  // The backup runs the same code, and moving there alone would split the Space.
  it('shows a wrong join secret in our own words and walks no backup', async () => {
    const view = renderHook(() => useSignaling());
    act(() => view.result.current.join({ ...JOIN, signalingUrls: () => ['ws://primary:1', 'ws://backup:2'] }));
    await act(async () => latest().open());
    act(() => latest().close(4002, 'Wrong or missing join secret.'));
    waitOut();

    expect(MockWebSocket.instances.map((s) => s.url)).toEqual(['ws://primary:1']);
    expect(readPresence()).toMatchObject({ status: 'kicked', updateRequired: false, error: 'Wrong join secret · Ask the Space owner for it' });
  });

  it('keeps retrying a refusal outside the final range', async () => {
    await connected();
    const count = MockWebSocket.instances.length;
    act(() => latest().close(1013, 'server at capacity'));
    act(() => {
      vi.advanceTimersByTime(MAX_RECONNECT_MS);
    });

    expect(MockWebSocket.instances.length).toBe(count + 1);
    expect(readPresence().updateRequired).toBe(false);
  });
});

describe('video subscriptions follow the room', () => {
  afterEach(() => {
    cleanup();
    keepWatchable([]);
  });

  // The server's peer-joined carries our list as it stands, so a stale one makes the new room's peers send us video.
  it('announces an empty list before the join-room of the room it follows', async () => {
    const view = renderHook(() => {
      const signaling = useSignaling();
      useVideoOptIn(signaling.setMirror, true);
      return signaling;
    });
    act(() => void joinRoom('general'));
    act(() => view.result.current.join({ ...JOIN }));
    await act(async () => latest().open());
    act(() => joinVideo('u-x'));
    expect(ofType(latest(), 'sink-state').at(-1)).toMatchObject({ subscriptions: ['u-x'] });

    act(() => void joinRoom('lounge'));

    const sent = latest().sent;
    const sinks = sent.filter((m) => m.type === 'sink-state');
    expect(sinks.map((m) => m.subscriptions)).toEqual([[], ['u-x'], []]);
    const emptied = sent.lastIndexOf(sinks[2]);
    expect(emptied).toBeLessThan(sent.findIndex((m) => m.type === 'join-room' && m.room === 'lounge'));
  });
});

describe('video opt-in follows the window', () => {
  afterEach(() => {
    cleanup();
    keepWatchable([]);
    writeSettings({ compactMode: false });
  });

  async function optIn(visible: boolean) {
    const view = renderHook(({ visible }) => {
      const signaling = useSignaling();
      useVideoOptIn(signaling.setMirror, visible);
      return signaling;
    }, { initialProps: { visible } });
    act(() => void joinRoom('general'));
    act(() => view.result.current.join({ ...JOIN }));
    await act(async () => latest().open());
    return view;
  }
  const wants = () => ofType(latest(), 'sink-state').at(-1)?.wantsVideo;

  it('stops wanting video once the window stays hidden past the grace', async () => {
    const view = await optIn(true);
    expect(wants()).toBe(true);
    view.rerender({ visible: false });
    act(() => void vi.advanceTimersByTime(HIDE_GRACE_MS - 1));
    expect(wants()).toBe(true);
    act(() => void vi.advanceTimersByTime(1));
    expect(wants()).toBe(false);
  });

  it('wants video again the moment the window returns', async () => {
    const view = await optIn(true);
    view.rerender({ visible: false });
    act(() => void vi.advanceTimersByTime(HIDE_GRACE_MS));
    view.rerender({ visible: true });
    expect(wants()).toBe(true);
  });

  it('a hide shorter than the grace never stops the video', async () => {
    const view = await optIn(true);
    view.rerender({ visible: false });
    act(() => void vi.advanceTimersByTime(HIDE_GRACE_MS - 1));
    view.rerender({ visible: true });
    act(() => void vi.advanceTimersByTime(HIDE_GRACE_MS));
    expect(ofType(latest(), 'sink-state').every((m) => m.wantsVideo)).toBe(true);
  });

  it('a docked, visible window wants no video', async () => {
    await optIn(true);
    act(() => writeSettings({ compactMode: true }));
    expect(wants()).toBe(false);
  });
});

describe('useSignaling fail-back to the primary', () => {
  const PRIMARY = 'ws://primary:1';
  const BACKUP = 'ws://backup:2';

  /** Primary down, so the session lands on the backup (index 1) and is welcomed there. */
  async function onBackup(): Promise<void> {
    const view = renderHook(() => useSignaling());
    act(() => view.result.current.join({ ...JOIN, signalingUrls: () => [PRIMARY, BACKUP] }));
    act(() => latest().close());
    act(() => {
      vi.advanceTimersByTime(MAX_RECONNECT_MS);
    });
    expect(latest().url).toBe(BACKUP);
    await act(async () => latest().open());
    deliver({ type: 'welcome', selfId: 'me', peers: [], rooms: [] });
  }

  /** Time passes with the live socket answering its pings, so the heartbeat stays quiet. */
  function elapse(ms: number): void {
    for (let t = 0; t < ms; t += PING_INTERVAL_MS) {
      const live = latest();
      act(() => {
        vi.advanceTimersByTime(Math.min(PING_INTERVAL_MS, ms - t));
      });
      if (latest() === live) live.onmessage?.({ data: JSON.stringify({ type: 'pong' }) });
    }
  }

  const answer = async (probe: MockWebSocket, exists: boolean) => {
    await act(async () => probe.open());
    act(() => probe.onmessage?.({ data: JSON.stringify({ type: 'space-status', spaceId: 'space1', exists }) }));
  };

  it('re-joins the primary when it answers and the client is not in a room', async () => {
    await onBackup();
    const count = MockWebSocket.instances.length;
    elapse(FAIL_BACK_INTERVAL_MS);
    const probe = latest();
    expect(MockWebSocket.instances.length).toBe(count + 1);
    expect(probe.url).toBe(PRIMARY);

    await answer(probe, true);
    await act(async () => {});

    expect(MockWebSocket.instances.length).toBe(count + 2);
    expect(latest().url).toBe(PRIMARY);
    expect(readPresence().usingFallback).toBe(false);
  });

  it('keeps the session when the primary refuses a fail-back join as locked, and fails back no more', async () => {
    await onBackup();
    elapse(FAIL_BACK_INTERVAL_MS);
    await answer(latest(), true);
    await act(async () => {});
    expect(latest().url).toBe(PRIMARY);

    // The primary's roster forgot us while we were on the backup (gone past its window), so its lock reads us as a newcomer.
    await act(async () => latest().open());
    deliver({ type: 'join-denied', spaceId: 'space1', reason: 'space-locked' });
    await settle();
    expect(readPresence().status).not.toBe('kicked');
    act(() => {
      vi.advanceTimersByTime(MAX_RECONNECT_MS);
    });
    expect(latest().url).toBe(BACKUP);
    await act(async () => latest().open());
    deliver({ type: 'welcome', selfId: 'me', peers: [], rooms: [] });
    const count = MockWebSocket.instances.length;
    elapse(FAIL_BACK_INTERVAL_MS * 2);
    expect(MockWebSocket.instances.length).toBe(count);
  });

  it('still takes a lock refusal of an ordinary join as final', async () => {
    await onBackup();
    act(() => latest().close());
    act(() => {
      vi.advanceTimersByTime(MAX_RECONNECT_MS);
    });
    await act(async () => latest().open());
    deliver({ type: 'join-denied', spaceId: 'space1', reason: 'space-locked' });
    await settle();
    expect(readPresence().status).toBe('kicked');
  });

  it('probes nothing once the walk ranks the host it is on first', async () => {
    let walk = [PRIMARY, BACKUP];
    const view = renderHook(() => useSignaling());
    act(() => view.result.current.join({ ...JOIN, signalingUrls: () => walk }));
    act(() => latest().close());
    act(() => {
      vi.advanceTimersByTime(MAX_RECONNECT_MS);
    });
    await act(async () => latest().open());
    deliver({ type: 'welcome', selfId: 'me', peers: [], rooms: [] });
    walk = [BACKUP, PRIMARY];
    const count = MockWebSocket.instances.length;
    elapse(FAIL_BACK_INTERVAL_MS * 2);
    expect(MockWebSocket.instances.length).toBe(count);
  });

  it('opens no probe while in a room with others in it', async () => {
    await onBackup();
    act(() => void joinRoom('general'));
    deliver({ type: 'welcome', selfId: 'me', peers: [PEER_A], rooms: [] });
    const count = MockWebSocket.instances.length;
    elapse(FAIL_BACK_INTERVAL_MS * 2);
    expect(MockWebSocket.instances.length).toBe(count);
  });

  describe('with a call', () => {
    /** On the backup, in 'general' with PEER_A, whose caps and the server's `rehome` flag are given. */
    async function inCall(caps: string[], rehome: boolean): Promise<MockWebSocket> {
      const view = renderHook(() => useSignaling());
      act(() => void joinRoom('general'));
      act(() => view.result.current.join({ ...JOIN, signalingUrls: () => [PRIMARY, BACKUP] }));
      act(() => latest().close());
      act(() => {
        vi.advanceTimersByTime(MAX_RECONNECT_MS);
      });
      await act(async () => latest().open());
      deliver({ type: 'welcome', selfId: 'me', peers: [{ ...PEER_A, caps }], rooms: [], ownerId: null, ...(rehome ? { rehome: true } : {}) });
      return latest();
    }

    it('finishes where it is when a peer lacks the cap or the server relays no rehome', async () => {
      for (const [caps, rehome] of [[[], true], [['rehome'], false]] as const) {
        const backup = await inCall([...caps], rehome);
        const count = MockWebSocket.instances.length;
        elapse(FAIL_BACK_INTERVAL_MS * 2);
        expect(MockWebSocket.instances.length).toBe(count);
        expect(ofType(backup, 'rehome')).toEqual([]);
        cleanup();
      }
    });

    it('announces rehome, then moves with the roster kept, once every peer lists the cap', async () => {
      const backup = await inCall(['rehome'], true);
      elapse(FAIL_BACK_INTERVAL_MS);
      await answer(latest(), true);
      await act(async () => {});

      expect(ofType(backup, 'rehome')).toEqual([{ type: 'rehome' }]);
      expect(latest().url).toBe(PRIMARY);
      expect(readPresence()).toMatchObject({ status: 'reconnecting', selfId: 'me' });
      expect(readPresence().peers.map((p) => p.id)).toEqual(['a']);
    });

    it('probes at once when a room member announces it is moving', async () => {
      await inCall(['rehome'], true);
      const count = MockWebSocket.instances.length;
      deliver({ type: 'rehome', from: 'a' });
      expect(MockWebSocket.instances.length).toBe(count + 1);
      expect(latest().url).toBe(PRIMARY);
    });
  });

  it('probes from a room nobody else is in, since there is no call there to keep', async () => {
    await onBackup();
    act(() => void joinRoom('general'));
    const count = MockWebSocket.instances.length;
    elapse(FAIL_BACK_INTERVAL_MS);
    expect(MockWebSocket.instances.length).toBe(count + 1);
    expect(latest().url).toBe(PRIMARY);
  });

  it('stays on the backup while the primary is unreachable', async () => {
    await onBackup();
    elapse(FAIL_BACK_INTERVAL_MS);
    const probe = latest();
    const count = MockWebSocket.instances.length;
    act(() => probe.onerror?.());
    await act(async () => {});
    expect(MockWebSocket.instances.length).toBe(count);
    expect(readPresence().endpoint).toBe(BACKUP);
  });

  it('walks the backup list as it stands when the primary fails, not as it was at join', async () => {
    let urls = [PRIMARY];
    const view = renderHook(() => useSignaling());
    act(() => view.result.current.join({ ...JOIN, signalingUrls: () => urls }));
    await act(async () => latest().open());
    deliver({ type: 'welcome', selfId: 'me', peers: [], rooms: [] });

    urls = [PRIMARY, BACKUP];
    act(() => latest().close());
    act(() => {
      vi.advanceTimersByTime(MAX_RECONNECT_MS);
    });
    // The first retry goes back to the host that welcomed us; only when it fails past the hold-down does the walk move on.
    expect(latest().url).toBe(PRIMARY);
    vi.setSystemTime(Date.now() + FAILOVER_HOLD_MS);
    act(() => latest().close());
    act(() => {
      vi.advanceTimersByTime(MAX_RECONNECT_MS);
    });

    expect(latest().url).toBe(BACKUP);
  });

  it('starts no timer or probe when connected on the primary', async () => {
    const view = renderHook(() => useSignaling());
    act(() => view.result.current.join({ ...JOIN, signalingUrls: () => [PRIMARY, BACKUP] }));
    await act(async () => latest().open());
    deliver({ type: 'welcome', selfId: 'me', peers: [], rooms: [] });
    const count = MockWebSocket.instances.length;
    elapse(FAIL_BACK_INTERVAL_MS * 2);
    expect(MockWebSocket.instances.length).toBe(count);
  });

  const FP = `?fp=${'A'.repeat(43)}`;
  const LAN = `wss://192.168.2.5:1/${FP}`;
  const PUBLIC = `wss://203.0.113.7:1/${FP}`;

  it("races a host's addresses and dials the one that answers", async () => {
    const view = renderHook(() => useSignaling());
    act(() => view.result.current.join({ ...JOIN, signalingUrls: () => [LAN, PUBLIC] }));
    const probes = MockWebSocket.instances.slice();
    expect(probes.map((p) => p.url)).toEqual([LAN, PUBLIC]);
    expect(readPresence().endpoint).toBe(LAN);

    await answer(probes[1], true);
    await act(async () => {});

    expect(MockWebSocket.instances).toHaveLength(3);
    expect(latest().url).toBe(PUBLIC);
    expect(readPresence().endpoint).toBe(PUBLIC);
  });

  it('starts no fail-back timer while on another address of host 0', async () => {
    const view = renderHook(() => useSignaling());
    act(() => view.result.current.join({ ...JOIN, signalingUrls: () => [LAN, PUBLIC] }));
    await answer(MockWebSocket.instances[1], true);
    await act(async () => {});
    await act(async () => latest().open());
    deliver({ type: 'welcome', selfId: 'me', peers: [], rooms: [] });
    const count = MockWebSocket.instances.length;
    elapse(FAIL_BACK_INTERVAL_MS * 2);
    expect(MockWebSocket.instances.length).toBe(count);
  });

  it('dials nothing from a race that leave() superseded', async () => {
    const view = renderHook(() => useSignaling());
    act(() => view.result.current.join({ ...JOIN, signalingUrls: () => [LAN, PUBLIC] }));
    act(() => view.result.current.leave());
    await answer(MockWebSocket.instances[1], true);
    await act(async () => {});
    expect(MockWebSocket.instances).toHaveLength(2);
  });

  it('counts a race that finds nothing as one failed attempt and tries the next host', async () => {
    const view = renderHook(() => useSignaling());
    act(() => view.result.current.join({ ...JOIN, signalingUrls: () => [LAN, PUBLIC, BACKUP] }));
    for (const probe of MockWebSocket.instances.slice()) act(() => probe.onerror?.());
    await act(async () => {});
    act(() => {
      vi.advanceTimersByTime(MAX_RECONNECT_MS);
    });
    expect(latest().url).toBe(BACKUP);
  });

  it('keeps retrying the host that welcomed us until the hold-down passes, then reaches the next', async () => {
    const view = renderHook(() => useSignaling());
    act(() => view.result.current.join({ ...JOIN, signalingUrls: () => [PRIMARY, BACKUP] }));
    await act(async () => latest().open());
    deliver({ type: 'welcome', selfId: 'me', peers: [], rooms: [] });

    for (let i = 0; i < 3; i++) {
      act(() => latest().close());
      act(() => {
        vi.advanceTimersByTime(MAX_RECONNECT_MS);
      });
      expect(latest().url).toBe(PRIMARY);
    }

    vi.setSystemTime(Date.now() + FAILOVER_HOLD_MS);
    act(() => latest().close());
    act(() => {
      vi.advanceTimersByTime(MAX_RECONNECT_MS);
    });
    expect(latest().url).toBe(BACKUP);
  });

  it('reaches the next host at once when it never welcomed us', () => {
    const view = renderHook(() => useSignaling());
    act(() => view.result.current.join({ ...JOIN, signalingUrls: () => [PRIMARY, BACKUP] }));
    act(() => latest().close());
    act(() => {
      vi.advanceTimersByTime(MAX_RECONNECT_MS);
    });
    expect(latest().url).toBe(BACKUP);
  });

  it('stays on the backup when the primary answers that the Space is not there', async () => {
    await onBackup();
    elapse(FAIL_BACK_INTERVAL_MS);
    const probe = latest();
    const count = MockWebSocket.instances.length;
    await act(async () => probe.open());
    act(() => probe.onmessage?.({ data: JSON.stringify({ type: 'space-status', spaceId: 'space1', exists: false, reason: 'not-found' }) }));
    await act(async () => {});
    expect(MockWebSocket.instances.length).toBe(count);
    expect(readPresence().endpoint).toBe(BACKUP);
  });

  it('retries the server it was connected to before walking to a backup', async () => {
    const view = renderHook(() => useSignaling());
    act(() => view.result.current.join({ ...JOIN, signalingUrls: () => [PRIMARY, BACKUP] }));
    await act(async () => latest().open());
    deliver({ type: 'welcome', selfId: 'me', peers: [], rooms: [] });

    act(() => latest().close());
    act(() => {
      vi.advanceTimersByTime(MAX_RECONNECT_MS);
    });

    expect(latest().url).toBe(PRIMARY);
  });
});
