import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_CHAT_ID_LEN,
  MAX_CHAT_IMAGE_FETCH_HASHES,
  SEALED_TEXT_MAX_LEN,
  wireCap,
  MAX_FILE_REASON_LEN,
  ledgerStatement,
  type ServerMessage,
} from '@chickadee/shared';
import {
  resetState,
  roomChat,
  roomLocks,
  soundboardMutes,
  spaceBans,
  spaceChat,
  spaceFallbacks,
  spaceNames,
  spaceNotes,
  spaceOwners,
  spaceSwitches,
  spaces,
  spotlights,
} from '../state';
import { ROOM_SWITCH_RATE_LIMIT, ROOM_SWITCH_RATE_WINDOW_MS, SPACE_MIRROR_RATE_LIMIT, SPACE_MIRROR_RATE_WINDOW_MS } from '../config';
import { handleDisconnect } from './room';
import { TEST_BOX as BOX, deliver, member, nameBoxOf, testIdentity, type Member } from './sessionFakes';

const SPACE = 'space-1';
const SDP = { type: 'offer', sdp: 'v=0\r\ns=-\r\n' };
const CANDIDATE = { candidate: 'candidate:1 1 udp 1 203.0.113.7 54321 typ srflx', sdpMid: '0', sdpMLineIndex: 0, usernameFragment: 'Wk2x' };
const IMAGE = { hash: 'e'.repeat(64), mime: 'image/webp', width: 800, height: 600, sizeBytes: 40000 };

function owner(): Member {
  spaceOwners.set(SPACE, 'user-ada');
  return member('ada');
}

/** Space chat off in a ledger `by` signed for the Space, carried by `conn`; the server takes it only once `by` is its owner. */
function chatOffLedger(conn: Member, by = testIdentity()): void {
  const body = { gen: 0, rev: 1, hosts: [], bans: [], switches: { spaceChatOff: true } };
  deliver(conn, { type: 'seed-ledger', ledger: { ...body, sig: by.sign(ledgerStatement(SPACE, body)) } });
}

/** The owner's own Space chat off: the Space's owner becomes an identity that signs it, and `conn` carries it. */
function ownerChatOff(conn: Member): void {
  const boss = testIdentity();
  spaceOwners.set(SPACE, boss.userId);
  chatOffLedger(conn, boss);
}

afterEach(() => resetState());

describe('WebRTC relays', () => {
  it('relays a sealed handshake and a relink as sent, stamped with the sender', () => {
    const ada = member('ada');
    const bob = member('bob');
    const to = bob.peer.id;
    deliver(ada, { type: 'offer', to, box: BOX });
    deliver(ada, { type: 'answer', to, box: BOX });
    deliver(ada, { type: 'ice-candidate', to, box: BOX });
    deliver(ada, { type: 'file-fetch-signal', to, requestId: 'req-1', box: BOX });
    deliver(ada, { type: 'relink', to });
    const from = ada.peer.id;
    expect(bob.fake.sent).toEqual([
      { type: 'offer', from, box: BOX },
      { type: 'answer', from, box: BOX },
      { type: 'ice-candidate', from, box: BOX },
      { type: 'file-fetch-signal', from, requestId: 'req-1', box: BOX },
      { type: 'relink', from },
    ]);
  });

  it('relays no plain handshake, and builds nothing beside a box', () => {
    const ada = member('ada');
    const bob = member('bob');
    const to = bob.peer.id;
    deliver(ada, { type: 'offer', to, sdp: SDP });
    deliver(ada, { type: 'answer', to, sdp: { ...SDP, type: 'answer' } });
    deliver(ada, { type: 'ice-candidate', to, candidate: CANDIDATE });
    deliver(ada, { type: 'chat-image-fetch-signal', to, requestId: 'req-1', sdp: SDP, candidate: CANDIDATE });
    deliver(ada, { type: 'ice-candidate', to, box: BOX, candidate: CANDIDATE });
    expect(bob.fake.sent).toEqual([{ type: 'ice-candidate', from: ada.peer.id, box: BOX }]);
  });
});

describe('the push and the pulls', () => {
  it('relays an offer only as a box, and drops one with a plain name or no transfer id', () => {
    const ada = member('ada');
    const bob = member('bob', 'lounge');
    const to = bob.peer.id;
    deliver(ada, { type: 'file-offer', to, transferId: 'tr-1', box: BOX });
    deliver(ada, { type: 'file-offer', to, transferId: 'tr-2', name: 'a.mp4', size: 1 });
    deliver(ada, { type: 'file-offer', to, box: BOX });
    expect(bob.fake.of('file-offer')).toEqual([{ type: 'file-offer', from: ada.peer.id, transferId: 'tr-1', box: BOX }]);
  });

  it('clamps a cancel reason and leaves a blank one off', () => {
    const ada = member('ada');
    const bob = member('bob');
    const to = bob.peer.id;
    deliver(ada, { type: 'file-cancel', to, transferId: 'tr-1', reason: 'x'.repeat(500) });
    deliver(ada, { type: 'file-fetch-cancel', to, requestId: 'req-1', reason: '   ' });
    deliver(ada, { type: 'chat-image-fetch-cancel', to, requestId: 'req-2', reason: 42 });
    expect(bob.fake.of('file-cancel')[0].reason).toHaveLength(MAX_FILE_REASON_LEN);
    expect(bob.fake.of('file-fetch-cancel')).toEqual([{ type: 'file-fetch-cancel', from: ada.peer.id, requestId: 'req-1' }]);
    expect(bob.fake.of('chat-image-fetch-cancel')).toEqual([{ type: 'chat-image-fetch-cancel', from: ada.peer.id, requestId: 'req-2' }]);
  });

  it('drops a request with no usable hash, offer or request id, and keeps the good hashes of the rest', () => {
    const ada = member('ada');
    const bob = member('bob');
    const to = bob.peer.id;
    deliver(ada, { type: 'soundboard-fetch-request', to, requestId: 'req-1', hashes: ['nope'] });
    deliver(ada, { type: 'soundboard-fetch-request', to, hashes: ['a'.repeat(64)] });
    deliver(ada, { type: 'file-fetch-request', to, requestId: 'req-2' });
    const hashes = Array.from({ length: 12 }, (_, i) => String(i).padStart(64, '0'));
    deliver(ada, { type: 'chat-image-fetch-request', to, requestId: 'req-3', hashes: ['nope', ...hashes] });
    expect(bob.fake.of('soundboard-fetch-request')).toEqual([]);
    expect(bob.fake.of('file-fetch-request')).toEqual([]);
    expect(bob.fake.of('chat-image-fetch-request')[0].hashes).toEqual(hashes.slice(0, MAX_CHAT_IMAGE_FETCH_HASHES));
  });

  it("relays a pull's signal as sent, and not a plain one", () => {
    const ada = member('ada');
    const bob = member('bob');
    deliver(ada, { type: 'soundboard-fetch-signal', to: bob.peer.id, requestId: 'req-1', box: BOX });
    deliver(ada, { type: 'soundboard-fetch-signal', to: bob.peer.id, requestId: 'req-2', sdp: SDP, candidate: CANDIDATE });
    expect(bob.fake.sent).toEqual([{ type: 'soundboard-fetch-signal', from: ada.peer.id, requestId: 'req-1', box: BOX }]);
  });
});

describe('mirrors', () => {
  it('records and relays a mirror by its PEER_MIRRORS rule, and nothing else it carried', () => {
    const ada = member('ada');
    const bob = member('bob');
    const lobby = member('cy', null);
    deliver(ada, { type: 'mic-state', muted: 'yes', evil: 'x' });
    deliver(ada, { type: 'accent-state', box: BOX, accentColor: 'red' });
    expect(ada.peer.muted).toBe(true);
    expect(bob.fake.of('mic-state')).toEqual([{ type: 'mic-state', muted: true, from: ada.peer.id }]);
    expect(bob.fake.of('accent-state')).toEqual([{ type: 'accent-state', box: BOX, from: ada.peer.id }]);
    expect(lobby.fake.of('space-peer-update').at(-1)?.presence.peer.accentBox).toBe(BOX);
  });
});

describe('a connection past its Space-wide mirror and room-switch windows', () => {
  afterEach(() => vi.useRealTimers());

  const rename = (conn: Member, name: string): void => deliver(conn, { type: 'name-state', box: nameBoxOf(name) });

  it('sends the LIMIT Space-wide updates at once, then one catch-up of the latest, while the room still gets every relay', () => {
    vi.useFakeTimers();
    const ada = member('ada');
    const bob = member('bob');
    const cy = member('cy', 'lounge');
    for (let i = 0; i < SPACE_MIRROR_RATE_LIMIT + 5; i++) rename(ada, `n${i}`);
    expect(cy.fake.of('space-peer-update')).toHaveLength(SPACE_MIRROR_RATE_LIMIT);
    expect(bob.fake.of('name-state')).toHaveLength(SPACE_MIRROR_RATE_LIMIT + 5);
    vi.advanceTimersByTime(SPACE_MIRROR_RATE_WINDOW_MS + 2);
    const updates = cy.fake.of('space-peer-update');
    expect(updates).toHaveLength(SPACE_MIRROR_RATE_LIMIT + 1);
    expect(updates.at(-1)?.presence.peer.nameBox).toBe(nameBoxOf(`n${SPACE_MIRROR_RATE_LIMIT + 4}`));
  });

  it('moves a connection to the LAST requested room after the window, entering none between', () => {
    vi.useFakeTimers();
    const ada = member('ada');
    const bob = member('bob', 'lounge');
    for (let i = 0; i < ROOM_SWITCH_RATE_LIMIT; i++) deliver(ada, { type: 'join-room', room: i % 2 === 0 ? 'lounge' : 'general' });
    expect(ada.room).toBe('space-1:general');
    bob.fake.sent.length = 0;
    deliver(ada, { type: 'join-room', room: 'lounge' });
    deliver(ada, { type: 'join-room', room: null });
    expect(ada.room).toBe('space-1:general');
    vi.advanceTimersByTime(ROOM_SWITCH_RATE_WINDOW_MS + 2);
    expect(ada.room).toBeNull();
    expect(bob.fake.has('peer-joined')).toBe(false);
  });

  it('sends no catch-up for a connection that disconnected before the window lapsed', () => {
    vi.useFakeTimers();
    const ada = member('ada');
    const cy = member('cy', 'lounge');
    for (let i = 0; i < SPACE_MIRROR_RATE_LIMIT + 1; i++) rename(ada, `n${i}`);
    handleDisconnect(ada);
    cy.fake.sent.length = 0;
    vi.advanceTimersByTime(SPACE_MIRROR_RATE_WINDOW_MS + 2);
    expect(cy.fake.has('space-peer-update')).toBe(false);
  });

  it('answers the first call after the window with the whole presence, and the timer sends nothing more', () => {
    vi.useFakeTimers();
    const ada = member('ada');
    const cy = member('cy', 'lounge');
    for (let i = 0; i < SPACE_MIRROR_RATE_LIMIT + 1; i++) rename(ada, `n${i}`);
    vi.setSystemTime(Date.now() + SPACE_MIRROR_RATE_WINDOW_MS + 1);
    cy.fake.sent.length = 0;
    deliver(ada, { type: 'status-state', box: BOX });
    expect(cy.fake.of('space-peer-update')).toHaveLength(1);
    expect(cy.fake.of('space-peer-update')[0]!.presence.peer.nameBox).toBe(nameBoxOf(`n${SPACE_MIRROR_RATE_LIMIT}`));
    expect(cy.fake.has('space-peer-status')).toBe(false);
    vi.advanceTimersByTime(SPACE_MIRROR_RATE_WINDOW_MS + 2);
    expect(cy.fake.of('space-peer-update')).toHaveLength(1);
  });
});

describe('the stage', () => {
  it('takes any kind but camera as a screen, and any truthy force as a take-over', () => {
    const ada = member('ada');
    const bob = member('bob');
    deliver(ada, { type: 'claim-spotlight', kind: 'hologram' });
    expect(spotlights.get(`${SPACE}:general`)).toEqual({ holderId: ada.peer.id, kind: 'screen' });
    deliver(bob, { type: 'claim-spotlight', kind: 'camera', force: 'yes' });
    expect(spotlights.get(`${SPACE}:general`)).toEqual({ holderId: bob.peer.id, kind: 'camera' });
  });
});

describe('the soundboard trigger', () => {
  it('drops a trigger with an unknown source or no clip id', () => {
    const ada = member('ada');
    const bob = member('bob');
    deliver(ada, { type: 'soundboard-trigger', source: 'remote', clipId: 'air-horn' });
    deliver(ada, { type: 'soundboard-trigger', source: 'preset', clipId: 42 });
    deliver(ada, { type: 'soundboard-trigger', source: 'preset', clipId: 'air-horn' });
    expect(bob.fake.sent).toEqual([{ type: 'soundboard-trigger', from: ada.peer.id, source: 'preset', clipId: 'air-horn' }]);
  });
});

describe('chat', () => {
  it('relays a line as the opaque box it was sent, stamped with the sender', () => {
    const ada = member('ada');
    const bob = member('bob');
    deliver(ada, { type: 'chat', mid: 'ua:2', box: BOX, text: 'leaked', replyTo: 'ub:7', image: IMAGE });
    expect(bob.fake.sent).toEqual([{ type: 'chat', from: ada.peer.id, userId: 'user-ada', mid: 'ua:2', box: BOX, room: 'general' }]);
  });

  it('drops a line without a usable mid or box, and never mints a mid for one', () => {
    const ada = member('ada');
    const bob = member('bob');
    deliver(ada, { type: 'chat', box: BOX });
    deliver(ada, { type: 'chat', box: BOX, mid: 42 });
    deliver(ada, { type: 'chat', mid: 'm1', box: 42 });
    deliver(ada, { type: 'chat', mid: 'm2', box: 'not base64!' });
    deliver(ada, { type: 'chat', mid: 'm3', text: 'plain' });
    expect(bob.fake.of('chat')).toEqual([]);
  });

  it('clamps an over-long mid', () => {
    const ada = member('ada');
    const bob = member('bob');
    deliver(ada, { type: 'chat', mid: 'm'.repeat(100), box: BOX });
    expect(bob.fake.of('chat')[0].mid).toBe('m'.repeat(MAX_CHAT_ID_LEN));
  });

  it("relays a reaction's box under its sender's mid, room-only and without text, reply or image", () => {
    const ada = member('ada');
    const bob = member('bob');
    deliver(ada, { type: 'chat', text: '🔥', reaction: true, mid: 'm1', replyTo: 'm0', image: IMAGE, box: BOX, scope: 'space' });
    const [reaction] = bob.fake.of('chat');
    expect(reaction).toEqual({ type: 'chat', from: ada.peer.id, userId: 'user-ada', reaction: true, mid: 'm1', box: BOX });
  });

  it('fans a Space line out to every room and the lobby, and a room line only to its room', () => {
    const ada = member('ada');
    const bob = member('bob', 'lounge');
    const cy = member('cy', null);
    deliver(cy, { type: 'chat', box: BOX, mid: 'uc:1', scope: 'space' });
    deliver(ada, { type: 'chat', box: BOX, mid: 'ua:1' });
    const spaceLine = { type: 'chat', from: cy.peer.id, userId: 'user-cy', box: BOX, mid: 'uc:1', scope: 'space' };
    expect(ada.fake.of('chat')).toEqual([spaceLine]);
    expect(bob.fake.of('chat')).toEqual([spaceLine]);
    expect(cy.fake.of('chat')).toEqual([]);
    expect(spaceChat.get(SPACE)?.map((l) => l.mid)).toEqual(['uc:1']);
    expect(roomChat.get(`${SPACE}:general`)?.map((l) => l.mid)).toEqual(['ua:1']);
  });

  it('buffers lines, never reactions, under the name the server knew', () => {
    const ada = member('ada');
    member('bob');
    deliver(ada, { type: 'chat', reaction: true, mid: 'ua:1', box: BOX });
    deliver(ada, { type: 'chat', box: BOX, mid: 'ua:2' });
    expect(roomChat.get(`${SPACE}:general`)).toEqual([{ userId: 'user-ada', mid: 'ua:2', room: 'general', nameBox: nameBoxOf('ada'), box: BOX, at: expect.any(Number) }]);
  });

  it("swaps an edit into its buffered line in place, and relays one naming another user's line or an aged-out one unbuffered", () => {
    const ada = member('ada');
    const bob = member('bob');
    const edited = 'E'.repeat(BOX.length);
    deliver(ada, { type: 'chat', box: BOX, mid: 'ua:1' });
    deliver(ada, { type: 'chat', box: BOX, mid: 'ua:2', scope: 'space' });
    deliver(ada, { type: 'chat', box: edited, mid: 'ua:1', edit: true });
    deliver(ada, { type: 'chat', box: edited, mid: 'ua:2', scope: 'space', edit: true });
    deliver(bob, { type: 'chat', box: edited, mid: 'ua:1', edit: true });
    deliver(ada, { type: 'chat', box: edited, mid: 'ua:9', edit: true });
    expect(roomChat.get(`${SPACE}:general`)?.map((l) => [l.mid, l.box])).toEqual([['ua:1', edited]]);
    expect(spaceChat.get(SPACE)?.map((l) => [l.mid, l.box])).toEqual([['ua:2', edited]]);
    expect(bob.fake.of('chat').filter((m) => 'edit' in m).map((m) => m.mid)).toEqual(['ua:1', 'ua:2', 'ua:9']);
    expect(ada.fake.of('chat').map((m) => [m.mid, m.userId])).toEqual([['ua:1', 'user-bob']]);
  });

  it("relays an author's edit past another user's buffered line reusing its mid, leaving that line alone", () => {
    const ada = member('ada');
    const bob = member('bob');
    // Ada's own ua:1 has aged out of the buffer; Bob reuses its mid.
    deliver(bob, { type: 'chat', box: BOX, mid: 'ua:1' });
    const gone = 'D'.repeat(BOX.length);
    deliver(ada, { type: 'chat', box: gone, mid: 'ua:1', edit: true });
    expect(bob.fake.of('chat').filter((m) => 'edit' in m).map((m) => [m.mid, m.userId])).toEqual([['ua:1', 'user-ada']]);
    expect(roomChat.get(`${SPACE}:general`)?.map((l) => [l.userId, l.mid, 'box' in l && l.box])).toEqual([['user-bob', 'ua:1', BOX]]);
  });

  it("drops Space chat while the owner's switch is off, and switching it off drops the catch-up", () => {
    const ada = owner();
    const bob = member('bob');
    deliver(bob, { type: 'chat', box: BOX, mid: 'ub:1', scope: 'space' });
    chatOffLedger(bob);
    expect(spaceSwitches.has(SPACE)).toBe(false);
    ownerChatOff(ada);
    expect(spaceChat.has(SPACE)).toBe(false);
    expect(bob.fake.of('space-switch-state')).toEqual([{ type: 'space-switch-state', spaceId: SPACE, name: 'spaceChatOff', on: true }]);
    deliver(bob, { type: 'chat', box: BOX, mid: 'ub:2', scope: 'space' });
    deliver(bob, { type: 'chat', box: BOX, mid: 'ub:3' });
    expect(ada.fake.of('chat').map((m) => m.mid)).toEqual(['ub:1', 'ub:3']);
    expect(spaceChat.has(SPACE)).toBe(false);
  });

  it("drops the catch-up when a re-seeded ledger restores Space chat off", () => {
    const ada = owner();
    deliver(ada, { type: 'chat', box: BOX, mid: 'ua:1', scope: 'space' });
    expect(spaceChat.has(SPACE)).toBe(true);
    ownerChatOff(ada);
    expect(spaceChat.has(SPACE)).toBe(false);
  });
});

describe('whisper', () => {
  const WRAP = 'C'.repeat(80);

  it('relays the box and its own wrapped key to each named member, stamped, and never to the sender', () => {
    const ada = member('ada');
    const bob = member('bob', 'lounge');
    const cy = member('cy', null);
    const keys = { [bob.peer.id]: WRAP, [cy.peer.id]: 'D'.repeat(80) };
    deliver(ada, { type: 'whisper', to: ['user-bob', 'user-cy'], mid: 'w1', box: BOX, keys, text: 'leaked' });
    const out = { type: 'whisper', from: ada.peer.id, userId: 'user-ada', to: ['user-bob', 'user-cy'], mid: 'w1', box: BOX };
    expect(bob.fake.of('whisper')).toEqual([{ ...out, keys: { [bob.peer.id]: WRAP } }]);
    expect(cy.fake.of('whisper')).toEqual([{ ...out, keys: { [cy.peer.id]: 'D'.repeat(80) } }]);
    expect(ada.fake.of('whisper')).toEqual([]);
    deliver(ada, { type: 'whisper', to: ['user-bob'], mid: 'w1', box: BOX, keys, edit: true });
    expect(bob.fake.of('whisper').at(-1)).toEqual({ ...out, to: ['user-bob'], keys: { [bob.peer.id]: WRAP }, edit: true });
  });

  it('sends nothing to a named connection no key was wrapped for', () => {
    const ada = member('ada');
    const bob = member('bob');
    const cy = member('cy');
    deliver(ada, { type: 'whisper', to: ['user-bob', 'user-cy'], mid: 'w1', box: BOX, keys: { [bob.peer.id]: WRAP } });
    expect(bob.fake.of('whisper')).toHaveLength(1);
    expect(cy.fake.of('whisper')).toEqual([]);
  });

  it('drops a whisper without a mid, a box or a usable key, and mints no mid', () => {
    const ada = member('ada');
    const bob = member('bob');
    const keys = { [bob.peer.id]: WRAP };
    deliver(ada, { type: 'whisper', to: ['user-bob'], box: BOX, keys });
    deliver(ada, { type: 'whisper', to: ['user-bob'], mid: 'w2', keys });
    deliver(ada, { type: 'whisper', to: ['user-bob'], mid: 'w3', box: BOX, keys: {} });
    deliver(ada, { type: 'whisper', to: ['user-bob'], mid: 'w4', text: 'plain' });
    expect(bob.fake.of('whisper')).toEqual([]);
  });
});

describe('roll', () => {
  const NONCE = /^[A-Za-z0-9+/]{22}==$/;
  const WRAP = 'C'.repeat(80);
  const roll = { type: 'roll', mid: 'r1', box: BOX };

  afterEach(() => vi.useRealTimers());

  it('adds a nonce to the sealed roll, relays it to the whole room sender included, and buffers it unread', () => {
    const ada = member('ada');
    const bob = member('bob');
    const cy = member('cy', 'lounge');
    deliver(ada, { ...roll, spec: { count: 2, sides: 6, modifier: 0 }, values: [6, 6], replyTo: 'ub:1' });
    const [rolled] = ada.fake.of('roll');
    expect(rolled).toEqual({ type: 'roll', from: ada.peer.id, userId: 'user-ada', mid: 'r1', box: BOX, nonce: expect.stringMatching(NONCE), room: 'general' });
    expect(bob.fake.of('roll')).toEqual([rolled]);
    expect(cy.fake.of('roll')).toEqual([]);
    expect(roomChat.get(`${SPACE}:general`)).toEqual([{ userId: 'user-ada', mid: 'r1', nameBox: nameBoxOf('ada'), box: BOX, nonce: rolled!.nonce, room: 'general', at: expect.any(Number) }]);
  });

  it('mints a fresh nonce for every roll, even of the same box', () => {
    const ada = member('ada');
    deliver(ada, roll);
    deliver(ada, roll);
    const [a, b] = ada.fake.of('roll');
    expect(a!.nonce).not.toBe(b!.nonce);
  });

  it('fans a Space roll to every room and the lobby, sender included, into the Space buffer', () => {
    const ada = member('ada');
    const bob = member('bob', 'lounge');
    const cy = member('cy', null);
    deliver(cy, { ...roll, scope: 'space' });
    const [rolled] = cy.fake.of('roll');
    expect(rolled).toMatchObject({ userId: 'user-cy', scope: 'space' });
    expect(rolled).not.toHaveProperty('room');
    expect(ada.fake.of('roll')).toEqual([rolled]);
    expect(bob.fake.of('roll')).toEqual([rolled]);
    expect(spaceChat.get(SPACE)?.map((l) => l.mid)).toEqual(['r1']);
  });

  it('delivers a whisper roll to the named sessions with their own key alone, the asking connection none, and buffers it nowhere', () => {
    const ada = member('ada');
    const bob = member('bob', 'lounge');
    const cy = member('cy', null);
    const dee = member('dee');
    const keys = { [bob.peer.id]: WRAP, [cy.peer.id]: 'D'.repeat(80), [dee.peer.id]: WRAP };
    deliver(ada, { ...roll, to: ['user-bob', 'user-cy', 'user-ada'], keys, scope: 'space' });
    const [rolled] = ada.fake.of('roll');
    expect(rolled).toMatchObject({ userId: 'user-ada', to: ['user-bob', 'user-cy'], keys: {} });
    expect(rolled).not.toHaveProperty('scope');
    expect(bob.fake.of('roll')).toEqual([{ ...rolled, keys: { [bob.peer.id]: WRAP } }]);
    expect(cy.fake.of('roll')).toEqual([{ ...rolled, keys: { [cy.peer.id]: 'D'.repeat(80) } }]);
    expect(dee.fake.of('roll')).toEqual([]);
    deliver(ada, { ...roll, to: ['user-bob'], keys: { [cy.peer.id]: WRAP } });
    expect(bob.fake.of('roll')).toHaveLength(1);
    deliver(ada, { ...roll, to: ['user-ada'], keys });
    expect(ada.fake.of('roll')).toHaveLength(2);
    expect(roomChat.size + spaceChat.size).toBe(0);
  });

  it('stops where a line stops: the room chat feature, the owner Space switch, and a room roll from the lobby', () => {
    const ada = owner();
    const bob = member('bob');
    const lobby = member('cy', null);
    spaces.set(SPACE, [{ id: 'general', box: BOX, featuresOff: ['chat'] }]);
    deliver(bob, roll);
    ownerChatOff(ada);
    deliver(bob, { ...roll, scope: 'space' });
    deliver(lobby, roll);
    expect([ada, bob, lobby].flatMap((m) => m.fake.of('roll'))).toEqual([]);
    deliver(bob, { ...roll, to: ['user-ada'], keys: { [ada.peer.id]: WRAP } });
    expect(ada.fake.of('roll')).toHaveLength(1);
  });

  it('drops the old plaintext spec shape', () => {
    const ada = member('ada');
    deliver(ada, { type: 'roll', spec: { count: 1, sides: 20, modifier: 0 } });
    expect(ada.fake.of('roll')).toEqual([]);
    expect(roomChat.size).toBe(0);
  });

  it('drops a roll past the burst until a token refills, keyed on the user so a reconnect refills nothing', () => {
    vi.useFakeTimers({ now: 1_000_000 });
    const ada = member('ada');
    const bob = member('bob');
    for (let i = 0; i < 4; i++) deliver(ada, roll);
    expect(bob.fake.of('roll')).toHaveLength(3);
    // member() clears every socket's log once it has joined.
    const again = member('ada');
    deliver(again, roll);
    expect(bob.fake.of('roll')).toEqual([]);
    deliver(bob, roll);
    expect(bob.fake.of('roll').map((m) => m.userId)).toEqual(['user-bob']);
    vi.advanceTimersByTime(2_000);
    deliver(again, roll);
    expect(bob.fake.of('roll').map((m) => m.userId)).toEqual(['user-bob', 'user-ada']);
  });

  it('refuses an edit naming a roll, which is final', () => {
    const ada = member('ada');
    const bob = member('bob');
    deliver(ada, roll);
    deliver(ada, { type: 'chat', mid: 'r1', box: 'Z'.repeat(40), edit: true });
    expect(bob.fake.of('chat')).toEqual([]);
    expect(roomChat.get(`${SPACE}:general`)?.[0]).toMatchObject({ box: BOX, nonce: expect.any(String) });
  });
});

describe('Space commands', () => {
  it('takes an update-rooms list through sanitizeRoomList', () => {
    const ada = owner();
    deliver(ada, { type: 'update-rooms', spaceId: 'elsewhere', rooms: [{ id: 'general', box: BOX, label: 'plain' }, { id: 'nobox' }, 'junk'] });
    expect(spaces.get(SPACE)).toEqual([{ id: 'general', box: BOX }]);
  });

  it('clamps a rename and drops a blank one', () => {
    const ada = owner();
    const bob = member('bob');
    deliver(ada, { type: 'rename-space', spaceId: SPACE, newSpaceName: 'Plain' });
    deliver(ada, { type: 'rename-space', spaceId: SPACE, box: 'A'.repeat(wireCap(SEALED_TEXT_MAX_LEN) + 4) });
    expect(spaceNames.has(SPACE)).toBe(false);
    deliver(ada, { type: 'rename-space', spaceId: SPACE, box: BOX });
    expect(bob.fake.of('space-renamed')).toEqual([{ type: 'space-renamed', spaceId: SPACE, box: BOX }]);
  });

  it('broadcasts a junk banner or UI accent as none', () => {
    const ada = owner();
    deliver(ada, { type: 'set-banner', box: 'https://tracker.example/b.png' });
    deliver(ada, { type: 'set-space-ui-accent', box: 'red' });
    expect(ada.fake.of('banner-state')[0].box).toBeNull();
    expect(ada.fake.of('space-ui-accent-state')[0].box).toBeNull();
  });

  it("keeps the owner's note and tells the Space, and ignores anyone else's", () => {
    const ada = owner();
    const bob = member('bob');
    deliver(bob, { type: 'set-space-note', box: BOX });
    expect(spaceNotes.has(SPACE)).toBe(false);
    deliver(ada, { type: 'set-space-note', box: BOX });
    expect(bob.fake.of('space-note-state')).toEqual([{ type: 'space-note-state', spaceId: SPACE, box: BOX, updatedBy: 'user-ada' }]);
    deliver(ada, { type: 'set-space-note', box: null });
    expect(spaceNotes.get(SPACE)).toBeNull();
  });

  it("restores the note from the owner's seed alone, and only where the server holds none", () => {
    const ada = owner();
    const bob = member('bob');
    deliver(bob, { type: 'seed-moderation', fallbackUrls: [], noteBox: BOX });
    expect(spaceNotes.has(SPACE)).toBe(false);
    deliver(ada, { type: 'seed-moderation', fallbackUrls: [], noteBox: BOX });
    expect(bob.fake.of('space-note-state')).toEqual([{ type: 'space-note-state', spaceId: SPACE, box: BOX, updatedBy: 'user-ada' }]);
    spaceNotes.set(SPACE, null);
    deliver(ada, { type: 'seed-moderation', fallbackUrls: [], noteBox: BOX });
    expect(spaceNotes.get(SPACE)).toBeNull();
  });
});

describe('moderation commands', () => {
  it('takes a kick of any scope but space as a room kick', () => {
    const ada = owner();
    const bob = member('bob');
    deliver(ada, { type: 'kick-user', userId: 'user-bob', scope: 'galaxy' });
    expect(bob.fake.of('kicked')[0]).toMatchObject({ scope: 'room', reason: 'kicked' });
    expect(bob.room).toBeNull();
    expect(bob.fake.readyState).toBe(1);
  });

  it('takes a lock or mute sent as anything but true as off', () => {
    const ada = owner();
    member('bob');
    deliver(ada, { type: 'set-room-lock', room: 'general', locked: true });
    deliver(ada, { type: 'set-room-lock', room: 'general', locked: 'yes' });
    expect(roomLocks.has(`${SPACE}:general`)).toBe(false);

    deliver(ada, { type: 'set-soundboard-mute', userId: 'user-bob', muted: true });
    deliver(ada, { type: 'set-soundboard-mute', userId: 'user-bob', muted: 1 });
    expect(soundboardMutes.size).toBe(0);
  });

  it('ignores a lock or transfer naming no usable id', () => {
    const ada = owner();
    member('bob');
    deliver(ada, { type: 'set-room-lock', room: ['general'], locked: true });
    deliver(ada, { type: 'transfer-ownership', toUserId: 42 });
    expect(roomLocks.size).toBe(0);
    expect(spaceOwners.get(SPACE)).toBe('user-ada');
  });

  it("clamps the owner's seed part by part, and takes no bans or switches from it", () => {
    const ada = owner();
    deliver(ada, {
      type: 'seed-moderation',
      bannedUsers: [{ userId: 'user-eve', nameBox: BOX }, { userId: 7 }],
      switches: { locked: 'yes', sharedFoldersOff: 1, spaceChatOff: true },
      fallbackUrls: ['wss://ok.example', 'javascript:alert(1)'],
      spaceNameBox: '   ',
      spaceName: 'Plain',
    });
    expect(spaceBans.has(SPACE)).toBe(false);
    expect(spaceSwitches.has(SPACE)).toBe(false);
    expect(spaceFallbacks.get(SPACE)).toEqual(['wss://ok.example']);
    expect(spaceNames.has(SPACE)).toBe(false);
  });

  it("fills a held empty backup list from the owner's seed, and leaves a held list alone", () => {
    const ada = owner();
    const bob = member('bob');
    const seed = { type: 'seed-moderation', bannedUsers: [], switches: {}, fallbackUrls: ['wss://b.example'] };
    spaceFallbacks.set(SPACE, []);
    deliver(ada, seed);
    expect(spaceFallbacks.get(SPACE)).toEqual(['wss://b.example']);
    expect(bob.fake.of('space-fallbacks-state').at(-1)?.urls).toEqual(['wss://b.example']);
    deliver(ada, { ...seed, fallbackUrls: ['wss://c.example'] });
    expect(spaceFallbacks.get(SPACE)).toEqual(['wss://b.example']);
  });
});
