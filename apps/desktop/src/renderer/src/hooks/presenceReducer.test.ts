import { describe, it, expect } from 'vitest';
import { PEER_MIRRORS, parseServerMessage, spaceDelta, type ClientMessage, type Peer, type PeerId, type PeerMirrorType, type ServerMessage } from '@chickadee/shared';
import { applyPresenceUpdate, closeRefusal } from './presenceReducer';
import { see, type SeenPeer } from '../lib/peerBoxes';
import type { SignalingState } from './useSignaling';

const BASE_STATE: SignalingState = {
  status: 'idle',
  selfId: null,
  peers: [],
  error: null,
  spacePresence: [],
  spotlightHolderId: null,
  spotlightKind: null,
  moderatorId: null,
  mutedSoundboards: [],
  lockedRooms: [],
  endpoint: '',
  usingFallback: false,
  serverRolls: false,
  spaceMove: false,
  updateRequired: false,
};
const BOX = 'QUJD'.repeat(12);
const NEW_BOX = 'QUJE'.repeat(12);

/** A member as presence holds them, whose boxes have not opened; `over` may set what they opened to. */
function makePeer(over: Partial<SeenPeer> & { id: PeerId }): SeenPeer {
  return {
    ...see({
      id: over.id,
      userId: `uid-${over.id}`,
      nameBox: BOX,
      muted: false,
      speaking: false,
      cameraOn: false,
      screenStreamId: null,
      deafened: false,
      statusBox: BOX,
      avatarBox: BOX,
      voiceBox: BOX,
      accentBox: BOX,
      wantsVideo: true,
      videoSubscriptions: [],
      soundboardClips: [],
      sharedFolder: false,
      whispersOff: false,
      whisperKey: '',
    }),
    displayName: String(over.id),
    ...over,
  };
}

/** What the server sends of a member: their boxes, none of what they opened to. */
function wireOf(peer: SeenPeer): Peer {
  const { displayName: _n, avatarDataUrl: _a, accentColor: _c, voicePreference: _v, status: _s, customStatus: _cs, opened: _o, ...wire } = peer;
  return wire;
}

describe('applyPresenceUpdate', () => {
  it('welcome sets connected status, selfId and peers', () => {
    const peers = [makePeer({ id: 'a' })];
    const rooms = [{ id: 'gaming', label: 'Gaming', icon: 'sofa' }];
    const next = applyPresenceUpdate(BASE_STATE, {
      type: 'welcome',
      selfId: 'me',
      peers,
      rooms,
    } as ServerMessage);
    expect(next.status).toBe('connected');
    expect(next.selfId).toBe('me');
    expect(next.peers).toEqual(peers);
    expect(next.error).toBeNull();
  });

  it('peer-joined appends, and is idempotent on a duplicate id', () => {
    const start: SignalingState = { ...BASE_STATE, peers: [makePeer({ id: 'a' })] };
    const joined = applyPresenceUpdate(start, { type: 'peer-joined', peer: makePeer({ id: 'b' }) } as ServerMessage);
    expect(joined.peers.map((p) => p.id)).toEqual(['a', 'b']);

    const dup = applyPresenceUpdate(joined, { type: 'peer-joined', peer: makePeer({ id: 'b' }) } as ServerMessage);
    expect(dup).toBe(joined); // unchanged reference
  });

  it('peer-left removes the matching peer', () => {
    const start: SignalingState = { ...BASE_STATE, peers: [makePeer({ id: 'a' }), makePeer({ id: 'b' })] };
    const next = applyPresenceUpdate(start, { type: 'peer-left', peerId: 'a' } as ServerMessage);
    expect(next.peers.map((p) => p.id)).toEqual(['b']);
  });

  it('mic-state updates only the addressed peer and only its muted flag', () => {
    const start: SignalingState = { ...BASE_STATE, peers: [makePeer({ id: 'a' }), makePeer({ id: 'b' })] };
    const next = applyPresenceUpdate(start, { type: 'mic-state', from: 'b', muted: true } as ServerMessage);
    expect(next.peers.find((p) => p.id === 'a')?.muted).toBe(false);
    const b = next.peers.find((p) => p.id === 'b');
    expect(b?.muted).toBe(true);
    expect(b?.cameraOn).toBe(false); // other fields untouched
  });

  it('soundboard-manifest-state updates only the addressed peer\'s clip library', () => {
    const start: SignalingState = { ...BASE_STATE, peers: [makePeer({ id: 'a' }), makePeer({ id: 'b' })] };
    const clips = [{ hash: 'a'.repeat(64), name: 'Air Horn', durationMs: 2000, sizeBytes: 40_000 }];
    const next = applyPresenceUpdate(start, {
      type: 'soundboard-manifest-state',
      from: 'b',
      clips,
    } as ServerMessage);
    expect(next.peers.find((p) => p.id === 'a')?.soundboardClips).toEqual([]);
    expect(next.peers.find((p) => p.id === 'b')?.soundboardClips).toEqual(clips);
  });

  it('speaking-state updates only the addressed peer and only its speaking flag', () => {
    const start: SignalingState = { ...BASE_STATE, peers: [makePeer({ id: 'a' }), makePeer({ id: 'b' })] };
    const next = applyPresenceUpdate(start, { type: 'speaking-state', from: 'b', speaking: true } as ServerMessage);
    expect(next.peers.find((p) => p.id === 'a')?.speaking).toBe(false);
    const b = next.peers.find((p) => p.id === 'b');
    expect(b?.speaking).toBe(true);
    expect(b?.muted).toBe(false);
  });

  it('cam-state writes the on flag onto cameraOn', () => {
    const start: SignalingState = { ...BASE_STATE, peers: [makePeer({ id: 'a' }), makePeer({ id: 'b' })] };
    const next = applyPresenceUpdate(start, { type: 'cam-state', from: 'b', on: true } as ServerMessage);
    expect(next.peers.find((p) => p.id === 'a')?.cameraOn).toBe(false);
    const b = next.peers.find((p) => p.id === 'b');
    expect(b?.cameraOn).toBe(true);
    expect(b?.speaking).toBe(false);
  });

  it('screen-state writes streamId onto screenStreamId, and clears it on null', () => {
    const start: SignalingState = { ...BASE_STATE, peers: [makePeer({ id: 'a' }), makePeer({ id: 'b' })] };
    const sharing = applyPresenceUpdate(start, { type: 'screen-state', from: 'b', streamId: 'stream-1' } as ServerMessage);
    expect(sharing.peers.find((p) => p.id === 'a')?.screenStreamId).toBeNull();
    expect(sharing.peers.find((p) => p.id === 'b')?.screenStreamId).toBe('stream-1');

    const stopped = applyPresenceUpdate(sharing, { type: 'screen-state', from: 'b', streamId: null } as ServerMessage);
    expect(stopped.peers.find((p) => p.id === 'b')?.screenStreamId).toBeNull();
  });

  it('deafen-state updates only the addressed peer and only its deafened flag', () => {
    const start: SignalingState = { ...BASE_STATE, peers: [makePeer({ id: 'a' }), makePeer({ id: 'b' })] };
    const next = applyPresenceUpdate(start, { type: 'deafen-state', from: 'b', deafened: true } as ServerMessage);
    expect(next.peers.find((p) => p.id === 'a')?.deafened).toBe(false);
    const b = next.peers.find((p) => p.id === 'b');
    expect(b?.deafened).toBe(true);
    expect(b?.muted).toBe(false);
  });

  it("status-state replaces only the addressed peer's box", () => {
    const start: SignalingState = { ...BASE_STATE, peers: [makePeer({ id: 'a' }), makePeer({ id: 'b' })] };
    const next = applyPresenceUpdate(start, { type: 'status-state', from: 'b', box: BOX });
    expect(next.peers.find((p) => p.id === 'a')).toBe(start.peers[0]);
    expect(next.peers.find((p) => p.id === 'b')?.statusBox).toBe(BOX);
  });

  it.each([
    ['avatar-state', 'avatarBox'],
    ['voice-state', 'voiceBox'],
    ['accent-state', 'accentBox'],
    ['name-state', 'nameBox'],
  ] as const)("%s replaces only the addressed peer's %s", (type, field) => {
    const start: SignalingState = { ...BASE_STATE, peers: [makePeer({ id: 'a' }), makePeer({ id: 'b' })] };
    const next = applyPresenceUpdate(start, { type, from: 'b', box: NEW_BOX } as ServerMessage);
    expect(next.peers[0]).toBe(start.peers[0]);
    expect(next.peers[1]?.[field]).toBe(NEW_BOX);
  });

  it('keeps what a box opened to until the new box opens, and marks it unopened meanwhile', () => {
    const start: SignalingState = { ...BASE_STATE, peers: [makePeer({ id: 'b', displayName: 'Ada', opened: { name: true } })] };
    const renamed = applyPresenceUpdate(start, { type: 'name-state', from: 'b', box: NEW_BOX });
    expect(renamed.peers[0]).toMatchObject({ displayName: 'Ada', opened: {} });
    const muted = applyPresenceUpdate(start, { type: 'mic-state', from: 'b', muted: true });
    expect(muted.peers[0]?.opened).toEqual({ name: true });
  });

  it('shows the placeholder at once for an emptied box', () => {
    const start: SignalingState = { ...BASE_STATE, peers: [makePeer({ id: 'b', displayName: 'Ada', opened: { name: true } })] };
    expect(applyPresenceUpdate(start, { type: 'name-state', from: 'b', box: '' }).peers[0]?.displayName).toBe('Someone');
  });

  it('keeps what a member opened to across a fresh copy from the server whose boxes match', () => {
    const known = makePeer({ id: 'b', displayName: 'Ada', opened: { name: true } });
    const start: SignalingState = { ...BASE_STATE, spacePresence: [{ peer: known, roomId: null }] };
    const joined = applyPresenceUpdate(start, { type: 'peer-joined', peer: wireOf(known) });
    expect(joined.peers[0]).toMatchObject({ displayName: 'Ada', opened: { name: true } });
    const fresh = applyPresenceUpdate(BASE_STATE, { type: 'peer-joined', peer: wireOf(known) });
    expect(fresh.peers[0]).toMatchObject({ displayName: 'Someone', opened: {} });
  });

  it('sink-state writes both subscription fields onto the addressed peer', () => {
    const start: SignalingState = { ...BASE_STATE, peers: [makePeer({ id: 'a' }), makePeer({ id: 'b' })] };
    const next = applyPresenceUpdate(start, {
      type: 'sink-state',
      from: 'b',
      subscriptions: ['uid-a'],
      wantsVideo: false,
    } as ServerMessage);
    const a = next.peers.find((p) => p.id === 'a');
    expect(a?.wantsVideo).toBe(true);
    expect(a?.videoSubscriptions).toEqual([]);
    const b = next.peers.find((p) => p.id === 'b');
    expect(b?.wantsVideo).toBe(false);
    expect(b?.videoSubscriptions).toEqual(['uid-a']);
  });

  it('a mirror for an unknown peer leaves every peer untouched', () => {
    const start: SignalingState = { ...BASE_STATE, peers: [makePeer({ id: 'a' }), makePeer({ id: 'b' })] };
    const next = applyPresenceUpdate(start, { type: 'mic-state', from: 'ghost', muted: true } as ServerMessage);
    expect(next.peers).toEqual(start.peers);
  });

  it('returns the same state for an unhandled message type', () => {
    const next = applyPresenceUpdate(BASE_STATE, { type: 'pong' } as ServerMessage);
    expect(next).toBe(BASE_STATE);
  });

  it('welcome carries the current stage holder (spotlight) for mid-join clients', () => {
    const next = applyPresenceUpdate(BASE_STATE, {
      type: 'welcome',
      selfId: 'me',
      peers: [makePeer({ id: 'a' })],
      rooms: [],
      spotlightHolderId: 'a',
      spotlightKind: 'screen',
    } as ServerMessage);
    expect(next.spotlightHolderId).toBe('a');
    expect(next.spotlightKind).toBe('screen');
  });

  it('spotlight-state sets the holder + kind, and null frees the stage', () => {
    const claimed = applyPresenceUpdate(BASE_STATE, {
      type: 'spotlight-state',
      holderId: 'a',
      kind: 'camera',
    } as ServerMessage);
    expect(claimed.spotlightHolderId).toBe('a');
    expect(claimed.spotlightKind).toBe('camera');

    const freed = applyPresenceUpdate(claimed, {
      type: 'spotlight-state',
      holderId: null,
      kind: null,
    } as ServerMessage);
    expect(freed.spotlightHolderId).toBeNull();
    expect(freed.spotlightKind).toBeNull();
  });

  it('peer-left clears the stage if the leaver was holding it', () => {
    const start: SignalingState = {
      ...BASE_STATE,
      peers: [makePeer({ id: 'a' }), makePeer({ id: 'b' })],
      spotlightHolderId: 'a',
      spotlightKind: 'screen',
    };
    const next = applyPresenceUpdate(start, { type: 'peer-left', peerId: 'a' } as ServerMessage);
    expect(next.spotlightHolderId).toBeNull();
    expect(next.spotlightKind).toBeNull();
  });

  it('peer-left keeps the stage when a different peer leaves', () => {
    const start: SignalingState = {
      ...BASE_STATE,
      peers: [makePeer({ id: 'a' }), makePeer({ id: 'b' })],
      spotlightHolderId: 'a',
      spotlightKind: 'screen',
    };
    const next = applyPresenceUpdate(start, { type: 'peer-left', peerId: 'b' } as ServerMessage);
    expect(next.spotlightHolderId).toBe('a');
  });

  it('welcome carries the room moderator, defaulting to null when omitted (lobby)', () => {
    const withMod = applyPresenceUpdate(BASE_STATE, {
      type: 'welcome',
      selfId: 'me',
      peers: [],
      rooms: [],
      moderatorId: 'a',
    } as ServerMessage);
    expect(withMod.moderatorId).toBe('a');

    const lobby = applyPresenceUpdate(withMod, {
      type: 'welcome',
      selfId: 'me',
      peers: [],
      rooms: [],
    } as ServerMessage);
    expect(lobby.moderatorId).toBeNull();
  });

  it('welcome merges space-scoped moderation fields with omit-means-keep', () => {
    const fresh = applyPresenceUpdate(BASE_STATE, {
      type: 'welcome',
      selfId: 'me',
      peers: [],
      rooms: [],
      lockedRooms: ['gaming'],
    } as ServerMessage);
    expect(fresh.lockedRooms).toEqual(['gaming']);

    // A room-switch welcome omits the space fields: they must survive.
    const switched = applyPresenceUpdate(fresh, {
      type: 'welcome',
      selfId: 'me',
      peers: [],
      rooms: [],
      moderatorId: 'me',
    } as ServerMessage);
    expect(switched.lockedRooms).toEqual(['gaming']);
  });

  it.each(['serverRolls', 'spaceMove'] as const)('%s follows a fresh-join welcome and survives a room-switch welcome', (flag) => {
    const welcome = (extra: object): ServerMessage => ({ type: 'welcome', selfId: 'me', peers: [], rooms: [], ...extra }) as ServerMessage;
    const fresh = applyPresenceUpdate(BASE_STATE, welcome({ ownerId: null, recentSpaceChat: [], [flag]: true }));
    expect(fresh[flag]).toBe(true);
    expect(applyPresenceUpdate(fresh, welcome({}))[flag]).toBe(true);
    // A failover to a server without the flag must read false again.
    expect(applyPresenceUpdate(fresh, welcome({ ownerId: null, recentSpaceChat: [] }))[flag]).toBe(false);
    // A fresh join that holds no Space chat is still a fresh join.
    expect(applyPresenceUpdate(fresh, welcome({ ownerId: null }))[flag]).toBe(false);
  });

  it('moderator-state sets the holder', () => {
    const next = applyPresenceUpdate(BASE_STATE, { type: 'moderator-state', holderId: 'b' } as ServerMessage);
    expect(next.moderatorId).toBe('b');
  });

  it('peer-left clears the moderator if the leaver held it, keeps it otherwise', () => {
    const start: SignalingState = { ...BASE_STATE, peers: [makePeer({ id: 'a' }), makePeer({ id: 'b' })], moderatorId: 'a' };
    const modLeft = applyPresenceUpdate(start, { type: 'peer-left', peerId: 'a' } as ServerMessage);
    expect(modLeft.moderatorId).toBeNull();
    const otherLeft = applyPresenceUpdate(start, { type: 'peer-left', peerId: 'b' } as ServerMessage);
    expect(otherLeft.moderatorId).toBe('a');
  });

  it('soundboard-mute-state adds and removes userIds without duplicates', () => {
    const muted = applyPresenceUpdate(BASE_STATE, { type: 'soundboard-mute-state', room: 'general', userId: 'user-a', muted: true } as ServerMessage);
    expect(muted.mutedSoundboards).toEqual(['user-a']);
    const again = applyPresenceUpdate(muted, { type: 'soundboard-mute-state', room: 'general', userId: 'user-a', muted: true } as ServerMessage);
    expect(again.mutedSoundboards).toEqual(['user-a']);
    const unmuted = applyPresenceUpdate(again, { type: 'soundboard-mute-state', room: 'general', userId: 'user-a', muted: false } as ServerMessage);
    expect(unmuted.mutedSoundboards).toEqual([]);
  });

  // Room-scoped, unlike the space fields beside it: leaving a room where you
  // were muted must not carry that state into the next one.
  it('a welcome without the room-scoped mute list clears it', () => {
    const muted = applyPresenceUpdate(BASE_STATE, { type: 'soundboard-mute-state', room: 'general', userId: 'user-a', muted: true } as ServerMessage);
    const lobby = applyPresenceUpdate(muted, { type: 'welcome', selfId: 's', peers: [], rooms: [] } as ServerMessage);
    expect(lobby.mutedSoundboards).toEqual([]);
  });

  it('room-lock-state adds and removes bare room ids without duplicates', () => {
    const locked = applyPresenceUpdate(BASE_STATE, { type: 'room-lock-state', spaceId: 's', room: 'gaming', locked: true } as ServerMessage);
    expect(locked.lockedRooms).toEqual(['gaming']);
    const relocked = applyPresenceUpdate(locked, { type: 'room-lock-state', spaceId: 's', room: 'gaming', locked: true } as ServerMessage);
    expect(relocked.lockedRooms).toEqual(['gaming']);
    const unlocked = applyPresenceUpdate(relocked, { type: 'room-lock-state', spaceId: 's', room: 'gaming', locked: false } as ServerMessage);
    expect(unlocked.lockedRooms).toEqual([]);
  });

  it('ban-state is not presence', () => {
    // The ban list lives on the saved Space record (lib/spaceSync.ts).
    const banned = applyPresenceUpdate(BASE_STATE, {
      type: 'ban-state',
      spaceId: 's',
      bannedUsers: [{ userId: 'u1', nameBox: BOX }],
    } as ServerMessage);
    expect(banned).toBe(BASE_STATE);
  });

  it('kicked scope:space is terminal, like join-denied, with a reason-specific message', () => {
    const start: SignalingState = {
      ...BASE_STATE,
      status: 'connected',
      selfId: 'me',
      peers: [makePeer({ id: 'a' })],
    };
    const kicked = applyPresenceUpdate(start, { type: 'kicked', scope: 'space', reason: 'kicked' } as ServerMessage);
    expect(kicked.status).toBe('kicked');
    expect(kicked.selfId).toBeNull();
    expect(kicked.peers).toEqual([]);
    expect(kicked.error).toContain('removed');

    const banned = applyPresenceUpdate(start, { type: 'kicked', scope: 'space', reason: 'banned' } as ServerMessage);
    expect(banned.status).toBe('kicked');
    expect(banned.error).toContain('banned');
  });

  it('kicked scope:room leaves the state untouched (App handles the lobby return)', () => {
    const start: SignalingState = { ...BASE_STATE, status: 'connected', selfId: 'me' };
    const next = applyPresenceUpdate(start, { type: 'kicked', scope: 'room', room: 'gaming', reason: 'kicked' } as ServerMessage);
    expect(next).toBe(start);
    // A full or locked room is refused the same way, so it never ends the session.
    const refused = applyPresenceUpdate(start, { type: 'kicked', scope: 'room', room: 'duo', reason: 'room-full' } as ServerMessage);
    expect(refused).toBe(start);
  });

  it('join-denied is terminal with a per-reason message', () => {
    const start: SignalingState = BASE_STATE;
    const banned = applyPresenceUpdate(start, { type: 'join-denied', spaceId: 's', reason: 'banned' } as ServerMessage);
    expect(banned.status).toBe('kicked');
    expect(banned.error).toContain('banned');

    expect(applyPresenceUpdate(start, { type: 'join-denied', spaceId: 's', reason: 'space-locked' } as ServerMessage).error).toContain('Space is locked');
    expect(applyPresenceUpdate(start, { type: 'join-denied', spaceId: 's', reason: 'space-full' } as ServerMessage).error).toContain('Space is full');
  });
});

/**
 * The space-wide presence entries, which nothing covered before. Two mirrors fan
 * out as deltas rather than as a whole SpacePresence: a status flip runs off an
 * idle timer and a manifest changes on every library edit, so shipping the full
 * Peer would re-send that member's avatar across the Space for either.
 */
describe('applyPresenceUpdate: space presence deltas', () => {
  const presenceFor = (peer: SeenPeer) => ({ peer, roomId: null });
  const stateWith = (peer: SeenPeer): SignalingState => ({
    ...BASE_STATE,
    spacePresence: [presenceFor(peer)],
  });

  it('space-peer-update replaces the whole entry', () => {
    const start = stateWith(makePeer({ id: 'a', displayName: 'Old' }));
    const updated = makePeer({ id: 'a', displayName: 'New' });
    const next = applyPresenceUpdate(start, {
      type: 'space-peer-update',
      presence: { peer: updated, roomId: 'gaming' },
    } as ServerMessage);
    expect(next.spacePresence[0].peer.displayName).toBe('New');
    expect(next.spacePresence[0].roomId).toBe('gaming');
  });

  const SAMPLES: { [T in PeerMirrorType]?: Omit<Extract<ClientMessage, { type: T }>, 'type'> } = {
    'status-state': { box: BOX },
    'soundboard-manifest-state': { clips: [{ hash: 'a'.repeat(64), name: 'Ding', durationMs: 500, sizeBytes: 12_000, group: 'Party' }] },
    'shared-folder-state': { shared: true },
    'whisper-state': { off: true, key: `${'A'.repeat(43)}=.${'B'.repeat(43)}=` },
  };

  // A delta must never clobber what the full-update path just delivered: it patches the entry rather than replacing it.
  it.each((Object.keys(PEER_MIRRORS) as PeerMirrorType[]).filter((t) => PEER_MIRRORS[t].delta))(
    '%s: spaceDelta through parse and the reducer patches only its own fields',
    (row) => {
      const payload = SAMPLES[row] as Record<string, unknown> | undefined;
      expect(payload, `no sample for ${row}`).toBeDefined();
      const peer = makePeer({ id: 'a', avatarDataUrl: 'data:image/webp;base64,AAA' });
      const msg = spaceDelta({ type: row, ...payload } as Extract<ClientMessage, { type: PeerMirrorType }>, peer.userId);
      const parsed = parseServerMessage(JSON.stringify(msg));
      expect(parsed).not.toBeNull();
      const next = applyPresenceUpdate(stateWith(peer), parsed as ServerMessage);
      const patch = (PEER_MIRRORS[row].patch as (p: unknown) => Partial<Peer>)(payload);
      expect(next.spacePresence[0].peer).toEqual({ ...peer, ...patch });
      expect(next.spacePresence[0].peer.avatarDataUrl).toBe('data:image/webp;base64,AAA');
    },
  );

  it('a delta for an unknown user is a no-op, not an insert', () => {
    const start = stateWith(makePeer({ id: 'a' }));
    for (const msg of [
      { type: 'space-peer-status', userId: 'uid-ghost', box: BOX },
      { type: 'space-peer-soundboard', userId: 'uid-ghost', clips: [] },
      { type: 'space-peer-shared-folder', userId: 'uid-ghost', shared: true },
      { type: 'space-peer-whispers', userId: 'uid-ghost', off: true, key: '' },
    ]) {
      expect(applyPresenceUpdate(start, msg as ServerMessage)).toBe(start);
    }
  });
});

describe('closeRefusal', () => {
  it('reads only a close in the final range as a refusal', () => {
    for (const code of [1000, 1005, 1006, 1008, 1013, 3999, 5000]) expect(closeRefusal(code, 'server at capacity'), String(code)).toBeNull();
  });

  it('tells an outdated build it needs an update, in its own words', () => {
    expect(closeRefusal(4001, 'anything the server says')).toEqual({ error: 'This signaling server needs a newer version of Chickadee.', updateRequired: true });
  });

  it("shows any other final close in the server's words, labelled and clamped", () => {
    expect(closeRefusal(4002, 'Wrong or missing join secret.')).toEqual({ error: 'Signaling server: Wrong or missing join secret.', updateRequired: false });
    expect(closeRefusal(4999, '  ')).toEqual({ error: 'The signaling server refused the connection.', updateRequired: false });
    expect(closeRefusal(4100, 'x'.repeat(500))?.error).toBe(`Signaling server: ${'x'.repeat(123)}`);
  });
});
