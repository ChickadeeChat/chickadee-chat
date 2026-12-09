// Signaling smoke test: verifies presence (welcome/peer-joined/peer-left, with each peer's capabilities), the
// unified hybrid room cap (8), the stage spotlight (claim/busy/take-over/release/
// leave-frees), the per-peer state broadcasts, the moderation layer (room
// moderator derivation, kick/ban, room/space locks, ownership transfer, seed, Space move),
// the identity proof (a join signs its socket's challenge and the host it dialed), the
// sticky Space name (a rename reaches members who were offline for it), and the
// shared-folder relay and switch, against a running signaling server on
// ws://localhost:8080.
//
// The moderation, governance and space-name phases exercise STICKY server maps that are
// never cleared short of a process restart, so run this against a freshly-started
// server: re-running it against an already-exercised one produces unrelated false failures.
import { generateKeyPairSync, sign } from 'node:crypto';
import { WebSocket } from 'ws';

const URL = 'ws://localhost:8080';
const ROOM = 'smoke';
const SPACE = 'smoke-space';
/** A sealed room, Space name, banner or accent in shape alone: the server stores and relays it, never reads it. */
const boxOf = (text) => Buffer.from(`box:${text}`.padEnd(30, '.').slice(0, 30)).toString('base64');
// A Space admits only rooms its list holds, seeded by its first join: every room a
// phase enters is on the list a client sends unless it names its own.
const SMOKE_ROOMS = [
  ROOM, 'room-1', 'some-room', 'fb', 'cap-room', 'relink-room', 'chat-a', 'chat-b', 'folder-a', 'folder-b',
  'ft-room-a', 'ft-room-b', 'ft-room-x', 'r-a', 'w-a', 'w-b', 'mod-room', 'lock-room', 'identity-room',
  'fallback-room', 'general',
].map((id) => ({ id, box: boxOf(id) }));

// Every join proves its userId as the app's does, by signing its socket's challenge and the host it dialed.
// One key pair per label, so a user's rejoins prove the same userId.
const HOST = URL.replace(/^wss?:\/\//, '').split('/')[0].toLowerCase();
const userIds = new Map();
const privateKeys = new Map();
function uid(label) {
  if (!userIds.has(label)) {
    const { privateKey } = generateKeyPairSync('ed25519');
    const userId = privateKey.export({ format: 'jwk' }).x;
    userIds.set(label, userId);
    privateKeys.set(userId, privateKey);
  }
  return userIds.get(label);
}
const signAs = (userId, statement) => sign(null, Buffer.from(JSON.stringify(statement)), privateKeys.get(userId)).toString('base64url');
const proofOf = (userId, nonce, spaceId, host = HOST) => signAs(userId, ['chickadee/join/v1', nonce, host, spaceId]);
/** An owner's signed mark that `spaceId` moved away. */
const moveMark = (spaceId, ownerId) => ({ spaceId, ownerId, sig: signAs(ownerId, ['chickadee/space-moved/v1', spaceId]) });
/** The owner `byUserId`'s hand-over of `spaceId` to `toUserId` as generation `gen`. */
const handOver = (spaceId, gen, toUserId, byUserId) => signAs(byUserId, ['chickadee/space-owner/v1', spaceId, gen, toUserId]);
/** `byUserId`'s signed generation-0 ledger for `spaceId` at `rev`, holding no hosts; switches sign in the protocol's name order. */
const ledgerFor = (spaceId, byUserId, rev, { bans = [], switches = {} } = {}) => ({
  gen: 0, rev, hosts: [], bans, switches,
  sig: signAs(byUserId, ['chickadee/space-ledger/v1', spaceId, 0, rev, [], bans.map((b) => [b.userId, b.nameBox]),
    ['locked', 'sharedFoldersOff', 'spaceChatOff'].filter((name) => switches[name] !== undefined).map((name) => [name, switches[name]])]),
});
const setLedger = (c, ledger) => c.ws.send(JSON.stringify({ type: 'set-ledger', ledger }));

/** A sealed name in shape alone, one per member: the server relays and stamps it, never reads it. */
const nameBoxOf = (name) => Buffer.from(`name:${name}`.padEnd(30, '.').slice(0, 30)).toString('base64');

function client(displayName, { room = ROOM, userId = uid(displayName), spaceId = SPACE, rooms = SMOKE_ROOMS, bannerBox, uiAccentBox, soundboardBox, movedFrom, ownerId, ownerChain, caps, proof = (nonce) => proofOf(userId, nonce, spaceId) } = {}) {
  const events = [];
  const ws = new WebSocket(URL);
  const ready = new Promise((resolve) => {
    ws.on('message', (d) => {
      const msg = JSON.parse(d.toString());
      if (msg.type === 'challenge') {
        const join = { type: 'join', spaceId, room, nameBox: nameBoxOf(displayName), userId, proof: proof(msg.nonce), protocol: 4 };
        join.rooms = rooms;
        if (bannerBox !== undefined) join.bannerBox = bannerBox;
        if (uiAccentBox !== undefined) join.uiAccentBox = uiAccentBox;
        if (soundboardBox) join.soundboardBox = soundboardBox;
        if (movedFrom) join.movedFrom = movedFrom;
        if (ownerId) join.ownerId = ownerId;
        if (ownerChain) join.ownerChain = ownerChain;
        if (caps) join.caps = caps;
        ws.send(JSON.stringify(join));
        return;
      }
      events.push(msg);
      if (msg.type === 'welcome' || msg.type === 'join-denied') resolve(msg);
    });
  });
  return { ws, events, ready, displayName };
}

/** One-shot non-mutating existence probe over a throwaway socket. */
/** A granted host's own addresses, sent on a throwaway socket before any join, as the app sends them; resolves to the ack. */
function publishHost(spaceId, userId, fp, urls, seq = Date.now()) {
  return new Promise((resolve) => {
    const ws = new WebSocket(URL);
    const sig = signAs(userId, ['chickadee/host-addresses/v1', spaceId, fp, seq, urls]);
    ws.on('open', () => ws.send(JSON.stringify({ type: 'host-addresses', spaceId, userId, fp, seq, urls, sig })));
    ws.on('message', (d) => {
      const msg = JSON.parse(d.toString());
      if (msg.type === 'host-addresses-ack' && msg.spaceId === spaceId) {
        ws.close();
        resolve(msg);
      }
    });
  });
}

function checkSpace(spaceId) {
  return new Promise((resolve) => {
    const ws = new WebSocket(URL);
    ws.on('open', () => ws.send(JSON.stringify({ type: 'check-space', spaceId })));
    ws.on('message', (d) => {
      const msg = JSON.parse(d.toString());
      if (msg.type === 'space-status' && msg.spaceId === spaceId) {
        ws.close();
        resolve(msg);
      }
    });
  });
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (label, cond) => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}`);
  if (!cond) failures++;
};

// check-space: a space the server has never seen reports not-found.
const unknown = await checkSpace('no-such-space-xyz');
check('check-space on unknown space -> exists:false, reason not-found', unknown.exists === false && unknown.reason === 'not-found');

const a = client('Alpha');
const wa = await a.ready;
check('A joins empty room -> welcome with 0 peers', wa.type === 'welcome' && wa.peers.length === 0);

// check-space: with A connected, the space now reports existing.
check('check-space on live space -> exists:true', (await checkSpace(SPACE)).exists === true);

// check-space: a space whose last member left is still joinable by invite code.
const lone = client('Lone', { spaceId: 'smoke-emptied-space' });
await lone.ready;
lone.ws.close();
await wait(150);
check('check-space on emptied space -> exists:true', (await checkSpace('smoke-emptied-space')).exists === true);

// Phase 5: heartbeat ping -> pong.
a.ws.send(JSON.stringify({ type: 'ping' }));
await wait(100);
check('A ping -> pong', a.events.some((ev) => ev.type === 'pong'));

// A type named after an inherited Object key must never reach a handler.
for (const type of ['toString', 'constructor', '__proto__', 'hasOwnProperty', 'valueOf']) {
  a.ws.send(JSON.stringify({ type }));
}
a.ws.send(JSON.stringify({ type: 'ping' }));
await wait(100);
check('the server survives message types named after Object keys', a.events.filter((ev) => ev.type === 'pong').length === 2);

const b = client('Bravo', { caps: ['future-feature', 'Not A Cap'] });
const wb = await b.ready;
check('B joins -> welcome lists A', wb.type === 'welcome' && wb.peers.length === 1 && wb.peers[0].nameBox === nameBoxOf('Alpha'));
check('welcome carries muted=false for existing peers', wb.peers[0].muted === false);
check('welcome carries cameraOn=false for existing peers', wb.peers[0].cameraOn === false);
check('welcome carries screenStreamId=null for existing peers', wb.peers[0].screenStreamId === null);
check('welcome carries voiceBox="" for existing peers', wb.peers[0].voiceBox === '');
check('welcome carries accentBox="" for existing peers', wb.peers[0].accentBox === '');
check('welcome carries wantsVideo=true for existing peers', wb.peers[0].wantsVideo === true);
check(
  'welcome carries empty videoSubscriptions for existing peers',
  Array.isArray(wb.peers[0].videoSubscriptions) && wb.peers[0].videoSubscriptions.length === 0,
);
check('welcome carries userId for existing peers', wb.peers[0].userId === uid('Alpha'));
check('welcome carries caps=[] for a peer whose join named none', JSON.stringify(wb.peers[0].caps) === '[]');

await wait(150);
check('A is notified B joined', a.events.some((e) => e.type === 'peer-joined' && e.peer.nameBox === nameBoxOf('Bravo')));
check(
  "A is told B's capabilities, cut to the usable ones",
  a.events.some((e) => e.type === 'peer-joined' && JSON.stringify(e.peer.caps) === '["future-feature"]'),
);

const c = client('Charlie');
const wc = await c.ready;
const d = client('Delta');
const wd = await d.ready;
check('D is 4th peer -> welcome lists 3 existing', wd.type === 'welcome' && wd.peers.length === 3);

// Hybrid rooms hold up to 8 (unified cap; the golden-ratio media model keeps an
// 8-way video mesh safe). Fill peers 5..8, then a 9th is rejected.
const fillers = [];
for (let i = 5; i <= 8; i++) {
  const fc = client(`Fill${i}`, { userId: uid(`fill${i}`) });
  fc.welcome = await fc.ready;
  fillers.push(fc);
}
check('hybrid room accepts a 5th peer (cap 8, not 4)', fillers[0].welcome.type === 'welcome');
check(
  'hybrid room 8th peer welcomed listing 7 existing',
  fillers[3].welcome.type === 'welcome' && fillers[3].welcome.peers.length === 7,
);
const e = client('Echo', { userId: uid('echo') });
const we = await e.ready;
await wait(100);
check(
  'hybrid room refuses a 9th peer: lobby welcome + kicked room-full, connection kept (cap 8)',
  we.type === 'welcome' && we.peers.length === 0 && e.ws.readyState === WebSocket.OPEN &&
    e.events.some((ev) => ev.type === 'kicked' && ev.scope === 'room' && ev.room === ROOM && ev.reason === 'room-full'),
);
e.ws.close();
for (const fc of fillers) fc.ws.close();
await wait(150);

// B leaves; remaining peers should get peer-left for B.
b.ws.close();
await wait(200);
check('A notified B left', a.events.some((ev) => ev.type === 'peer-left' && ev.peerId === wb.selfId));

// Phase 2: C mutes; A and D should be told, C should not receive its own echo.
c.ws.send(JSON.stringify({ type: 'mic-state', muted: true }));
await wait(200);
const fromCMic = (ev) => ev.type === 'mic-state' && ev.from === wc.selfId && ev.muted === true;
check('A receives C mic-state(muted)', a.events.some(fromCMic));
check('D receives C mic-state(muted)', d.events.some(fromCMic));
check('C does not receive its own mic-state', !c.events.some((ev) => ev.type === 'mic-state'));

// Phase 2b: C starts speaking; A and D should be told, C should not echo.
c.ws.send(JSON.stringify({ type: 'speaking-state', speaking: true }));
await wait(200);
const fromCSpk = (ev) => ev.type === 'speaking-state' && ev.from === wc.selfId && ev.speaking === true;
check('A receives C speaking-state(true)', a.events.some(fromCSpk));
check('D receives C speaking-state(true)', d.events.some(fromCSpk));
check('C does not receive its own speaking-state', !c.events.some((ev) => ev.type === 'speaking-state'));

// Phase 2c: relink relay (mesh recovery), directed, room-scoped like offer/answer.
a.ws.send(JSON.stringify({ type: 'relink', to: wc.selfId }));
await wait(200);
check('C receives A relink with from stamped', c.events.some((ev) => ev.type === 'relink' && ev.from === wa.selfId));
check('relink is directed: D not sent it', !d.events.some((ev) => ev.type === 'relink'));

// Unknown target = silent no-op (server neither crashes nor echoes anything back).
a.ws.send(JSON.stringify({ type: 'relink', to: 'no-such-peer' }));
await wait(150);
check('relink to unknown target is a silent no-op', !a.events.some((ev) => ev.type === 'relink'));

// Room-scoped: a peer in another room of the same space is unreachable.
const rlRooms = [{ id: 'relink-room', box: boxOf('R') }];
const rl = client('RelinkFar', { room: 'relink-room', userId: uid('relinkfar'), rooms: rlRooms });
const wrl = await rl.ready;
a.ws.send(JSON.stringify({ type: 'relink', to: wrl.selfId }));
await wait(200);
check('relink NOT relayed across rooms', !rl.events.some((ev) => ev.type === 'relink'));
rl.ws.close();
await wait(100);

// Phase 3: C turns camera on; A and D should be told, C should not echo.
c.ws.send(JSON.stringify({ type: 'cam-state', on: true }));
await wait(200);
const fromCCam = (ev) => ev.type === 'cam-state' && ev.from === wc.selfId && ev.on === true;
check('A receives C cam-state(on)', a.events.some(fromCCam));
check('D receives C cam-state(on)', d.events.some(fromCCam));
check('C does not receive its own cam-state', !c.events.some((ev) => ev.type === 'cam-state'));

// Phase 4: C starts then stops screen share; A and D should be told, C never echoed.
c.ws.send(JSON.stringify({ type: 'screen-state', streamId: 'stream-123' }));
await wait(200);
const fromCShareOn = (ev) =>
  ev.type === 'screen-state' && ev.from === wc.selfId && ev.streamId === 'stream-123';
check('A receives C screen-state(on)', a.events.some(fromCShareOn));
check('D receives C screen-state(on)', d.events.some(fromCShareOn));

c.ws.send(JSON.stringify({ type: 'screen-state', streamId: null }));
await wait(200);
const fromCShareOff = (ev) =>
  ev.type === 'screen-state' && ev.from === wc.selfId && ev.streamId === null;
check('A receives C screen-state(off)', a.events.some(fromCShareOff));
check('C does not receive its own screen-state', !c.events.some((ev) => ev.type === 'screen-state'));

// Phase 4b: stage spotlight (single slot, server-arbitrated).
c.ws.send(JSON.stringify({ type: 'claim-spotlight', kind: 'screen' }));
await wait(200);
const cStageScreen = (ev) => ev.type === 'spotlight-state' && ev.holderId === wc.selfId && ev.kind === 'screen';
check('A receives spotlight-state after C claims the stage', a.events.some(cStageScreen));
check('C receives its own spotlight-state (claimant confirmed)', c.events.some(cStageScreen));

// D tries to claim while C holds it -> spotlight-busy (only to D).
d.ws.send(JSON.stringify({ type: 'claim-spotlight', kind: 'camera' }));
await wait(200);
check('D receives spotlight-busy (stage held by C)', d.events.some((ev) => ev.type === 'spotlight-busy' && ev.holderId === wc.selfId));
check('A not sent a spotlight-state for the blocked claim', a.events.filter(cStageScreen).length === 1);

// D forces a take-over -> stage transfers to D, broadcast to the room.
d.ws.send(JSON.stringify({ type: 'claim-spotlight', kind: 'camera', force: true }));
await wait(200);
const dStageCam = (ev) => ev.type === 'spotlight-state' && ev.holderId === wd.selfId && ev.kind === 'camera';
check('A receives spotlight-state after D takes over', a.events.some(dStageCam));
check('C is told D took the stage', c.events.some(dStageCam));

// D releases -> stage freed (holderId null).
d.ws.send(JSON.stringify({ type: 'release-spotlight' }));
await wait(200);
check('A receives spotlight-state(null) after D releases', a.events.some((ev) => ev.type === 'spotlight-state' && ev.holderId === null));

// Spotlight frees when the holder disconnects (in a separate room).
const STAGE_ROOMS = [{ id: 'stage-room', box: boxOf('S') }];
const sg1 = client('StageG1', { room: 'stage-room', spaceId: 'stage-space', userId: uid('sg1'), rooms: STAGE_ROOMS });
const wsg1 = await sg1.ready;
const sg2 = client('StageG2', { room: 'stage-room', spaceId: 'stage-space', userId: uid('sg2'), rooms: STAGE_ROOMS });
const wsg2 = await sg2.ready;
sg1.ws.send(JSON.stringify({ type: 'offer', to: wsg2.selfId, box: boxOf('O') }));
await wait(150);
check(
  'a sealed offer relayed with its box and no sdp',
  sg2.events.some((ev) => ev.type === 'offer' && ev.from === wsg1.selfId && ev.box === boxOf('O') && !('sdp' in ev)),
);
sg1.ws.send(JSON.stringify({ type: 'claim-spotlight', kind: 'screen' }));
await wait(150);
check('StageG2 sees StageG1 hold the stage', sg2.events.some((ev) => ev.type === 'spotlight-state' && ev.holderId === wsg1.selfId));
sg1.ws.close();
await wait(200);
check('stage freed (spotlight-state null) when the holder disconnects', sg2.events.some((ev) => ev.type === 'spotlight-state' && ev.holderId === null));
sg2.ws.close();
await wait(100);

// Phase 6B: chat relay (ephemeral): A sends, C/D receive, A is not echoed. A line
// is an opaque box (sealed on the client): the server relays it byte-for-byte and
// never reads what is inside, and a line without a mid or a box is dropped.
const BOX = Buffer.alloc(60, 7).toString('base64');
a.ws.send(JSON.stringify({ type: 'chat', mid: 'ua:1', box: BOX }));
await wait(200);
const aChat = (ev) => ev.type === 'chat' && ev.from === wa.selfId && ev.mid === 'ua:1' && ev.box === BOX;
check('C receives A chat, box intact', c.events.some(aChat));
check('a room line names its room', c.events.some((ev) => aChat(ev) && ev.room === ROOM));
check('D receives A chat', d.events.some(aChat));
check('A does not receive its own chat', !a.events.some((ev) => ev.type === 'chat'));

a.ws.send(JSON.stringify({ type: 'chat', mid: 'ur:1', box: BOX, reaction: true }));
await wait(200);
check(
  "C receives A reaction (reaction:true), box intact, under A's mid",
  c.events.some((ev) => ev.type === 'chat' && ev.reaction === true && ev.box === BOX && ev.mid === 'ur:1'),
);

// Chat attribution. `userId` is server-stamped from the connection (never read
// off the wire), and `mid` is an opaque client-minted string the server clamps
// and relays verbatim, tracking nothing.
const helloChat = c.events.find(aChat);
check('chat carries the SERVER-stamped sender userId', helloChat?.userId === uid('Alpha'));

a.ws.send(JSON.stringify({ type: 'chat', mid: 'ua:2', box: BOX, userId: 'user-zzz', text: 'leaked', replyTo: 'ub:7', image: { hash: 'e'.repeat(64) } }));
await wait(200);
const spoofed = c.events.find((ev) => ev.type === 'chat' && ev.mid === 'ua:2');
check('a client-asserted userId is ignored in favor of the connection', spoofed?.userId === uid('Alpha'));
check('a line relays nothing but its box: no text, reply or image', !!spoofed && spoofed.box === BOX &&
  spoofed.text === undefined && spoofed.replyTo === undefined && spoofed.image === undefined);

const beforeBadLines = c.events.filter((ev) => ev.type === 'chat').length;
a.ws.send(JSON.stringify({ type: 'chat', box: BOX }));
a.ws.send(JSON.stringify({ type: 'chat', mid: 'ua:bad1', text: 'plaintext' }));
a.ws.send(JSON.stringify({ type: 'chat', mid: 'ua:bad2', box: 'not base64!' }));
await wait(200);
check('a line without a mid, or without a box, is dropped', c.events.filter((ev) => ev.type === 'chat').length === beforeBadLines);

a.ws.send(JSON.stringify({ type: 'chat', mid: 'm'.repeat(200), box: BOX }));
await wait(200);
check('over-long mid is clamped to MAX_CHAT_ID_LEN', c.events.some((ev) => ev.type === 'chat' && ev.mid === 'm'.repeat(64)));

// A reaction is a floating particle, not a log entry: it carries no text, reply, image or scope.
a.ws.send(JSON.stringify({ type: 'chat', mid: 'ur:2', box: BOX, text: '🎉', reaction: true, replyTo: 'ub:7', image: { hash: 'e'.repeat(64) }, scope: 'space' }));
await wait(200);
check(
  'a reaction never carries text, a reply, an image or a scope',
  c.events.some((ev) => ev.type === 'chat' && ev.mid === 'ur:2' && ev.reaction === true &&
    ev.text === undefined && ev.replyTo === undefined && ev.image === undefined && ev.scope === undefined),
);

// TTS voice preference mirror: C sets a voice, A/D told, C not echoed.
const VOICE_BOX = Buffer.alloc(30, 3).toString('base64');
c.ws.send(JSON.stringify({ type: 'voice-state', box: VOICE_BOX, voicePreference: 'female' }));
await wait(200);
const cVoice = (ev) => ev.type === 'voice-state' && ev.from === wc.selfId && ev.box === VOICE_BOX && ev.voicePreference === undefined;
check('A receives C voice-state', a.events.some(cVoice));
check('D receives C voice-state', d.events.some(cVoice));
check('C does not receive its own voice-state', !c.events.some((ev) => ev.type === 'voice-state'));

// Presence status: the one space-wide mirror that broadcasts a DELTA
// (space-peer-status) rather than the whole Peer via space-peer-update. Status
// flips automatically when away, so carrying the full presence for it re-fanned
// every member's avatar across the Space on a timer. It is one sealed box, the
// dot and the line together, which the server relays unread.
c.events.length = 0;
a.events.length = 0;
d.events.length = 0;
const STATUS_BOX = Buffer.alloc(90, 9).toString('base64');
c.ws.send(JSON.stringify({ type: 'status-state', box: STATUS_BOX, status: 'away', customStatus: { emoji: '', text: 'leak' } }));
await wait(200);
const cStatus = (ev) => ev.type === 'space-peer-status' && ev.userId === uid('Charlie') && ev.box === STATUS_BOX;
check('A receives C space-peer-status delta, box intact', a.events.some(cStatus));
check('D receives C space-peer-status delta, box intact', d.events.some(cStatus));
check(
  'a status change does NOT fan out a full space-peer-update',
  !a.events.some((ev) => ev.type === 'space-peer-update'),
);
check(
  'room members still receive the room-scoped status-state mirror',
  a.events.some((ev) => ev.type === 'status-state' && ev.from === wc.selfId && ev.box === STATUS_BOX),
);
check(
  'a status relays nothing but its box: no plaintext status or line',
  [...a.events, ...d.events].every((ev) => ev.status === undefined && ev.customStatus === undefined),
);

// A box that is not one in shape relays as none.
a.events.length = 0;
c.ws.send(JSON.stringify({ type: 'status-state', box: 'not base64!' }));
await wait(200);
check('a malformed status box relays as none', a.events.some((ev) => ev.type === 'status-state' && ev.from === wc.selfId && ev.box === ''));

// A mid-joiner learns it from `welcome`, not just from the live mirror.
c.ws.send(JSON.stringify({ type: 'status-state', box: STATUS_BOX }));
await wait(200);
const statusJoiner = client('StatusJoiner', { userId: uid('status-joiner') });
const wStatusJoiner = await statusJoiner.ready;
check(
  'a mid-joiner sees an existing peer status box in welcome',
  wStatusJoiner.type === 'welcome' && wStatusJoiner.peers.some((p) => p.userId === uid('Charlie') && p.statusBox === STATUS_BOX),
);
statusJoiner.ws.close();
await wait(100);

// Opt-in video sink mirror: C joins A (subscriptions:[uid('Alpha')]) and stays
// undocked (wantsVideo:true); A/D told, C not echoed.
c.ws.send(JSON.stringify({ type: 'sink-state', subscriptions: [uid('Alpha')], wantsVideo: true }));
await wait(200);
const cSink = (ev) =>
  ev.type === 'sink-state' &&
  ev.from === wc.selfId &&
  ev.wantsVideo === true &&
  Array.isArray(ev.subscriptions) &&
  ev.subscriptions.length === 1 &&
  ev.subscriptions[0] === uid('Alpha');
check('A receives C sink-state(subscriptions:[uid-Alpha], wantsVideo:true)', a.events.some(cSink));
check('D receives C sink-state(subscriptions:[uid-Alpha], wantsVideo:true)', d.events.some(cSink));
check('C does not receive its own sink-state', !c.events.some((ev) => ev.type === 'sink-state'));

// Accent color mirror: C sets a color, A/D told (space-wide), C not echoed.
const ACCENT_BOX = Buffer.alloc(30, 4).toString('base64');
c.ws.send(JSON.stringify({ type: 'accent-state', box: ACCENT_BOX }));
await wait(200);
const cAccent = (ev) => ev.type === 'accent-state' && ev.from === wc.selfId && ev.box === ACCENT_BOX;
check('A receives C accent-state, box intact', a.events.some(cAccent));
check('D receives C accent-state', d.events.some(cAccent));
check('C does not receive its own accent-state', !c.events.some((ev) => ev.type === 'accent-state'));

// A box that is not one in shape, or past the short-text cap, relays as none.
c.ws.send(JSON.stringify({ type: 'accent-state', box: 'red; drop table' }));
c.ws.send(JSON.stringify({ type: 'accent-state', box: 'A'.repeat(400) }));
await wait(200);
check(
  'a junk or over-long accent box relays as ""',
  a.events.filter((ev) => ev.type === 'accent-state' && ev.from === wc.selfId && ev.box === '').length === 2,
);

// Name mirror: a rename rides the open socket, so the room and the Space see it
// with no new welcome. C renames, then back, for the checks below.
a.events.length = 0;
const cWelcomes = c.events.filter((ev) => ev.type === 'welcome').length;
c.ws.send(JSON.stringify({ type: 'name-state', box: nameBoxOf('Charlotte') }));
await wait(200);
check('A receives C name-state', a.events.some((ev) => ev.type === 'name-state' && ev.from === wc.selfId && ev.box === nameBoxOf('Charlotte')));
check(
  "A sees C's new name box in Space presence",
  a.events.some((ev) => ev.type === 'space-peer-update' && ev.presence.peer.id === wc.selfId && ev.presence.peer.nameBox === nameBoxOf('Charlotte')),
);
check(
  'C gets neither its own name-state nor a new welcome',
  !c.events.some((ev) => ev.type === 'name-state') && c.events.filter((ev) => ev.type === 'welcome').length === cWelcomes,
);
c.ws.send(JSON.stringify({ type: 'name-state', box: { first: 'x' }, displayName: 'Plain' }));
await wait(200);
check(
  'a junk name-state relays no box and no plain name',
  a.events.some((ev) => ev.type === 'name-state' && ev.from === wc.selfId && ev.box === '' && ev.displayName === undefined),
);
c.ws.send(JSON.stringify({ type: 'name-state', box: nameBoxOf('Charlie') }));
await wait(200);

// Soundboard manifest mirror: C advertises a custom-clip library, A/D told
// (room broadcast, like avatar/accent), C not echoed. It is one sealed box the
// server relays unread, so its entries are sanitized where it opens, not here.
const MANIFEST_BOX = Buffer.alloc(600, 6).toString('base64');
// Charlie has spent its SPACE_MIRROR_RATE_LIMIT (10 per 10 s) on the mirrors above; past it the server holds the
// latest and sends one full update when the window lapses, so the manifest gets a fresh window for its own delta.
await wait(10_500);
// Counted rather than asserted absent: unlike the status section, by this point
// A has legitimately seen full updates from the avatar/accent mirrors and from
// joins, so only the delta since this send says anything.
const preManifestFullUpdates = a.events.filter((ev) => ev.type === 'space-peer-update').length;
c.ws.send(
  JSON.stringify({
    type: 'soundboard-manifest-state',
    box: MANIFEST_BOX,
    clips: [{ hash: '1'.repeat(64), name: 'Air Horn', durationMs: 2000, sizeBytes: 40_000, group: 'Party' }],
  }),
);
await wait(200);
const cManifest = (ev) => ev.type === 'soundboard-manifest-state' && ev.from === wc.selfId;
check(
  'A receives C soundboard-manifest-state as its box alone, no plain clips',
  a.events.some((ev) => cManifest(ev) && ev.box === MANIFEST_BOX && ev.clips === undefined),
);
check('D receives C soundboard-manifest-state', d.events.some(cManifest));
check('C does not receive its own soundboard-manifest-state', !c.events.some((ev) => ev.type === 'soundboard-manifest-state'));

// The space-wide half. Nothing asserted this before, so flipping the mirror's
// scope while leaving the server's dispatch behind would have passed the whole
// suite: the checks above are satisfied by the ROOM broadcast, which fires for
// every scope. A manifest is re-sent on every library edit, so it fans out as a
// delta rather than as a whole SpacePresence with the sender's avatar in it.
const cSbDelta = (ev) => ev.type === 'space-peer-soundboard' && ev.userId === uid('Charlie');
check(
  'A receives C space-peer-soundboard delta carrying the box',
  a.events.some((ev) => cSbDelta(ev) && ev.box === MANIFEST_BOX),
);
check('D receives C space-peer-soundboard delta', d.events.some(cSbDelta));
check(
  'a manifest change does NOT fan out a full space-peer-update',
  a.events.filter((ev) => ev.type === 'space-peer-update').length === preManifestFullUpdates,
);
check('C does not receive its own space-peer-soundboard delta', !c.events.some(cSbDelta));

// The cap on a manifest is the box's length: one past it relays as none.
c.ws.send(JSON.stringify({ type: 'soundboard-manifest-state', box: 'A'.repeat(30_000) }));
await wait(200);
check('an over-long manifest box relays as ""', a.events.some((ev) => cManifest(ev) && ev.box === ''));

// Soundboard trigger relay: C triggers a preset, A/D told (room-only, like
// chat), C not echoed. An invalid source is silently dropped (no broadcast).
c.ws.send(JSON.stringify({ type: 'soundboard-trigger', source: 'preset', clipId: 'air-horn' }));
await wait(200);
const cTrigger = (ev) => ev.type === 'soundboard-trigger' && ev.from === wc.selfId;
check(
  'A receives C soundboard-trigger',
  a.events.some((ev) => cTrigger(ev) && ev.source === 'preset' && ev.clipId === 'air-horn'),
);
check('D receives C soundboard-trigger', d.events.some(cTrigger));
check('C does not receive its own soundboard-trigger', !c.events.some((ev) => ev.type === 'soundboard-trigger'));

const preInvalidTriggerCount = a.events.filter((ev) => ev.type === 'soundboard-trigger').length;
c.ws.send(JSON.stringify({ type: 'soundboard-trigger', source: 'bogus', clipId: 'x' }));
await wait(150);
check(
  'an invalid soundboard-trigger source is silently dropped (no broadcast)',
  a.events.filter((ev) => ev.type === 'soundboard-trigger').length === preInvalidTriggerCount,
);

// Soundboard stop relay: room-only like the trigger, C not echoed.
c.ws.send(JSON.stringify({ type: 'soundboard-stop' }));
await wait(200);
const cStop = (ev) => ev.type === 'soundboard-stop' && ev.from === wc.selfId;
check('A receives C soundboard-stop', a.events.some(cStop));
check('D receives C soundboard-stop', d.events.some(cStop));
check('C does not receive its own soundboard-stop', !c.events.some((ev) => ev.type === 'soundboard-stop'));

// The join message itself seeds the manifest box (like the avatar box): a peer
// who already had a library before connecting shows it correctly to the next joiner.
const foxtrot = client('Foxtrot', {
  userId: uid('foxtrot'),
  soundboardBox: MANIFEST_BOX,
});
await foxtrot.ready;
const golf = client('Golf', { userId: uid('golf') });
const wg = await golf.ready;
const foxtrotInWelcome = wg.peers.find((p) => p.nameBox === nameBoxOf('Foxtrot'));
check(
  'welcome seeds a join-time manifest box for an existing peer',
  foxtrotInWelcome?.soundboardBox === MANIFEST_BOX,
);
check(
  // Alpha never sent soundboard-manifest-state (unlike Charlie, used by the
  // manifest-mirror test above) and joined without a manifest.
  'a peer with no manifest shows no box in welcome',
  wg.peers.find((p) => p.nameBox === nameBoxOf('Alpha'))?.soundboardBox === '',
);
foxtrot.ws.close();
golf.ws.close();

// Phase 6C: a join without a userId gets no reply, like one without a spaceId.
const noUser = new WebSocket(URL);
let noUserReplied = false;
noUser.on('open', () => noUser.send(JSON.stringify({ type: 'join', spaceId: SPACE, room: 'fb', displayName: 'NoUser' })));
noUser.on('message', (d) => { if (JSON.parse(d.toString()).type !== 'challenge') noUserReplied = true; });
await wait(200);
check('join without userId is rejected (no reply)', noUserReplied === false);
noUser.close();

// Space presence and room switching tests
const clientA = client('SpaceAlpha', { room: null, userId: uid('s-alpha') });
const wa_space = await clientA.ready;
check('SpaceAlpha joins space with room null -> welcome with 0 peers', wa_space.type === 'welcome' && wa_space.peers.length === 0);

clientA.ws.send(JSON.stringify({ type: 'join-room', room: 'room-1' }));
await wait(150);
check('SpaceAlpha receives space-presence snapshot', clientA.events.some((ev) => ev.type === 'space-presence'));
const welcomeEvents = clientA.events.filter((ev) => ev.type === 'welcome');
check('SpaceAlpha receives welcome for room-1 after join-room', welcomeEvents.length === 2 && welcomeEvents[1].peers.length === 0);

const clientB = client('SpaceBravo', { room: 'room-1', userId: uid('s-bravo') });
const wb_space = await clientB.ready;
check('SpaceBravo joins room-1 directly -> welcome lists SpaceAlpha', wb_space.type === 'welcome' && wb_space.peers.length === 1 && wb_space.peers[0].nameBox === nameBoxOf('SpaceAlpha'));

await wait(150);
check('SpaceAlpha notified SpaceBravo joined room-1', clientA.events.some((ev) => ev.type === 'peer-joined' && ev.peer.nameBox === nameBoxOf('SpaceBravo')));

clientA.ws.send(JSON.stringify({ type: 'join-room', room: null }));
await wait(150);
check('SpaceBravo notified SpaceAlpha left room-1', clientB.events.some((ev) => ev.type === 'peer-left'));
check('a room hop reaches the Space as space-peer-room, without the Peer',
  clientB.events.some((ev) => ev.type === 'space-peer-room' && ev.userId === uid('s-alpha') && ev.roomId === null) &&
  !clientB.events.some((ev) => ev.type === 'space-peer-update' && ev.presence.peer.userId === uid('s-alpha')));
const welcomeEventsA = clientA.events.filter((ev) => ev.type === 'welcome');
check('SpaceAlpha receives empty welcome after leaving room', welcomeEventsA.length === 3 && welcomeEventsA[2].peers.length === 0);

clientA.ws.send(JSON.stringify({ type: 'join-room', room: 'not-listed' }));
await wait(150);
check(
  'join-room to a room the Space does not list is refused as deleted',
  clientA.events.some((ev) => ev.type === 'kicked' && ev.scope === 'room' && ev.room === 'not-listed' && ev.reason === 'room-deleted'),
);

clientA.ws.close();
clientB.ws.close();

// Input validation: an avatar box relays intact; a plain data URL is not one.
const AVATAR_BOX = Buffer.alloc(3000, 5).toString('base64');
c.ws.send(JSON.stringify({ type: 'avatar-state', box: AVATAR_BOX }));
await wait(150);
check(
  'A receives C avatar box unchanged',
  a.events.some((ev) => ev.type === 'avatar-state' && ev.from === wc.selfId && ev.box === AVATAR_BOX),
);

c.ws.send(JSON.stringify({ type: 'avatar-state', box: 'data:image/png;base64,iVBORw0KGgo=' }));
await wait(150);
check(
  'A receives a plain avatar data URL as no box',
  a.events.some((ev) => ev.type === 'avatar-state' && ev.from === wc.selfId && ev.box === ''),
);

// Input validation: a join without spaceId is rejected (no reply of any kind).
const noSpace = new WebSocket(URL);
let noSpaceReplied = false;
noSpace.on('open', () => noSpace.send(JSON.stringify({ type: 'join', room: 'x', displayName: 'NoSpace' })));
noSpace.on('message', (d) => { if (JSON.parse(d.toString()).type !== 'challenge') noSpaceReplied = true; });
await wait(200);
check('join without spaceId is rejected (no reply)', noSpaceReplied === false);
noSpace.close();

// Phase 7: Space Owner (first-claim-wins) + Space Banner (owner-gated, sanitized).
// Uses a brand-new spaceId: spaceOwners/spaceBanners are never cleared (by design,
// see apps/signaling/src/index.ts), so this assumes a freshly-started server, same
// as the rest of this file.
const OWNER_SPACE = 'owner-banner-space';
const VALID_BANNER = boxOf('banner');
const SPACE_ACCENT_BOX = boxOf('accent');
const SPACE_NOTE_BOX = boxOf('note');

const ownerA = client('OwnerA', { room: null, spaceId: OWNER_SPACE, userId: uid('owner-a'), bannerBox: null, uiAccentBox: null });
const wOwnerA = await ownerA.ready;
check('fresh space -> welcome ownerId is null', wOwnerA.ownerId === null);
check('fresh space -> welcome bannerBox is null', wOwnerA.bannerBox === null);
check('fresh space -> welcome uiAccentBox is null', wOwnerA.uiAccentBox === null);

const ownerB = client('OwnerB', { room: null, spaceId: OWNER_SPACE, userId: uid('owner-b') });
await ownerB.ready;

ownerA.ws.send(JSON.stringify({ type: 'claim-ownership' }));
await wait(150);
const aIsOwner = (ev) => ev.type === 'owner-state' && ev.spaceId === OWNER_SPACE && ev.ownerId === uid('owner-a');
check('OwnerA (self) receives owner-state confirming itself as owner', ownerA.events.some(aIsOwner));
check('OwnerB receives owner-state naming OwnerA as owner', ownerB.events.some(aIsOwner));

// A later claim by someone else is a no-op: first-claim-wins, no take-over.
ownerB.ws.send(JSON.stringify({ type: 'claim-ownership' }));
await wait(150);
check(
  'a later claim by a non-owner does not change ownership',
  !ownerB.events.some((ev) => ev.type === 'owner-state' && ev.ownerId === uid('owner-b')),
);

// Non-owner set-banner is silently ignored, no banner-state broadcast at all.
const beforeBBanner = ownerA.events.length;
ownerB.ws.send(JSON.stringify({ type: 'set-banner', box: VALID_BANNER }));
await wait(150);
check(
  'non-owner set-banner is silently ignored (no banner-state broadcast)',
  !ownerA.events.slice(beforeBBanner).some((ev) => ev.type === 'banner-state'),
);

// Non-owner set-space-ui-accent is silently ignored, no space-ui-accent-state broadcast at all.
const beforeBAccent = ownerA.events.length;
ownerB.ws.send(JSON.stringify({ type: 'set-space-ui-accent', box: SPACE_ACCENT_BOX }));
await wait(150);
check(
  'non-owner set-space-ui-accent is silently ignored (no space-ui-accent-state broadcast)',
  !ownerA.events.slice(beforeBAccent).some((ev) => ev.type === 'space-ui-accent-state'),
);

// Non-owner set-space-note is silently ignored too.
const beforeBNote = ownerA.events.length;
ownerB.ws.send(JSON.stringify({ type: 'set-space-note', box: SPACE_NOTE_BOX }));
await wait(150);
check(
  'non-owner set-space-note is silently ignored (no space-note-state broadcast)',
  !ownerA.events.slice(beforeBNote).some((ev) => ev.type === 'space-note-state'),
);

// Owner's set-banner broadcasts to everyone, including self (self-confirm).
ownerA.ws.send(JSON.stringify({ type: 'set-banner', box: VALID_BANNER }));
await wait(150);
const bannerSet = (ev) =>
  ev.type === 'banner-state' && ev.spaceId === OWNER_SPACE && ev.box === VALID_BANNER && ev.updatedBy === uid('owner-a');
check('OwnerA (self) receives banner-state after setting', ownerA.events.some(bannerSet));
check('OwnerB receives banner-state after the owner sets it', ownerB.events.some(bannerSet));

// Owner's set-space-ui-accent broadcasts to everyone, including self (self-confirm).
ownerA.ws.send(JSON.stringify({ type: 'set-space-ui-accent', box: SPACE_ACCENT_BOX }));
await wait(150);
const accentSet = (ev) =>
  ev.type === 'space-ui-accent-state' && ev.spaceId === OWNER_SPACE && ev.box === SPACE_ACCENT_BOX && ev.updatedBy === uid('owner-a');
check('OwnerA (self) receives space-ui-accent-state after setting', ownerA.events.some(accentSet));
check('OwnerB receives space-ui-accent-state after the owner sets it', ownerB.events.some(accentSet));

// Owner's set-space-note broadcasts to everyone, including self.
ownerA.ws.send(JSON.stringify({ type: 'set-space-note', box: SPACE_NOTE_BOX }));
await wait(150);
const noteSet = (ev) =>
  ev.type === 'space-note-state' && ev.spaceId === OWNER_SPACE && ev.box === SPACE_NOTE_BOX && ev.updatedBy === uid('owner-a');
check('OwnerA (self) receives space-note-state after setting', ownerA.events.some(noteSet));
check('OwnerB receives space-note-state after the owner sets it', ownerB.events.some(noteSet));

// A banner that is not a sealed box sanitizes to null.
ownerA.ws.send(JSON.stringify({ type: 'set-banner', box: 'javascript:alert(1)' }));
await wait(150);
check(
  'invalid banner is sanitized to null',
  ownerB.events.some((ev) => ev.type === 'banner-state' && ev.box === null),
);

// An accent that is not a sealed box sanitizes to null.
ownerA.ws.send(JSON.stringify({ type: 'set-space-ui-accent', box: 'not-a-color' }));
await wait(150);
check(
  'invalid space UI accent is sanitized to null',
  ownerB.events.some((ev) => ev.type === 'space-ui-accent-state' && ev.box === null),
);

// Restore a known banner and UI accent, then confirm a mid-joiner's welcome reflects owner + banner + uiAccent.
ownerA.ws.send(JSON.stringify({ type: 'set-banner', box: VALID_BANNER }));
ownerA.ws.send(JSON.stringify({ type: 'set-space-ui-accent', box: SPACE_ACCENT_BOX }));
await wait(150);
const ownerC = client('OwnerC', { room: null, spaceId: OWNER_SPACE, userId: uid('owner-c') });
const wOwnerC = await ownerC.ready;
check('mid-joiner welcome reflects the claimed owner', wOwnerC.ownerId === uid('owner-a'));
check('mid-joiner welcome reflects the current banner', wOwnerC.bannerBox === VALID_BANNER);
check('mid-joiner welcome reflects the current uiAccentBox', wOwnerC.uiAccentBox === SPACE_ACCENT_BOX);
check('mid-joiner welcome reflects the current noteBox', wOwnerC.noteBox === SPACE_NOTE_BOX);

// Regression guard: a same-space room-switch welcome must OMIT ownerId/bannerBox/uiAccentBox
// entirely (not send them as null): absence means "no update," since these fields
// are Space-scoped and must survive a room switch (unlike the room-scoped spotlight).
ownerC.ws.send(JSON.stringify({ type: 'join-room', room: 'some-room' }));
await wait(150);
const ownerCWelcomes = ownerC.events.filter((ev) => ev.type === 'welcome');
const roomSwitchWelcome = ownerCWelcomes[ownerCWelcomes.length - 1];
check(
  'room-switch welcome omits ownerId/bannerBox/uiAccentBox/noteBox entirely (not just null)',
  !('ownerId' in roomSwitchWelcome) && !('bannerBox' in roomSwitchWelcome) && !('uiAccentBox' in roomSwitchWelcome) && !('noteBox' in roomSwitchWelcome),
);

ownerA.ws.close();
ownerB.ws.close();
ownerC.ws.close();
await wait(100);

// Regression guard: a joiner with no locally-cached banner (bannerBox: null)
// must not lock the Space's banner to "none" ahead of the real owner's own
// rejoin: this is exactly what happens after a signaling-server restart when
// a second client reconnects before the owner does.
const RACE_SPACE = 'banner-seed-race-space';
const bystander = client('Bystander', { room: null, spaceId: RACE_SPACE, userId: uid('bystander'), bannerBox: null });
await bystander.ready;
const raceOwner = client('RaceOwner', { room: null, spaceId: RACE_SPACE, userId: uid('race-owner'), bannerBox: VALID_BANNER });
const wRaceOwner = await raceOwner.ready;
check(
  "a banner-less joiner does not lock out a later joiner's real banner",
  wRaceOwner.bannerBox === VALID_BANNER,
);
bystander.ws.close();
raceOwner.ws.close();
await wait(100);

// File-transfer relay: directed, SPACE-scoped (crosses rooms, the whole point,
// since the sidebar USERS list is space-wide), sanitized, never cross-space.
const FT_SPACE = 'ft-space';
const ftA = client('FtSender', { room: 'ft-room-a', spaceId: FT_SPACE, userId: uid('ft-a') });
const wFtA = await ftA.ready;
const ftB = client('FtReceiver', { room: 'ft-room-b', spaceId: FT_SPACE, userId: uid('ft-b') });
const wFtB = await ftB.ready;
const ftX = client('FtStranger', { room: 'ft-room-x', spaceId: 'ft-other-space', userId: uid('ft-x') });
await ftX.ready;

// The key new capability: delivery across DIFFERENT rooms of the same space.
const OFFER_BOX = 'QUJD'.repeat(20);
ftA.ws.send(JSON.stringify({ type: 'file-offer', to: wFtB.selfId, transferId: 'tr-1', box: OFFER_BOX }));
await wait(200);
check(
  'file-offer relayed cross-room within the space with from stamped',
  ftB.events.some((ev) => ev.type === 'file-offer' && ev.from === wFtA.selfId && ev.transferId === 'tr-1' && ev.box === OFFER_BOX),
);

// A decline is a file-cancel back to the sender.
ftB.ws.send(JSON.stringify({ type: 'file-cancel', to: wFtA.selfId, transferId: 'tr-1' }));
await wait(200);
check(
  'file-cancel (a decline) relayed back to the sender',
  ftA.events.some((ev) => ev.type === 'file-cancel' && ev.from === wFtB.selfId && ev.transferId === 'tr-1' && !('reason' in ev)),
);

// Over-long cancel reason arrives clamped to 120 chars.
ftA.ws.send(JSON.stringify({ type: 'file-cancel', to: wFtB.selfId, transferId: 'tr-1', reason: 'r'.repeat(300) }));
await wait(200);
check(
  'file-cancel reason clamped to 120',
  ftB.events.some((ev) => ev.type === 'file-cancel' && ev.transferId === 'tr-1' && typeof ev.reason === 'string' && ev.reason.length === 120),
);

// Never relayed across spaces.
ftX.ws.send(JSON.stringify({ type: 'file-offer', to: wFtA.selfId, transferId: 'tr-x', box: OFFER_BOX }));
await wait(200);
check('file-offer NOT relayed across spaces', !ftA.events.some((ev) => ev.type === 'file-offer'));

// Invalid offers are dropped: missing transferId, self-send, and any plain name or size.
const ftBOffersBefore = ftB.events.filter((ev) => ev.type === 'file-offer').length;
ftA.ws.send(JSON.stringify({ type: 'file-offer', to: wFtB.selfId, transferId: '', box: OFFER_BOX }));
ftA.ws.send(JSON.stringify({ type: 'file-offer', to: wFtA.selfId, transferId: 'tr-4', box: OFFER_BOX }));
ftA.ws.send(JSON.stringify({ type: 'file-offer', to: wFtB.selfId, transferId: 'tr-plain', name: 'x.bin', size: 10 }));
await wait(200);
check(
  'invalid file-offers (missing id / self-send / plain name and size) are dropped',
  ftB.events.filter((ev) => ev.type === 'file-offer').length === ftBOffersBefore && !ftA.events.some((ev) => ev.type === 'file-offer'),
);

// An offer is a sealed box: relayed as it is, with nothing beside it, and dropped past its bound.
ftA.ws.send(JSON.stringify({ type: 'file-offer', to: wFtB.selfId, transferId: 'sealed-1', box: OFFER_BOX, name: 'leak.mp4', size: 1 }));
ftA.ws.send(JSON.stringify({ type: 'file-offer', to: wFtB.selfId, transferId: 'sealed-2', box: 'A'.repeat(43704) }));
await wait(200);
const sealedOffers = ftB.events.filter((ev) => ev.type === 'file-offer' && ev.transferId.startsWith('sealed-'));
check(
  'sealed file-offer relays its box alone; an oversized box is dropped',
  sealedOffers.length === 1 && sealedOffers[0].box === OFFER_BOX && !('name' in sealedOffers[0]) && !('size' in sealedOffers[0]),
);

// An accepted push is a pull: the receiver's request names the offer, and
// every message after it is addressed by the request's own id.
ftB.ws.send(JSON.stringify({ type: 'file-fetch-request', to: wFtA.selfId, requestId: 'pull-1', transferId: 'tr-1' }));
await wait(200);
check(
  'file-fetch-request relayed cross-room within the space with from stamped, transferId intact',
  ftA.events.some(
    (ev) => ev.type === 'file-fetch-request' && ev.from === wFtB.selfId && ev.requestId === 'pull-1' && ev.transferId === 'tr-1',
  ),
);

const ftAPullsBefore = ftA.events.filter((ev) => ev.type === 'file-fetch-request').length;
ftB.ws.send(JSON.stringify({ type: 'file-fetch-request', to: wFtA.selfId, requestId: 'pull-2' }));
ftB.ws.send(JSON.stringify({ type: 'file-fetch-request', to: wFtA.selfId, requestId: 'pull-3', transferId: '' }));
await wait(200);
check(
  'file-fetch-request naming no offer is dropped',
  ftA.events.filter((ev) => ev.type === 'file-fetch-request').length === ftAPullsBefore,
);

ftA.ws.send(JSON.stringify({ type: 'file-fetch-signal', to: wFtB.selfId, requestId: 'pull-1', sdp: { type: 'offer', sdp: 'v=0 fake' } }));
await wait(200);
check('a plain file-fetch-signal is not relayed', !ftB.events.some((ev) => ev.type === 'file-fetch-signal' && ev.requestId === 'pull-1'));

ftA.ws.send(JSON.stringify({ type: 'file-fetch-signal', to: wFtB.selfId, requestId: 'pull-2', box: Buffer.alloc(60, 9).toString('base64') }));
await wait(200);
check(
  'a sealed file-fetch-signal relayed with its box and request id',
  ftB.events.some((ev) => ev.type === 'file-fetch-signal' && ev.requestId === 'pull-2' && ev.box === Buffer.alloc(60, 9).toString('base64') && !('sdp' in ev)),
);

ftA.ws.send(JSON.stringify({ type: 'file-fetch-cancel', to: wFtB.selfId, requestId: 'pull-1', reason: 'r'.repeat(300) }));
await wait(200);
check(
  'file-fetch-cancel reason clamped to 120',
  ftB.events.some((ev) => ev.type === 'file-fetch-cancel' && ev.requestId === 'pull-1' && typeof ev.reason === 'string' && ev.reason.length === 120),
);

ftX.ws.send(JSON.stringify({ type: 'file-fetch-request', to: wFtA.selfId, requestId: 'pull-x', transferId: 'tr-1' }));
await wait(200);
check('file-fetch-request NOT relayed across spaces', !ftA.events.some((ev) => ev.type === 'file-fetch-request' && ev.requestId === 'pull-x'));

// Soundboard clip-fetch relay: same directed, SPACE-scoped shape as file
// transfer (reaches across rooms within a space, never across spaces).
const SB_HASH_A = 'a'.repeat(64);
const SB_HASH_B = 'b'.repeat(64);
ftA.ws.send(
  JSON.stringify({ type: 'soundboard-fetch-request', to: wFtB.selfId, requestId: 'req-1', hashes: [SB_HASH_A, SB_HASH_B] }),
);
await wait(200);
check(
  'soundboard-fetch-request relayed cross-room within the space with from stamped, hashes intact',
  ftB.events.some(
    (ev) =>
      ev.type === 'soundboard-fetch-request' &&
      ev.from === wFtA.selfId &&
      ev.requestId === 'req-1' &&
      ev.hashes.length === 2 &&
      ev.hashes.includes(SB_HASH_A) &&
      ev.hashes.includes(SB_HASH_B),
  ),
);

// A request with only invalid hashes drops entirely (nothing worth relaying).
const ftBFetchRequestsBefore = ftB.events.filter((ev) => ev.type === 'soundboard-fetch-request').length;
ftA.ws.send(JSON.stringify({ type: 'soundboard-fetch-request', to: wFtB.selfId, requestId: 'req-bad', hashes: ['not-a-hash'] }));
await wait(150);
check(
  'soundboard-fetch-request with only invalid hashes is dropped entirely',
  ftB.events.filter((ev) => ev.type === 'soundboard-fetch-request').length === ftBFetchRequestsBefore,
);

// soundboard-fetch-signal carries the request's own id and relays its box verbatim.
ftB.ws.send(JSON.stringify({ type: 'soundboard-fetch-signal', to: wFtA.selfId, requestId: 'req-1', box: boxOf('sb') }));
await wait(200);
check(
  'soundboard-fetch-signal relayed verbatim with its request id preserved',
  ftA.events.some(
    (ev) => ev.type === 'soundboard-fetch-signal' && ev.from === wFtB.selfId && ev.requestId === 'req-1' && ev.box === boxOf('sb'),
  ),
);

// Over-long cancel reason arrives clamped to 120 chars.
ftB.ws.send(JSON.stringify({ type: 'soundboard-fetch-cancel', to: wFtA.selfId, requestId: 'req-1', reason: 'r'.repeat(300) }));
await wait(200);
check(
  'soundboard-fetch-cancel reason clamped to 120',
  ftA.events.some(
    (ev) => ev.type === 'soundboard-fetch-cancel' && ev.requestId === 'req-1' && typeof ev.reason === 'string' && ev.reason.length === 120,
  ),
);

// Never relayed across spaces, and never to yourself.
ftX.ws.send(JSON.stringify({ type: 'soundboard-fetch-request', to: wFtA.selfId, requestId: 'req-x', hashes: [SB_HASH_A] }));
const ftASelfSendBefore = ftA.events.filter((ev) => ev.type === 'soundboard-fetch-request').length;
ftA.ws.send(JSON.stringify({ type: 'soundboard-fetch-request', to: wFtA.selfId, requestId: 'req-self', hashes: [SB_HASH_A] }));
await wait(200);
check('soundboard-fetch-request NOT relayed across spaces', !ftA.events.some((ev) => ev.type === 'soundboard-fetch-request'));
check(
  'soundboard-fetch-request to self is dropped',
  ftA.events.filter((ev) => ev.type === 'soundboard-fetch-request').length === ftASelfSendBefore,
);

// Chat image fetch relay: its OWN message family, same directed space-scoped
// shape as the soundboard pull. A chat image is neither a user-facing transfer
// nor part of a soundboard manifest, so it must never ride the file-* types.
const IMG_HASH_A = 'c'.repeat(64);
const IMG_HASH_B = 'd'.repeat(64);
ftA.ws.send(
  JSON.stringify({ type: 'chat-image-fetch-request', to: wFtB.selfId, requestId: 'img-1', hashes: [IMG_HASH_A, IMG_HASH_B] }),
);
await wait(200);
check(
  'chat-image-fetch-request relayed cross-room within the space with from stamped, hashes intact',
  ftB.events.some(
    (ev) =>
      ev.type === 'chat-image-fetch-request' &&
      ev.from === wFtA.selfId &&
      ev.requestId === 'img-1' &&
      ev.hashes.length === 2 &&
      ev.hashes.includes(IMG_HASH_A) &&
      ev.hashes.includes(IMG_HASH_B),
  ),
);

// Capped tighter than the soundboard's 32: an image is up to 8x a clip.
ftA.ws.send(
  JSON.stringify({
    type: 'chat-image-fetch-request',
    to: wFtB.selfId,
    requestId: 'img-many',
    hashes: Array.from({ length: 20 }, (_, i) => i.toString().padStart(64, '0')),
  }),
);
await wait(200);
check(
  'chat-image-fetch-request hashes capped at 8',
  ftB.events.some((ev) => ev.type === 'chat-image-fetch-request' && ev.requestId === 'img-many' && ev.hashes.length === 8),
);

const ftBImgRequestsBefore = ftB.events.filter((ev) => ev.type === 'chat-image-fetch-request').length;
ftA.ws.send(JSON.stringify({ type: 'chat-image-fetch-request', to: wFtB.selfId, requestId: 'img-bad', hashes: ['../etc/passwd'] }));
await wait(150);
check(
  'chat-image-fetch-request with only invalid hashes is dropped entirely',
  ftB.events.filter((ev) => ev.type === 'chat-image-fetch-request').length === ftBImgRequestsBefore,
);

ftB.ws.send(JSON.stringify({ type: 'chat-image-fetch-signal', to: wFtA.selfId, requestId: 'img-1', box: boxOf('img') }));
await wait(200);
check(
  'chat-image-fetch-signal relayed verbatim with its request id preserved',
  ftA.events.some(
    (ev) => ev.type === 'chat-image-fetch-signal' && ev.from === wFtB.selfId && ev.requestId === 'img-1' && ev.box === boxOf('img'),
  ),
);

ftB.ws.send(JSON.stringify({ type: 'chat-image-fetch-cancel', to: wFtA.selfId, requestId: 'img-1', reason: 'z'.repeat(300) }));
await wait(200);
check(
  'chat-image-fetch-cancel reason clamped to 120',
  ftA.events.some(
    (ev) => ev.type === 'chat-image-fetch-cancel' && ev.requestId === 'img-1' && typeof ev.reason === 'string' && ev.reason.length === 120,
  ),
);

ftX.ws.send(JSON.stringify({ type: 'chat-image-fetch-request', to: wFtA.selfId, requestId: 'img-x', hashes: [IMG_HASH_A] }));
const ftAImgSelfBefore = ftA.events.filter((ev) => ev.type === 'chat-image-fetch-request').length;
ftA.ws.send(JSON.stringify({ type: 'chat-image-fetch-request', to: wFtA.selfId, requestId: 'img-self', hashes: [IMG_HASH_A] }));
await wait(200);
check('chat-image-fetch-request NOT relayed across spaces', !ftA.events.some((ev) => ev.type === 'chat-image-fetch-request'));
check(
  'chat-image-fetch-request to self is dropped',
  ftA.events.filter((ev) => ev.type === 'chat-image-fetch-request').length === ftAImgSelfBefore,
);

ftA.ws.close();
ftB.ws.close();
ftX.ws.close();
await wait(100);

// Phase 8: Moderation, room-moderator derivation + handoff, room locks (mod +
// authority checks), owner kick/ban/unban, space lock (newcomers only),
// ownership transfer, and the post-restart seed. Uses fresh space ids: the
// moderation maps are sticky by design (like spaceOwners), so this assumes a
// freshly-started server, same as the rest of this file.
const MOD_SPACE = 'mod-space';
const MOD_ROOM = 'mod-room';

// (1) Moderator = longest-present, passes on when the current mod leaves.
const m1 = client('ModOne', { room: MOD_ROOM, spaceId: MOD_SPACE, userId: uid('m1') });
const wm1 = await m1.ready;
check('first joiner welcome names self as moderator', wm1.moderatorId === wm1.selfId);
check('fresh space welcome omits spaceSwitches/bannedUsers without a record',
  !('spaceSwitches' in wm1) && !('bannedUsers' in wm1));
check('fresh space welcome carries empty lockedRooms', Array.isArray(wm1.lockedRooms) && wm1.lockedRooms.length === 0);

const m2 = client('ModTwo', { room: MOD_ROOM, spaceId: MOD_SPACE, userId: uid('m2') });
const wm2 = await m2.ready;
check('second joiner welcome names the longest-present peer as moderator', wm2.moderatorId === wm1.selfId);

m1.ws.close();
await wait(200);
check('moderator passes to the next-longest-present on leave',
  m2.events.some((ev) => ev.type === 'moderator-state' && ev.holderId === wm2.selfId));

// (2) Room lock: the mod can lock; entry is denied; a plain member cannot lock.
m2.ws.send(JSON.stringify({ type: 'set-room-lock', room: MOD_ROOM, locked: true }));
await wait(150);
check('mod lock-room broadcasts room-lock-state (space-wide, incl. self)',
  m2.events.some((ev) => ev.type === 'room-lock-state' && ev.room === MOD_ROOM && ev.locked === true));

const m3a = client('ModThreeA', { room: MOD_ROOM, spaceId: MOD_SPACE, userId: uid('m3') });
const wm3a = await m3a.ready;
await wait(100);
check('join into a locked room -> lobby welcome + kicked room-locked, connection kept',
  wm3a.type === 'welcome' && wm3a.peers.length === 0 && m3a.ws.readyState === WebSocket.OPEN &&
  m3a.events.some((ev) => ev.type === 'kicked' && ev.scope === 'room' && ev.room === MOD_ROOM && ev.reason === 'room-locked'));
m3a.ws.close();

const m3 = client('ModThree', { room: null, spaceId: MOD_SPACE, userId: uid('m3') });
const wm3 = await m3.ready;
check('lobby join of the space still works while a room is locked', wm3.type === 'welcome');
check('lobby welcome lists the locked room', Array.isArray(wm3.lockedRooms) && wm3.lockedRooms.includes(MOD_ROOM));

const beforeM3Lock = m2.events.length;
m3.ws.send(JSON.stringify({ type: 'set-room-lock', room: MOD_ROOM, locked: false }));
await wait(150);
check('non-mod set-room-lock is silently ignored',
  !m2.events.slice(beforeM3Lock).some((ev) => ev.type === 'room-lock-state'));

m2.ws.send(JSON.stringify({ type: 'set-room-lock', room: MOD_ROOM, locked: false }));
await wait(150);
m3.ws.send(JSON.stringify({ type: 'join-room', room: MOD_ROOM }));
await wait(150);
check('room entry works again after the mod unlocks',
  m3.events.filter((ev) => ev.type === 'welcome').length === 2);

// (2a) A lock blocks newcomers, not blips: whoever was inside can reconnect,
// leaving on purpose gives the place up, and an emptied room announces the lift.
// Its own room, so the flow above and below keeps its welcome counts.
const LOCK_ROOM = 'lock-room';
const lk1 = client('LockOne', { room: LOCK_ROOM, spaceId: MOD_SPACE, userId: uid('lk1') });
await lk1.ready;
const lk2 = client('LockTwo', { room: LOCK_ROOM, spaceId: MOD_SPACE, userId: uid('lk2') });
await lk2.ready;
lk1.ws.send(JSON.stringify({ type: 'set-room-lock', room: LOCK_ROOM, locked: true }));
await wait(150);

lk2.ws.close();
await wait(150);
const lk2back = client('LockTwoBack', { room: LOCK_ROOM, spaceId: MOD_SPACE, userId: uid('lk2') });
const wlk2back = await lk2back.ready;
await wait(100);
check('someone inside when the room was locked can reconnect into it',
  wlk2back.type === 'welcome' && wlk2back.peers.some((p) => p.userId === uid('lk1')) &&
  !lk2back.events.some((ev) => ev.type === 'kicked'));

lk2back.ws.send(JSON.stringify({ type: 'join-room', room: null }));
await wait(150);
lk2back.ws.send(JSON.stringify({ type: 'join-room', room: LOCK_ROOM }));
await wait(150);
check('leaving a locked room on purpose gives the place up (refused, still connected)',
  lk2back.events.some((ev) => ev.type === 'kicked' && ev.scope === 'room' && ev.room === LOCK_ROOM && ev.reason === 'room-locked') &&
  lk2back.ws.readyState === WebSocket.OPEN);

const beforeLift = lk2back.events.length;
lk1.ws.send(JSON.stringify({ type: 'join-room', room: null }));
await wait(150);
check('a locked room that empties announces the lock lifting space-wide',
  lk2back.events.slice(beforeLift).some((ev) => ev.type === 'room-lock-state' && ev.room === LOCK_ROOM && ev.locked === false));
lk1.ws.close();
lk2back.ws.close();
await wait(100);

// (2b) Soundboard moderation: room-scoped, ephemeral, and, unlike every other
// moderation command: announced to the room rather than enforced silently, so
// the target's own client can stop playing to itself.
const sbTrigger = () => JSON.stringify({ type: 'soundboard-trigger', source: 'preset', clipId: 'air-horn' });
const sbCount = (c) => c.events.filter((ev) => ev.type === 'soundboard-trigger').length;

m2.ws.send(JSON.stringify({ type: 'set-soundboard-mute', userId: uid('m3'), muted: true }));
await wait(150);
const muteState = (ev) => ev.type === 'soundboard-mute-state' && ev.userId === uid('m3');
check('mod set-soundboard-mute broadcasts soundboard-mute-state to the room',
  m2.events.some((ev) => muteState(ev) && ev.muted === true && ev.room === MOD_ROOM));
check('the muted user is told, so their client can stop playing to itself',
  m3.events.some((ev) => muteState(ev) && ev.muted === true));

const beforeMutedTrigger = sbCount(m2);
m3.ws.send(sbTrigger());
await wait(150);
check('a muted soundboard-trigger is dropped', sbCount(m2) === beforeMutedTrigger);

const beforeModTrigger = sbCount(m3);
m2.ws.send(sbTrigger());
await wait(150);
check('muting one user does not silence the rest of the room', sbCount(m3) === beforeModTrigger + 1);

m2.ws.send(JSON.stringify({ type: 'set-soundboard-mute', userId: uid('m3'), muted: false }));
await wait(150);
const beforeUnmutedTrigger = sbCount(m2);
m3.ws.send(sbTrigger());
await wait(150);
check('unmuting restores the user', sbCount(m2) === beforeUnmutedTrigger + 1);

const beforeM3Mute = m2.events.length;
m3.ws.send(JSON.stringify({ type: 'set-soundboard-mute', userId: uid('m2'), muted: true }));
await wait(150);
check('non-mod set-soundboard-mute is silently ignored',
  !m2.events.slice(beforeM3Mute).some((ev) => ev.type === 'soundboard-mute-state'));

const m4 = client('ModFour', { room: MOD_ROOM, spaceId: MOD_SPACE, userId: uid('m4') });
const wm4 = await m4.ready;
check("a mid-joiner inherits the room's soundboard mutes from welcome", Array.isArray(wm4.mutedSoundboards));
m4.ws.close();
await wait(150);

// (3) Owner authority: claim, then a cross-room kick-from-room.
const modOwner = client('ModOwner', { room: null, spaceId: MOD_SPACE, userId: uid('mod-owner') });
await modOwner.ready;
modOwner.ws.send(JSON.stringify({ type: 'claim-ownership' }));
await wait(150);

// A mod's space-scoped actions are denied (m2 is mod but not owner).
const beforeModBan = m2.events.length;
setLedger(m2, ledgerFor(MOD_SPACE, uid('m2'), 1, { bans: [{ userId: uid('m3'), nameBox: '' }] }));
m2.ws.send(JSON.stringify({ type: 'kick-user', userId: uid('m3'), scope: 'space' }));
await wait(150);
check("a mod's ledger ban / kick-space are silently ignored",
  !m2.events.slice(beforeModBan).some((ev) => ev.type === 'ban-state') &&
  !m3.events.some((ev) => ev.type === 'kicked'));

modOwner.ws.send(JSON.stringify({ type: 'kick-user', userId: uid('m3'), scope: 'room' }));
await wait(200);
check('room-kick target receives kicked scope:room with the bare room id',
  m3.events.some((ev) => ev.type === 'kicked' && ev.scope === 'room' && ev.room === MOD_ROOM));
check('room-kick target gets an empty-peers lobby welcome (space connection survives)',
  m3.events.filter((ev) => ev.type === 'welcome').length === 3 &&
  m3.events.filter((ev) => ev.type === 'welcome')[2].peers.length === 0);
check('room broadcasts peer-left for the kicked member',
  m2.events.some((ev) => ev.type === 'peer-left' && ev.peerId === wm3.selfId));

// (4) Ban: target is closed out, evicted from the roster, and denied on rejoin.
const M3_BAN = { userId: uid('m3'), nameBox: nameBoxOf('ModThree') };
setLedger(modOwner, ledgerFor(MOD_SPACE, uid('mod-owner'), 1, { bans: [M3_BAN] }));
await wait(250);
check('ban target receives kicked scope:space reason:banned, naming the Space',
  m3.events.some((ev) => ev.type === 'kicked' && ev.scope === 'space' && ev.spaceId === MOD_SPACE && ev.reason === 'banned'));
check('ban target socket is closed by the server', m3.ws.readyState === WebSocket.CLOSED || m3.ws.readyState === WebSocket.CLOSING);
check('bystanders receive ban-state listing the banned user',
  m2.events.some((ev) => ev.type === 'ban-state' && ev.bannedUsers?.some((b) => b.userId === uid('m3') && b.nameBox === nameBoxOf('ModThree'))));
check('bystanders receive space-peer-remove for the banned user',
  m2.events.some((ev) => ev.type === 'space-peer-remove' && ev.userId === uid('m3')));

const m3banned = client('ModThreeBanned', { room: null, spaceId: MOD_SPACE, userId: uid('m3') });
const wm3banned = await m3banned.ready;
check('banned userId rejoin -> join-denied banned, naming the owner', wm3banned.type === 'join-denied' && wm3banned.reason === 'banned' && wm3banned.ownerId === uid('mod-owner'));
m3banned.ws.close();

setLedger(modOwner, ledgerFor(MOD_SPACE, uid('mod-owner'), 2));
await wait(150);
check('unban broadcasts ban-state without the user',
  m2.events.some((ev) => ev.type === 'ban-state' && Array.isArray(ev.bannedUsers) && !ev.bannedUsers.some((b) => b.userId === uid('m3'))));

const m3back = client('ModThreeBack', { room: null, spaceId: MOD_SPACE, userId: uid('m3') });
const wm3back = await m3back.ready;
check('unbanned userId can rejoin', wm3back.type === 'welcome');

// (5) Space lock: newcomers denied; recently-present members and the owner get in.
setLedger(modOwner, ledgerFor(MOD_SPACE, uid('mod-owner'), 3, { switches: { locked: true } }));
await wait(150);
check('space-switch-state (locked) broadcast to members',
  m2.events.some((ev) => ev.type === 'space-switch-state' && ev.spaceId === MOD_SPACE && ev.name === 'locked' && ev.on === true));

const newcomer = client('Newcomer', { room: null, spaceId: MOD_SPACE, userId: uid('brand-new') });
const wNewcomer = await newcomer.ready;
check('locked space rejects a brand-new userId -> join-denied space-locked',
  wNewcomer.type === 'join-denied' && wNewcomer.reason === 'space-locked');
newcomer.ws.close();

m3back.ws.close();
await wait(150);
const m3return = client('ModThreeReturn', { room: null, spaceId: MOD_SPACE, userId: uid('m3') });
const wm3return = await m3return.ready;
check('locked space admits a recently-present (<10 min) member', wm3return.type === 'welcome');
check('locked space welcome carries the lock', wm3return.spaceSwitches?.locked === true);
m3return.ws.close();

setLedger(modOwner, ledgerFor(MOD_SPACE, uid('mod-owner'), 4, { switches: { locked: false } }));
await wait(150);

// (6) Transfer of ownership: new owner gains set-banner, old owner loses it.
const m2IsOwner = (ev) => ev.type === 'owner-state' && ev.spaceId === MOD_SPACE && ev.ownerId === uid('m2');
modOwner.ws.send(JSON.stringify({ type: 'transfer-ownership', toUserId: uid('m2'), sig: handOver(MOD_SPACE, 2, uid('m2'), uid('mod-owner')) }));
await wait(150);
check('a transfer signed for another generation is ignored', !m2.events.some(m2IsOwner));
const m2Sig = handOver(MOD_SPACE, 1, uid('m2'), uid('mod-owner'));
modOwner.ws.send(JSON.stringify({ type: 'transfer-ownership', toUserId: uid('m2'), sig: m2Sig }));
await wait(150);
check('the transfer names its signed hand-over',
  m2.events.some((ev) => m2IsOwner(ev) && JSON.stringify(ev.ownerChain) === JSON.stringify([{ gen: 1, ownerId: uid('m2'), sig: m2Sig }])));
check('transfer broadcasts owner-state naming the new owner (both ends)',
  modOwner.events.some(m2IsOwner) && m2.events.some(m2IsOwner));

const beforeOldOwnerBanner = m2.events.length;
modOwner.ws.send(JSON.stringify({ type: 'set-banner', box: VALID_BANNER }));
await wait(150);
check('old owner set-banner is a no-op after the transfer',
  !m2.events.slice(beforeOldOwnerBanner).some((ev) => ev.type === 'banner-state'));

m2.ws.send(JSON.stringify({ type: 'set-banner', box: VALID_BANNER }));
await wait(150);
check('new owner set-banner broadcasts banner-state',
  modOwner.events.some((ev) => ev.type === 'banner-state' && ev.updatedBy === uid('m2')));

m2.ws.close();
m3.ws.close();
modOwner.ws.close();
await wait(100);

// A restarted server seeds the owner its first member holds, and moves on along the newer hand-overs a later one carries.
const CHAIN_SPACE = 'chain-space';
const chainNext = uid('chain-next');
const chainLink = [{ gen: 1, ownerId: chainNext, sig: handOver(CHAIN_SPACE, 1, chainNext, uid('chain-creator')) }];
const stale = client('Stale', { room: null, spaceId: CHAIN_SPACE, userId: uid('chain-stale'), ownerId: uid('chain-creator') });
const wStale = await stale.ready;
const fresh = client('Fresh', { room: null, spaceId: CHAIN_SPACE, userId: uid('chain-fresh'), ownerId: chainNext, ownerChain: chainLink });
const wFresh = await fresh.ready;
await wait(150);
check('a stale first member seeds the owner it holds', wStale.ownerId === uid('chain-creator'));
check('a member holding a newer hand-over moves the owner on, telling the rest',
  wFresh.ownerId === chainNext && stale.events.some((ev) => ev.type === 'owner-state' && ev.ownerId === chainNext && ev.ownerChain?.[0]?.gen === 1));
for (const cl of [stale, fresh]) cl.ws.close();
await wait(100);

// (7) Re-seed: on a fresh space, the owner's ledger a member carries back restores its bans and
// lock (the lock admitting anyone for the roster window); an unsigned seed bans and locks nothing.
const SEED_SPACE = 'seed-space';
const seedOwner = client('SeedOwner', { room: null, spaceId: SEED_SPACE, userId: uid('seed-owner') });
await seedOwner.ready;
seedOwner.ws.send(JSON.stringify({ type: 'claim-ownership' }));
await wait(150);
const seedCarrier = client('SeedCarrier', { room: null, spaceId: SEED_SPACE, userId: uid('seed-carrier') });
await seedCarrier.ready;
seedCarrier.ws.send(JSON.stringify({
  type: 'seed-ledger',
  ledger: ledgerFor(SEED_SPACE, uid('seed-owner'), 1, { bans: [{ userId: uid('seed-banned'), nameBox: nameBoxOf('Banned Guy') }], switches: { locked: true } }),
}));
await wait(150);

const seedBanned = client('SeedBanned', { room: null, spaceId: SEED_SPACE, userId: uid('seed-banned') });
const wSeedBanned = await seedBanned.ready;
check("a member's re-seeded ledger ban denies the banned userId on join, naming the owner", wSeedBanned.type === 'join-denied' && wSeedBanned.reason === 'banned' && wSeedBanned.ownerId === uid('seed-owner'));
seedBanned.ws.close();

const seedNewcomer = client('SeedNewcomer', { room: null, spaceId: SEED_SPACE, userId: uid('seed-new') });
const wSeedNewcomer = await seedNewcomer.ready;
check("a re-seeded ledger's space lock is adopted, and admits a newcomer inside the roster window", wSeedNewcomer.type === 'welcome' && wSeedNewcomer.spaceSwitches?.locked === true);
seedNewcomer.ws.close();
seedCarrier.ws.close();
seedOwner.ws.close();
await wait(100);

const SEED2_SPACE = 'seed-space-2';
const s2Owner = client('Seed2Owner', { room: null, spaceId: SEED2_SPACE, userId: uid('s2-owner') });
await s2Owner.ready;
s2Owner.ws.send(JSON.stringify({ type: 'claim-ownership' }));
await wait(150);
// A 0.10.1 owner's client still sends bans and a lock in its seed.
s2Owner.ws.send(JSON.stringify({
  type: 'seed-moderation',
  bannedUsers: [{ userId: uid('s2-victim'), nameBox: nameBoxOf('Victim') }],
  switches: { locked: true },
  fallbackUrls: [],
}));
await wait(150);
const s2Victim = client('Seed2Victim', { room: null, spaceId: SEED2_SPACE, userId: uid('s2-victim') });
const wS2Victim = await s2Victim.ready;
check("an owner's unsigned seed bans and locks nothing (victim joins fine, no lock)", wS2Victim.type === 'welcome' && wS2Victim.spaceSwitches?.locked !== true);
s2Owner.ws.close();
s2Victim.ws.close();
await wait(100);

// (8) The owner's signed ledger: the owner's write bans and reaches every member, and a ledger the
// owner did not sign is refused even when it is newer. Every fresh welcome says the server takes ledgers.
const LEDGER_SPACE = 'ledger-space';
const OFF = { locked: false, sharedFoldersOff: false, spaceChatOff: false };
const ledgerOf = (rev, bans, by = uid('ledger-owner')) => ({
  gen: 0, rev, hosts: [], bans, switches: OFF,
  sig: signAs(by, ['chickadee/space-ledger/v1', LEDGER_SPACE, 0, rev, [], bans.map((b) => [b.userId, b.nameBox]), Object.entries(OFF)]),
});
const lOwner = client('LedgerOwner', { room: null, spaceId: LEDGER_SPACE, userId: uid('ledger-owner') });
const wLOwner = await lOwner.ready;
check('a fresh welcome says the server takes ledgers, holding none', wLOwner.ledger === null);
lOwner.ws.send(JSON.stringify({ type: 'claim-ownership' }));
await wait(150);
const lMember = client('LedgerMember', { room: null, spaceId: LEDGER_SPACE, userId: uid('ledger-member') });
await lMember.ready;
lOwner.ws.send(JSON.stringify({ type: 'set-ledger', ledger: ledgerOf(1, [{ userId: uid('ledger-banned'), nameBox: nameBoxOf('Banned Gal') }]) }));
await wait(150);
check("the owner's ledger reaches every member", lMember.events.some((ev) => ev.type === 'ledger-state' && ev.ledger.rev === 1));
const lBanned = client('LedgerBanned', { room: null, spaceId: LEDGER_SPACE, userId: uid('ledger-banned') });
const wLBanned = await lBanned.ready;
check('a ledger ban denies the banned userId', wLBanned.type === 'join-denied' && wLBanned.reason === 'banned');
lBanned.ws.close();
lMember.ws.send(JSON.stringify({ type: 'seed-ledger', ledger: ledgerOf(2, [], uid('ledger-member')) }));
await wait(150);
const lLate = client('LedgerLate', { room: null, spaceId: LEDGER_SPACE, userId: uid('ledger-late') });
const wLLate = await lLate.ready;
check('a newer ledger the owner did not sign is refused', wLLate.ledger?.rev === 1 && wLLate.ledger.bans.length === 1);
for (const cl of [lOwner, lMember, lLate]) cl.ws.close();
await wait(100);

// (9) Granted hosts: a member's offer to back up the Space reaches it as a delta; a granted host's
// signed addresses, sent before any join, become the Space's backup list; an ungranted host's are refused.
const HOSTS_SPACE = 'hosts-space';
const HOST_FP = 'h'.repeat(43);
const HOST_URLS = [`wss://198.51.100.9:28080/?fp=${HOST_FP}`];
const hOwner = client('HostsOwner', { room: null, spaceId: HOSTS_SPACE, userId: uid('hosts-owner') });
await hOwner.ready;
hOwner.ws.send(JSON.stringify({ type: 'claim-ownership' }));
await wait(150);
const hBackup = client('HostsBackup', { room: null, spaceId: HOSTS_SPACE, userId: uid('hosts-backup') });
await hBackup.ready;
hBackup.ws.send(JSON.stringify({ type: 'host-state', fp: HOST_FP }));
await wait(150);
check("a member's offer to back up the Space reaches its owner as a delta",
  hOwner.events.some((ev) => ev.type === 'space-peer-host' && ev.userId === uid('hosts-backup') && ev.fp === HOST_FP));
const hostLedger = { gen: 0, rev: 1, hosts: [{ userId: uid('hosts-backup'), fp: HOST_FP }], bans: [], switches: OFF };
hOwner.ws.send(JSON.stringify({ type: 'set-ledger', ledger: { ...hostLedger, sig: signAs(uid('hosts-owner'), ['chickadee/space-ledger/v1', HOSTS_SPACE, 0, 1, [[uid('hosts-backup'), HOST_FP]], [], Object.entries(OFF)]) } }));
await wait(150);
const hAck = await publishHost(HOSTS_SPACE, uid('hosts-backup'), HOST_FP, HOST_URLS);
await wait(150);
check("a granted host's signed addresses are kept and become the backup list",
  hAck.accepted === true && hOwner.events.some((ev) => ev.type === 'space-fallbacks-state' && JSON.stringify(ev.urls) === JSON.stringify(HOST_URLS)));
const strangerAck = await publishHost(HOSTS_SPACE, uid('hosts-stranger'), HOST_FP, HOST_URLS);
check("an ungranted host's addresses are refused", strangerAck.accepted === false);
for (const cl of [hOwner, hBackup]) cl.ws.close();
await wait(100);

// (10) A member moving the room's call to a higher-ranked host tells the room first, and a fresh welcome says the server relays it.
const RH_SPACE = 'rehome-space';
const rhA = client('RehomeA', { spaceId: RH_SPACE });
const wRhA = await rhA.ready;
const rhB = client('RehomeB', { spaceId: RH_SPACE });
await rhB.ready;
check('a fresh welcome says the server relays rehome', wRhA.rehome === true);
rhA.ws.send(JSON.stringify({ type: 'rehome' }));
await wait(150);
check("a member's rehome reaches the rest of its room", rhB.events.some((ev) => ev.type === 'rehome' && ev.from === wRhA.selfId));
for (const cl of [rhA, rhB]) cl.ws.close();
await wait(100);

// (11) A socket that dies unclosed, or that a reconnect replaces, leaves as `dropped`, so the room can carry its links; a clean close leaves plainly.
const DR_SPACE = 'drop-space';
const drA = client('DropA', { spaceId: DR_SPACE });
const wDrA = await drA.ready;
const drB = client('DropB', { spaceId: DR_SPACE });
const wDrB = await drB.ready;
check('a fresh welcome says the server marks a dropped peer-left', wDrA.carry === true);
drB.ws.terminate();
await wait(200);
check('a socket killed without a close tells the room it dropped',
  drA.events.some((ev) => ev.type === 'peer-left' && ev.peerId === wDrB.selfId && ev.dropped === true));
const drB2 = client('DropB', { spaceId: DR_SPACE });
const wDrB2 = await drB2.ready;
const drB3 = client('DropB', { spaceId: DR_SPACE });
await drB3.ready;
await wait(150);
check('a reconnect that replaces a stale socket tells the room that socket dropped',
  drA.events.some((ev) => ev.type === 'peer-left' && ev.peerId === wDrB2.selfId && ev.dropped === true));
drB3.ws.close();
await wait(200);
check('a clean close is a plain leave', drA.events.filter((ev) => ev.type === 'peer-left').at(-1)?.dropped === undefined);
drA.ws.close();
await wait(100);

// Phase 9: Room/space governance; update-rooms is validated server-side
// (owner manages everything; a member holds ONE self-created room), the wire
// spaceId is ignored, and rename-space is owner-gated. Fresh space ids again.
// A room-list write names the revision it was built on: the latest this client heard.
const heardRev = (cl) => {
  for (let i = cl.events.length - 1; i >= 0; i--) {
    const ev = cl.events[i];
    if (ev.type === 'rooms-updated') return ev.rev;
    if (ev.type === 'welcome' && ev.roomsRev !== undefined) return ev.roomsRev;
  }
  return 0;
};
const GOV_SPACE = 'gov-space';
const GOV_ROOMS = [{ id: 'general', box: boxOf('General') }];

const govOwner = client('GovOwner', { room: null, spaceId: GOV_SPACE, userId: uid('gov-owner'), rooms: GOV_ROOMS });
await govOwner.ready;
const govUser = client('GovUser', { room: null, spaceId: GOV_SPACE, userId: uid('gov-user') });
await govUser.ready;

// Unowned space is strict: a member can't touch the seeded room list yet.
const beforeUnowned = govOwner.events.length;
govUser.ws.send(JSON.stringify({ type: 'update-rooms', rev: heardRev(govUser), spaceId: GOV_SPACE, rooms: [{ ...GOV_ROOMS[0], box: boxOf('Hax') }] }));
await wait(150);
check('unowned space: member rename of a seeded room is denied (strict until claimed)',
  !govOwner.events.slice(beforeUnowned).some((ev) => ev.type === 'rooms-updated'));
check('denied update-rooms resyncs the sender with the authoritative list',
  govUser.events.some((ev) => ev.type === 'rooms-updated' && ev.rooms.length === 1 && ev.rooms[0].box === boxOf('General')));

govOwner.ws.send(JSON.stringify({ type: 'claim-ownership' }));
await wait(150);

// Non-owner rename-space is a silent no-op; the owner's goes through. The Space
// id (invite code) never changes; only the name, which Phase 12 covers sticking.
govUser.ws.send(JSON.stringify({ type: 'rename-space', spaceId: GOV_SPACE, box: boxOf('Hax') }));
await wait(150);
check('non-owner rename-space is silently ignored',
  !govOwner.events.some((ev) => ev.type === 'space-renamed'));
govOwner.ws.send(JSON.stringify({ type: 'rename-space', spaceId: GOV_SPACE, box: boxOf('Gov 2') }));
await wait(150);
check('owner rename-space broadcasts space-renamed with the SAME space id',
  govUser.events.some((ev) => ev.type === 'space-renamed' && ev.spaceId === GOV_SPACE && ev.box === boxOf('Gov 2')));
check('Owner (self) receives space-renamed after renaming',
  govOwner.events.some((ev) => ev.type === 'space-renamed' && ev.spaceId === GOV_SPACE && ev.box === boxOf('Gov 2')));

// Member creates their one room; server stamps createdBy (spoof ignored), and
// the wire spaceId is ignored in favor of the connection's space.
govUser.ws.send(JSON.stringify({
  type: 'update-rooms', rev: heardRev(govUser),
  spaceId: 'some-other-space',
  rooms: [...GOV_ROOMS, { id: 'my-room', box: boxOf('My Room'), createdBy: uid('spoofed') }],
}));
await wait(150);
const myRoomAdded = (ev) =>
  ev.type === 'rooms-updated' && ev.spaceId === GOV_SPACE &&
  ev.rooms.some((r) => r.id === 'my-room' && r.createdBy === uid('gov-user'));
check('member add of one room broadcasts, keyed to the CONNECTION space, creator-stamped (spoof ignored)',
  govOwner.events.some(myRoomAdded) && govUser.events.some(myRoomAdded));

// A second created room is denied; renaming their own room is fine; touching
// the seeded room or the whole list stays denied.
const beforeSecond = govOwner.events.length;
govUser.ws.send(JSON.stringify({
  type: 'update-rooms', rev: heardRev(govUser), spaceId: GOV_SPACE,
  rooms: [...GOV_ROOMS, { id: 'my-room', box: boxOf('My Room') }, { id: 'second', box: boxOf('Second') }],
}));
await wait(150);
check('member is limited to ONE created room (second add denied)',
  !govOwner.events.slice(beforeSecond).some((ev) => ev.type === 'rooms-updated'));

govUser.ws.send(JSON.stringify({
  type: 'update-rooms', rev: heardRev(govUser), spaceId: GOV_SPACE,
  rooms: [...GOV_ROOMS, { id: 'my-room', box: boxOf('Renamed Mine') }],
}));
await wait(150);
check('member may rename their own created room',
  govOwner.events.some((ev) => ev.type === 'rooms-updated' && ev.rooms.some((r) => r.id === 'my-room' && r.box === boxOf('Renamed Mine'))));

const beforeWipe = govOwner.events.length;
govUser.ws.send(JSON.stringify({ type: 'update-rooms', rev: heardRev(govUser), spaceId: GOV_SPACE, rooms: [] }));
await wait(150);
check('member cannot remove the seeded room (wipe denied)',
  !govOwner.events.slice(beforeWipe).some((ev) => ev.type === 'rooms-updated'));

// The owner can remove the member's room; the freed quota lets them create again.
govOwner.ws.send(JSON.stringify({ type: 'update-rooms', rev: heardRev(govOwner), spaceId: GOV_SPACE, rooms: GOV_ROOMS }));
await wait(150);
check('owner may remove a member-created room',
  govUser.events.some((ev) => ev.type === 'rooms-updated' && ev.rooms.length === 1 && ev.rooms[0].id === 'general'));
govUser.ws.send(JSON.stringify({
  type: 'update-rooms', rev: heardRev(govUser), spaceId: GOV_SPACE,
  rooms: [...GOV_ROOMS, { id: 'my-room-2', box: boxOf('Mine Again') }],
}));
await wait(150);
check('quota frees after removal: member may create again',
  govOwner.events.some((ev) => ev.type === 'rooms-updated' && ev.rooms.some((r) => r.id === 'my-room-2' && r.createdBy === uid('gov-user'))));

// User limit: saved on the room, governed like its name, enforced for everyone.
const MINE_AGAIN = { id: 'my-room-2', box: boxOf('Mine Again') };
govOwner.ws.send(JSON.stringify({ type: 'update-rooms', rev: heardRev(govOwner), spaceId: GOV_SPACE, rooms: [{ ...GOV_ROOMS[0], userLimit: 2 }, MINE_AGAIN] }));
await wait(150);
check('owner sets a user limit and rooms-updated carries it',
  govUser.events.some((ev) => ev.type === 'rooms-updated' && ev.rooms.some((r) => r.id === 'general' && r.userLimit === 2)));

const beforeLimitHack = govOwner.events.length;
govUser.ws.send(JSON.stringify({ type: 'update-rooms', rev: heardRev(govUser), spaceId: GOV_SPACE, rooms: [{ ...GOV_ROOMS[0], userLimit: 7 }, MINE_AGAIN] }));
await wait(150);
check("member cannot change the user limit of a room they don't manage",
  !govOwner.events.slice(beforeLimitHack).some((ev) => ev.type === 'rooms-updated'));

const lim1 = client('LimitOne', { room: 'general', spaceId: GOV_SPACE, userId: uid('lim1') });
await lim1.ready;
const lim2 = client('LimitTwo', { room: 'general', spaceId: GOV_SPACE, userId: uid('lim2') });
await lim2.ready;
const lim3 = client('LimitThree', { room: null, spaceId: GOV_SPACE, userId: uid('lim3') });
await lim3.ready;
lim3.ws.send(JSON.stringify({ type: 'join-room', room: 'general' }));
await wait(150);
check('a room at its user limit refuses the next person with room-full, connection kept',
  lim3.events.some((ev) => ev.type === 'kicked' && ev.scope === 'room' && ev.room === 'general' && ev.reason === 'room-full') &&
  lim3.ws.readyState === WebSocket.OPEN);
const lastLim3 = govOwner.events
  .flatMap((ev) => ev.type === 'space-peer-update' ? [ev.presence] : ev.type === 'space-peer-room' ? [ev] : [])
  .filter((ev) => (ev.peer?.userId ?? ev.userId) === uid('lim3')).at(-1);
check('a refused person never shows as being in that room', lastLim3?.roomId === null);

// Room features: saved on the room like the user limit, and enforced for everyone
// inside, the owner included.
const LIMITED = { ...GOV_ROOMS[0], userLimit: 2 };
const chatCount = (c, reaction) => c.events.filter((ev) => ev.type === 'chat' && Boolean(ev.reaction) === reaction).length;
const sendAll = (c) => {
  c.ws.send(JSON.stringify({ type: 'chat', mid: 'sa:1', box: BOX }));
  c.ws.send(JSON.stringify({ type: 'chat', mid: 'sa:2', box: BOX, reaction: true }));
  c.ws.send(sbTrigger());
};

const beforeAllOff = [chatCount(lim2, false), chatCount(lim2, true), sbCount(lim2)];
govOwner.ws.send(JSON.stringify({
  type: 'update-rooms', rev: heardRev(govOwner), spaceId: GOV_SPACE,
  rooms: [{ ...LIMITED, featuresOff: ['reactions', 'soundboard', 'chat', 'camera'] }, MINE_AGAIN],
}));
await wait(150);
check('owner switches room features off; rooms-updated carries them known-only, in one order',
  govUser.events.some((ev) => ev.type === 'rooms-updated' &&
    ev.rooms.some((r) => r.id === 'general' && JSON.stringify(r.featuresOff) === '["soundboard","chat","reactions"]')));
sendAll(lim1);
await wait(150);
check('with every feature off, messages, reactions and triggers are all dropped',
  JSON.stringify([chatCount(lim2, false), chatCount(lim2, true), sbCount(lim2)]) === JSON.stringify(beforeAllOff));

const beforeChatOnly = [chatCount(lim2, false), chatCount(lim2, true), sbCount(lim2)];
govOwner.ws.send(JSON.stringify({ type: 'update-rooms', rev: heardRev(govOwner), spaceId: GOV_SPACE, rooms: [{ ...LIMITED, featuresOff: ['chat'] }, MINE_AGAIN] }));
await wait(150);
sendAll(lim1);
await wait(150);
check('with only chat off, a message is dropped while a reaction and a trigger still go through',
  JSON.stringify([chatCount(lim2, false), chatCount(lim2, true), sbCount(lim2)]) ===
  JSON.stringify([beforeChatOnly[0], beforeChatOnly[1] + 1, beforeChatOnly[2] + 1]));

const beforeFeatureHack = govOwner.events.length;
govUser.ws.send(JSON.stringify({ type: 'update-rooms', rev: heardRev(govUser), spaceId: GOV_SPACE, rooms: [LIMITED, MINE_AGAIN] }));
await wait(150);
check("member cannot switch the features of a room they don't manage",
  !govOwner.events.slice(beforeFeatureHack).some((ev) => ev.type === 'rooms-updated'));

// Deleting an occupied room moves the people inside out, rather than leaving
// them in a room nobody's list shows any more.
const lim1WelcomesBefore = lim1.events.filter((ev) => ev.type === 'welcome').length;
govOwner.ws.send(JSON.stringify({ type: 'update-rooms', rev: heardRev(govOwner), spaceId: GOV_SPACE, rooms: [MINE_AGAIN] }));
await wait(200);
const lim1Welcomes = lim1.events.filter((ev) => ev.type === 'welcome');
check('deleting an occupied room sends its occupants kicked room-deleted and a lobby welcome',
  lim1.events.some((ev) => ev.type === 'kicked' && ev.scope === 'room' && ev.room === 'general' && ev.reason === 'room-deleted') &&
  lim1Welcomes.length === lim1WelcomesBefore + 1 && lim1Welcomes.at(-1).peers.length === 0);
lim1.ws.close();
lim2.ws.close();
lim3.ws.close();

// Two writes built on the same list: a newcomer's new room lands, and the owner's edit built before it is
// refused and resynced, rather than deleting the room.
const govOther = client('GovOther', { room: null, spaceId: GOV_SPACE, userId: uid('gov-other') });
await govOther.ready;
const crossedRev = heardRev(govOther);
govOther.ws.send(JSON.stringify({ type: 'update-rooms', spaceId: GOV_SPACE, rev: crossedRev, rooms: [MINE_AGAIN, { id: 'gov-new', box: boxOf('New') }] }));
await wait(150);
const ownerBeforeCrossed = govOwner.events.length;
const otherBeforeCrossed = govOther.events.length;
govOwner.ws.send(JSON.stringify({ type: 'update-rooms', spaceId: GOV_SPACE, rev: crossedRev, rooms: [{ ...MINE_AGAIN, userLimit: 3 }] }));
await wait(150);
check('a room-list write built on an older revision is refused and its writer resynced, keeping the newer room',
  govOwner.events.slice(ownerBeforeCrossed).some((ev) => ev.type === 'rooms-updated' && ev.rev === crossedRev + 1 && ev.rooms.some((r) => r.id === 'gov-new')) &&
  !govOther.events.slice(otherBeforeCrossed).some((ev) => ev.type === 'rooms-updated'));
govOther.ws.close();

govOwner.ws.close();
govUser.ws.close();

// The room list is sticky like the name: it carries saved room settings, so a
// joiner's stale local copy must not re-seed it once the Space has emptied.
await wait(150);
const govBack = client('GovBack', { room: null, spaceId: GOV_SPACE, userId: uid('gov-back'), rooms: GOV_ROOMS });
const wGovBack = await govBack.ready;
check("the server keeps an emptied Space's room list over a joiner's stale copy",
  wGovBack.rooms.map((r) => r.id).join() === 'my-room-2,gov-new' && wGovBack.rooms[0].createdBy === uid('gov-user'));
govBack.ws.close();
await wait(100);

// Phase 10: the identity proof. A userId is a public key and every join signs its socket's challenge
// with the host it dialed, so a join seen by one server proves nothing on another socket or host,
// and a refused one disturbs nobody.
const ID_SPACE = 'identity-space';
const ID_ROOM = 'identity-room';
const idClient = (name, proof) => client(name, { room: ID_ROOM, spaceId: ID_SPACE, userId: uid('IdOwner'), proof });

const idOwner = client('IdOwner', { room: ID_ROOM, spaceId: ID_SPACE });
const wIdOwner = await idOwner.ready;
check('a join that signs its challenge is admitted', wIdOwner.type === 'welcome');

const deniedAs = async (label, cl) => {
  const w = await cl.ready;
  check(label, w.type === 'join-denied' && w.reason === 'identity-conflict');
  cl.ws.close();
};
await deniedAs('a proof replayed from another socket is denied', idClient('Replayed', () => proofOf(uid('IdOwner'), 'n'.repeat(43), ID_SPACE)));
await deniedAs('a proof signed for another host is denied', idClient('Relayed', (nonce) => proofOf(uid('IdOwner'), nonce, ID_SPACE, 'other.example')));
await deniedAs("a proof signed by someone else's key is denied", idClient('Forged', (nonce) => proofOf(uid('Forger'), nonce, ID_SPACE)));
await deniedAs('a join with no proof is denied', idClient('Unproven', () => ''));
await deniedAs('a userId that is not a key is denied', client('NotAKey', { room: ID_ROOM, spaceId: ID_SPACE, userId: 'not-a-key-userid', proof: () => 'p'.repeat(86) }));
check('a denied join leaves the real user connected',
  !idOwner.events.some((ev) => ev.type === 'peer-left' && ev.peerId === wIdOwner.selfId) &&
  idOwner.ws.readyState === WebSocket.OPEN);

// A genuine reconnect still works: the same key signs the new socket's challenge.
idOwner.ws.close();
await wait(150);
const idOwnerAgain = client('IdOwner', { room: ID_ROOM, spaceId: ID_SPACE });
check('the real user rejoins by signing again', (await idOwnerAgain.ready).type === 'welcome');
idOwnerAgain.ws.close();
await wait(100);


// Phase 11: Space backup signaling servers, owner-managed, space-wide, and
// mirrored to every member (the list can't be fetched from the server it exists
// to replace, so it must already be on each client's disk). Sticky like
// spaceOwners/spaceBans, so this too assumes a freshly-started server.
const FB_SPACE = 'fallback-space';
const FB_ROOM = 'fallback-room';

const fbOwner = client('FbOwner', { room: FB_ROOM, spaceId: FB_SPACE, userId: uid('fb-owner') });
const wFbOwner = await fbOwner.ready;
// Ownership is an explicit first-claim-wins claim, not implied by joining first.
fbOwner.ws.send(JSON.stringify({ type: 'claim-ownership' }));
await wait(150);
check('fallback space: first joiner welcomes with no backup list',
  wFbOwner.type === 'welcome' && !('fallbackSignalingUrls' in wFbOwner));

const fbMember = client('FbMember', { room: FB_ROOM, spaceId: FB_SPACE, userId: uid('fb-member') });
await fbMember.ready;
await wait(100);

// A non-owner cannot set the list (silent no-op, like every other mod action).
const beforeMemberSet = fbMember.events.length;
fbMember.ws.send(JSON.stringify({ type: 'set-space-fallbacks', urls: ['ws://member-controlled:9999'] }));
await wait(150);
check('a non-owner cannot set the Space backup servers',
  !fbMember.events.slice(beforeMemberSet).some((ev) => ev.type === 'space-fallbacks-state'));

// The owner can, and it reaches every member (including the owner's own client).
fbOwner.ws.send(JSON.stringify({ type: 'set-space-fallbacks', urls: ['wss://backup-one.example.com', 'lan.example.com:8080'] }));
await wait(150);
const ownerEcho = fbOwner.events.filter((ev) => ev.type === 'space-fallbacks-state').pop();
const memberEcho = fbMember.events.filter((ev) => ev.type === 'space-fallbacks-state').pop();
check('the owner sets the backup list and it is broadcast space-wide, normalized and in order',
  !!ownerEcho && !!memberEcho &&
  JSON.stringify(memberEcho.urls) === JSON.stringify(['wss://backup-one.example.com', 'ws://lan.example.com:8080']) &&
  JSON.stringify(ownerEcho.urls) === JSON.stringify(memberEcho.urls));

// Non-WebSocket schemes are refused: these URLs are handed to every member's
// WebSocket constructor, so the sanitizer is the real gate.
fbOwner.ws.send(JSON.stringify({ type: 'set-space-fallbacks', urls: ['http://evil.example.com', 'wss://kept.example.com'] }));
await wait(150);
const filtered = fbMember.events.filter((ev) => ev.type === 'space-fallbacks-state').pop();
check('non-WebSocket schemes are stripped from a backup list',
  !!filtered && JSON.stringify(filtered.urls) === JSON.stringify(['wss://kept.example.com']));

// Re-sending the same list is a no-op rather than a fresh space-wide fan-out.
const beforeIdempotent = fbMember.events.length;
fbOwner.ws.send(JSON.stringify({ type: 'set-space-fallbacks', urls: ['wss://kept.example.com'] }));
await wait(150);
check('re-sending an unchanged backup list does not re-broadcast',
  !fbMember.events.slice(beforeIdempotent).some((ev) => ev.type === 'space-fallbacks-state'));

// A mid-joiner learns the list from welcome, not from a broadcast it missed.
const fbLate = client('FbLate', { room: FB_ROOM, spaceId: FB_SPACE, userId: uid('fb-late') });
const wFbLate = await fbLate.ready;
check('a mid-joiner receives the current backup list in welcome',
  JSON.stringify(wFbLate.fallbackSignalingUrls) === JSON.stringify(['wss://kept.example.com']));

// The list is space-scoped: an unrelated space is unaffected.
const fbOther = client('FbOther', { room: FB_ROOM, spaceId: 'fallback-other-space', userId: uid('fb-other') });
const wFbOther = await fbOther.ready;
check('backup lists are scoped per space',
  !('fallbackSignalingUrls' in wFbOther));

// Owner seed restores the list after a restart wiped it (apply-if-absent).
const seedSpace = 'fallback-seed-space';
const fbSeedOwner = client('FbSeedOwner', { room: FB_ROOM, spaceId: seedSpace, userId: uid('fb-seed') });
await fbSeedOwner.ready;
fbSeedOwner.ws.send(JSON.stringify({ type: 'claim-ownership' }));
await wait(150);
fbSeedOwner.ws.send(JSON.stringify({ type: 'seed-moderation', fallbackUrls: ['wss://seeded.example.com'] }));
await wait(150);
const fbSeedWatcher = client('FbSeedWatcher', { room: FB_ROOM, spaceId: seedSpace, userId: uid('fb-seed-watch') });
const wFbSeedWatcher = await fbSeedWatcher.ready;
check("the owner's seed restores a backup list the server had no record of",
  JSON.stringify(wFbSeedWatcher.fallbackSignalingUrls) === JSON.stringify(['wss://seeded.example.com']));

for (const cl of [fbOwner, fbMember, fbLate, fbOther, fbSeedOwner, fbSeedWatcher]) cl.ws.close();
await wait(100);

// Phase 12: Space name stickiness; the reported bug was that a rename reached
// only the sockets open at that instant, so anyone offline at the time kept the
// old name forever. The record + welcome field is the re-sync path.
console.log('\n--- space name ---');
const NAME_SPACE = 'name-space';
const NAME_ROOM = 'general';

const nameOwner = client('NameOwner', { room: NAME_ROOM, spaceId: NAME_SPACE, userId: uid('name-owner') });
const wNameOwner = await nameOwner.ready;
check('a space with no name record omits spaceNameBox entirely (omit means keep)',
  !('spaceNameBox' in wNameOwner));
nameOwner.ws.send(JSON.stringify({ type: 'claim-ownership' }));
await wait(150);

// The member is present for the join, then goes offline BEFORE the rename:
// exactly the case that used to strand them on the old name.
const nameMember = client('NameMember', { room: NAME_ROOM, spaceId: NAME_SPACE, userId: uid('name-member') });
await nameMember.ready;
await wait(100);
nameMember.ws.close();
await wait(200);

nameOwner.ws.send(JSON.stringify({ type: 'rename-space', spaceId: NAME_SPACE, box: boxOf('Renamed While Away') }));
await wait(150);

const nameMemberBack = client('NameMember', { room: NAME_ROOM, spaceId: NAME_SPACE, userId: uid('name-member') });
const wNameBack = await nameMemberBack.ready;
check('a member offline at the rename gets the new name from their next welcome',
  wNameBack.spaceNameBox === boxOf('Renamed While Away'));

const nameNewcomer = client('NameNewcomer', { room: NAME_ROOM, spaceId: NAME_SPACE, userId: uid('name-newcomer') });
const wNameNewcomer = await nameNewcomer.ready;
check('a newcomer joining by invite code gets the current name, not the code slug',
  wNameNewcomer.spaceNameBox === boxOf('Renamed While Away'));

// A non-owner rename is already known to broadcast nothing; it must not reach
// the record either, or the next joiner would pick it up anyway.
nameNewcomer.ws.send(JSON.stringify({ type: 'rename-space', spaceId: NAME_SPACE, box: boxOf('Hax') }));
await wait(150);
const nameProbe = client('NameProbe', { room: NAME_ROOM, spaceId: NAME_SPACE, userId: uid('name-probe') });
const wNameProbe = await nameProbe.ready;
check('a non-owner rename never reaches the stored name', wNameProbe.spaceNameBox === boxOf('Renamed While Away'));

check('the name is scoped per space', !('spaceNameBox' in (await client('NameOther', {
  room: NAME_ROOM, spaceId: 'name-other-space', userId: uid('name-other'),
}).ready)));

// Owner seed restores a name the server has no record of (the restart case).
const nameSeedSpace = 'name-seed-space';
const nameSeedOwner = client('NameSeedOwner', { room: NAME_ROOM, spaceId: nameSeedSpace, userId: uid('name-seed') });
await nameSeedOwner.ready;
nameSeedOwner.ws.send(JSON.stringify({ type: 'claim-ownership' }));
await wait(150);
nameSeedOwner.ws.send(JSON.stringify({ type: 'seed-moderation', spaceNameBox: boxOf('Seeded Name') }));
await wait(150);
const nameSeedWatcher = client('NameSeedWatcher', { room: NAME_ROOM, spaceId: nameSeedSpace, userId: uid('name-seed-watch') });
const wNameSeedWatcher = await nameSeedWatcher.ready;
check("the owner's seed restores a name the server had no record of",
  wNameSeedWatcher.spaceNameBox === boxOf('Seeded Name'));
check('the seed announces the name it restored as space-renamed',
  nameSeedOwner.events.some((ev) => ev.type === 'space-renamed' && ev.box === boxOf('Seeded Name')));

// Apply-if-absent: a later seed carrying a stale name must not undo a rename.
nameSeedOwner.ws.send(JSON.stringify({ type: 'rename-space', spaceId: nameSeedSpace, box: boxOf('Renamed After Seed') }));
await wait(150);
nameSeedOwner.ws.send(JSON.stringify({ type: 'seed-moderation', spaceNameBox: boxOf('Seeded Name') }));
await wait(150);
const nameSeedLate = client('NameSeedLate', { room: NAME_ROOM, spaceId: nameSeedSpace, userId: uid('name-seed-late') });
const wNameSeedLate = await nameSeedLate.ready;
check('a stale seed cannot undo a rename the server already recorded',
  wNameSeedLate.spaceNameBox === boxOf('Renamed After Seed'));

for (const cl of [nameOwner, nameMemberBack, nameNewcomer, nameProbe, nameSeedOwner, nameSeedWatcher, nameSeedLate]) cl.ws.close();
await wait(100);

// Shared folder: its own directed, space-scoped pull family, the trusted-viewer
// notice that never touches presence, the Everyone-mode delta, and the owner's
// switch that silences all of it.
const FOLDER_SPACE = 'folder-space';
const folderHost = client('FolderHost', { room: 'folder-a', spaceId: FOLDER_SPACE, userId: uid('folder-host') });
const wFolderHost = await folderHost.ready;
const folderViewer = client('FolderViewer', { room: 'folder-b', spaceId: FOLDER_SPACE, userId: uid('folder-viewer') });
const wFolderViewer = await folderViewer.ready;
const folderOutsider = client('FolderOutsider', { room: 'folder-a', spaceId: 'folder-other-space', userId: uid('folder-out') });
await folderOutsider.ready;

// The request is a sealed box like a signal: the server relays it by shape and never sees what it asks for.
const FOLDER_BOX = Buffer.from('sealed shared-folder request....').toString('base64');
const folderRequest = (from, requestId, box = FOLDER_BOX) =>
  from.ws.send(JSON.stringify({ type: 'shared-folder-fetch-request', to: wFolderHost.selfId, requestId, box }));
folderRequest(folderViewer, 'dl-1');
folderViewer.ws.send(JSON.stringify({ type: 'shared-folder-fetch-request', to: wFolderHost.selfId, requestId: 'dl-named', files: [{ path: 'Mods/a.txt', size: 3 }] }));
folderRequest(folderOutsider, 'cat-x');
await wait(200);
const hostRequests = () => folderHost.events.filter((ev) => ev.type === 'shared-folder-fetch-request');
check('shared-folder request relayed cross-room, from stamped, box intact',
  hostRequests().some((ev) => ev.requestId === 'dl-1' && ev.from === wFolderViewer.selfId && ev.box === FOLDER_BOX));
check('a request naming its files in the clear is dropped', !hostRequests().some((ev) => ev.requestId === 'dl-named'));
check('shared-folder requests never cross Spaces', !hostRequests().some((ev) => ev.requestId === 'cat-x'));

folderHost.ws.send(JSON.stringify({ type: 'shared-folder-notice', to: wFolderViewer.selfId, shared: true }));
await wait(150);
check('a trusted-viewer notice reaches its target, from stamped',
  folderViewer.events.some((ev) => ev.type === 'shared-folder-notice' && ev.from === wFolderHost.selfId && ev.shared === true));

folderHost.ws.send(JSON.stringify({ type: 'shared-folder-state', shared: true }));
await wait(150);
check('Everyone mode reaches the Space as a delta, with no full presence fan-out',
  folderViewer.events.some((ev) => ev.type === 'space-peer-shared-folder' && ev.userId === uid('folder-host') && ev.shared === true) &&
  !folderViewer.events.some((ev) => ev.type === 'space-peer-update' && ev.presence.peer.sharedFolder === true));
const folderLate = client('FolderLate', { room: 'folder-b', spaceId: FOLDER_SPACE, userId: uid('folder-late') });
await folderLate.ready;
await wait(100);
check('a later joiner sees the flag in its presence snapshot',
  folderLate.events.some((ev) => ev.type === 'space-presence' &&
    ev.presence.some((entry) => entry.peer.userId === uid('folder-host') && entry.peer.sharedFolder === true)));

setLedger(folderViewer, ledgerFor(FOLDER_SPACE, uid('folder-viewer'), 1, { switches: { sharedFoldersOff: true } }));
await wait(150);
check('a non-owner (even a room moderator) cannot switch shared folders off',
  !folderHost.events.some((ev) => ev.type === 'space-switch-state'));
folderHost.ws.send(JSON.stringify({ type: 'claim-ownership' }));
await wait(150);
setLedger(folderHost, ledgerFor(FOLDER_SPACE, uid('folder-host'), 1, { switches: { sharedFoldersOff: true } }));
await wait(150);
check("the owner's switch is broadcast space-wide",
  folderViewer.events.some((ev) => ev.type === 'space-switch-state' && ev.spaceId === FOLDER_SPACE && ev.name === 'sharedFoldersOff' && ev.on === true));
const requestsBeforeOff = hostRequests().length;
folderRequest(folderViewer, 'cat-off');
folderHost.ws.send(JSON.stringify({ type: 'shared-folder-notice', to: wFolderViewer.selfId, shared: false }));
await wait(150);
check('nothing shared-folder is relayed while the switch is off',
  hostRequests().length === requestsBeforeOff &&
  !folderViewer.events.some((ev) => ev.type === 'shared-folder-notice' && ev.shared === false));
const folderMid = client('FolderMid', { room: 'folder-b', spaceId: FOLDER_SPACE, userId: uid('folder-mid') });
const wFolderMid = await folderMid.ready;
check('a mid-joiner learns the switch from welcome', wFolderMid.spaceSwitches?.sharedFoldersOff === true);

for (const cl of [folderHost, folderViewer, folderOutsider, folderLate, folderMid]) cl.ws.close();
await wait(100);

// Space chat and the catch-up buffers: a Space line reaches every room and the
// lobby, a room line only its room, and a later joiner's welcome replays both
// (lines only, never reactions).
const CHAT_SPACE = 'chat-space';
const chatIn = client('ChatIn', { room: 'chat-a', spaceId: CHAT_SPACE, userId: uid('chat-in') });
await chatIn.ready;
const chatOther = client('ChatOther', { room: 'chat-b', spaceId: CHAT_SPACE, userId: uid('chat-other') });
await chatOther.ready;
const chatLobby = client('ChatLobby', { room: null, spaceId: CHAT_SPACE, userId: uid('chat-lobby') });
await chatLobby.ready;
chatLobby.ws.send(JSON.stringify({ type: 'chat', box: BOX, mid: 'cl:1', scope: 'space' }));
chatIn.ws.send(JSON.stringify({ type: 'chat', box: BOX, mid: 'ci:1' }));
chatIn.ws.send(JSON.stringify({ type: 'chat', mid: 'ci:r', box: BOX, reaction: true }));
await wait(200);
const sawSpaceLine = (cl) => cl.events.some((ev) => ev.type === 'chat' && ev.mid === 'cl:1' && ev.box === BOX && ev.scope === 'space');
check('a Space line from the lobby reaches members in every room', sawSpaceLine(chatIn) && sawSpaceLine(chatOther));
check('a room line stays in its room', !chatOther.events.some((ev) => ev.type === 'chat' && ev.mid === 'ci:1') &&
  !chatLobby.events.some((ev) => ev.type === 'chat' && ev.mid === 'ci:1'));
const chatLate = client('ChatLate', { room: 'chat-a', spaceId: CHAT_SPACE, userId: uid('chat-late') });
const wChatLate = await chatLate.ready;
check('a late joiner is replayed the Space chat', wChatLate.recentSpaceChat?.map((l) => l.mid).join() === 'cl:1' &&
  wChatLate.recentSpaceChat[0].nameBox === nameBoxOf('ChatLobby'));
check('a replayed line is its box byte-for-byte', wChatLate.recentSpaceChat[0].box === BOX &&
  wChatLate.recentSpaceChat[0].text === undefined && wChatLate.recentRoomChat[0].box === BOX);
check('a late joiner is replayed its room chat, without reactions', wChatLate.recentRoomChat?.map((l) => l.mid).join() === 'ci:1');
// An edit re-sends a line's mid: the buffer swaps its sender's box in place, and one naming another user's line is relayed unbuffered.
const EDITED = 'E'.repeat(BOX.length);
chatIn.ws.send(JSON.stringify({ type: 'chat', box: EDITED, mid: 'ci:1', edit: true }));
chatLate.ws.send(JSON.stringify({ type: 'chat', box: BOX, mid: 'ci:1', edit: true }));
chatLobby.ws.send(JSON.stringify({ type: 'chat', box: EDITED, mid: 'cl:1', scope: 'space', edit: true }));
await wait(200);
const edits = (cl) => cl.events.filter((ev) => ev.type === 'chat' && ev.edit === true);
check('an edit is relayed flagged, with its new box', edits(chatLate).some((ev) => ev.mid === 'ci:1' && ev.box === EDITED) &&
  edits(chatOther).some((ev) => ev.mid === 'cl:1' && ev.box === EDITED && ev.scope === 'space'));
check("an edit of someone else's line is relayed stamped with its sender, for receivers to refuse", edits(chatIn).some((ev) => ev.mid === 'ci:1' && ev.userId === uid('chat-late')));
chatOther.ws.send(JSON.stringify({ type: 'join-room', room: 'chat-a' }));
await wait(200);
const switchWelcome = chatOther.events.filter((ev) => ev.type === 'welcome').at(-1);
check('a room switch replays the new room chat only', switchWelcome?.recentRoomChat?.map((l) => l.mid).join() === 'ci:1' &&
  switchWelcome.recentSpaceChat === undefined);
check("the replay carries the author's edited box in the line's place, untouched by another user's edit", switchWelcome?.recentRoomChat?.[0]?.box === EDITED);

for (const cl of [chatIn, chatOther, chatLobby, chatLate]) cl.ws.close();
await wait(100);

// Whispers: delivered by userId to the named members in any room or the lobby,
// never to anyone else, the sender included, and stamped like chat.
const WHISPER_SPACE = 'whisper-space';
const wSender = client('WSender', { room: 'w-a', spaceId: WHISPER_SPACE, userId: uid('w-sender') });
const wSenderWelcome = await wSender.ready;
const wTarget = client('WTarget', { room: 'w-b', spaceId: WHISPER_SPACE, userId: uid('w-target') });
const wTargetWelcome = await wTarget.ready;
const wLobby = client('WLobby', { room: null, spaceId: WHISPER_SPACE, userId: uid('w-lobby') });
const wLobbyWelcome = await wLobby.ready;
const wBystander = client('WBystander', { room: 'w-a', spaceId: WHISPER_SPACE, userId: uid('w-bystander') });
await wBystander.ready;
// A whisper is a sealed box plus the message key wrapped per recipient session; the server relays the box
// and each session's own wrapped key, unread.
const WRAPPED = Buffer.alloc(60, 9).toString('base64');
const W_KEYS = { [wTargetWelcome.selfId]: WRAPPED, [wLobbyWelcome.selfId]: WRAPPED, 'session-elsewhere': WRAPPED };
wSender.ws.send(JSON.stringify({ type: 'whisper', to: [uid('w-target'), uid('w-lobby'), uid('w-gone')], mid: 'w:1', box: BOX, keys: W_KEYS, text: 'leaked' }));
wSender.ws.send(JSON.stringify({ type: 'whisper', to: [uid('w-sender')], mid: 'w:2', box: BOX, keys: W_KEYS }));
wSender.ws.send(JSON.stringify({ type: 'whisper', to: [uid('w-target')], mid: 'w:3', text: 'plain' }));
wSender.ws.send(JSON.stringify({ type: 'whisper', to: [uid('w-target')], box: BOX, keys: W_KEYS }));
await wait(200);
const whispers = (cl) => cl.events.filter((ev) => ev.type === 'whisper');
const gotW1 = (cl, selfId) => whispers(cl).some((ev) => ev.mid === 'w:1' && ev.from === wSenderWelcome.selfId && ev.userId === uid('w-sender') &&
  ev.box === BOX && JSON.stringify(ev.keys) === JSON.stringify({ [selfId]: WRAPPED }) && ev.text === undefined &&
  ev.to.join() === [uid('w-target'), uid('w-lobby'), uid('w-gone')].join());
check('a whisper reaches each named member, in another room and in the lobby, stamped, with its full group and only its own key',
  gotW1(wTarget, wTargetWelcome.selfId) && gotW1(wLobby, wLobbyWelcome.selfId));
check("a whisper reaches nobody it doesn't name, not even the sender's room", whispers(wBystander).length === 0 && whispers(wSender).length === 0);
check('a whisper without a box, keys or mid is dropped', whispers(wTarget).length === 1);
check('a whisper to yourself reaches nobody', ![wTarget, wLobby, wBystander, wSender].some((cl) => whispers(cl).some((ev) => ev.mid === 'w:2')));
wSender.ws.send(JSON.stringify({ type: 'whisper', to: [uid('w-target')], mid: 'w:1', box: BOX, keys: W_KEYS, edit: true }));
await wait(150);
check('a whisper edit is relayed flagged', whispers(wTarget).some((ev) => ev.mid === 'w:1' && ev.edit === true));
const W_PUBLISHED = `${Buffer.alloc(32, 1).toString('base64')}.${Buffer.alloc(32, 2).toString('base64')}.${Buffer.alloc(64, 3).toString('base64url')}`;
wTarget.ws.send(JSON.stringify({ type: 'whisper-state', off: true, key: W_PUBLISHED }));
await wait(150);
check('switching whispers off reaches the Space as a delta',
  wLobby.events.some((ev) => ev.type === 'space-peer-whispers' && ev.userId === uid('w-target') && ev.off === true && ev.key === W_PUBLISHED));

for (const cl of [wSender, wTarget, wLobby, wBystander]) cl.ws.close();
await wait(100);

// Rolls: the client seals the seed and dice under its own mid, the server only adds a
// nonce, the sender gets its own roll back, a late joiner is replayed it, a whisper roll
// reaches its recipients with their own key alone, a roll cannot be edited, and a burst
// past three is dropped.
const ROLL_SPACE = 'roll-space';
const SPEC = { count: 2, sides: 6, modifier: 3 };
const ROLL_WRAP = Buffer.alloc(60, 7).toString('base64');
const NONCE_RE = /^[A-Za-z0-9+/]{22}==$/;
const rAda = client('RAda', { room: 'r-a', spaceId: ROLL_SPACE, userId: uid('r-ada') });
const wRAda = await rAda.ready;
const rBob = client('RBob', { room: 'r-a', spaceId: ROLL_SPACE, userId: uid('r-bob') });
await rBob.ready;
const rCy = client('RCy', { room: null, spaceId: ROLL_SPACE, userId: uid('r-cy') });
const wRCy = await rCy.ready;
check('a fresh-join welcome says rolls are sealed', wRAda.sealedRolls === true);
check('a fresh-join welcome offers the server source', typeof wRAda.sourceUrl === 'string' && wRAda.sourceUrl.startsWith('https://'));
const rolls = (cl) => cl.events.filter((ev) => ev.type === 'roll');
rAda.ws.send(JSON.stringify({ type: 'roll', mid: 'roll:1', box: BOX, spec: SPEC, values: [6, 6], replyTo: 'x:1' }));
await wait(200);
const [adaRoll] = rolls(rAda);
check('the room and the sender get the same sealed roll, with a server nonce and no dice',
  adaRoll?.mid === 'roll:1' && adaRoll.box === BOX && NONCE_RE.test(adaRoll.nonce ?? '') && adaRoll.room === 'r-a' &&
  adaRoll.roll === undefined && adaRoll.values === undefined && adaRoll.spec === undefined && adaRoll.replyTo === undefined &&
  JSON.stringify(rolls(rBob)) === JSON.stringify([adaRoll]) && rolls(rCy).length === 0);
const rLate = client('RLate', { room: 'r-a', spaceId: ROLL_SPACE, userId: uid('r-late') });
const wRLate = await rLate.ready;
check('a late joiner is replayed the roll as a box and a nonce',
  wRLate.recentRoomChat?.length === 1 && wRLate.recentRoomChat[0].mid === 'roll:1' &&
  wRLate.recentRoomChat[0].box === BOX && wRLate.recentRoomChat[0].nonce === adaRoll?.nonce && wRLate.recentRoomChat[0].roll === undefined);
rAda.ws.send(JSON.stringify({ type: 'chat', box: BOX, mid: 'roll:1', edit: true }));
rBob.ws.send(JSON.stringify({ type: 'roll', spec: SPEC }));
rBob.ws.send(JSON.stringify({ type: 'roll', mid: 'roll:2', box: BOX, to: [uid('r-cy')], keys: { [wRCy.selfId]: ROLL_WRAP, [wRLate.selfId]: ROLL_WRAP } }));
await wait(200);
check('an edit naming a roll is not relayed', !rBob.events.some((ev) => ev.type === 'chat' && ev.edit === true));
check('the old plaintext roll shape is dropped', rolls(rBob).every((ev) => ev.mid === 'roll:1' || ev.mid === 'roll:2'));
const [bobWhisper] = rolls(rCy);
const bobEcho = rolls(rBob).find((ev) => ev.mid === 'roll:2');
check('a whisper roll reaches the named member with its own key and the sender with none, and nobody else',
  bobWhisper?.to?.join() === uid('r-cy') && bobWhisper.box === BOX && NONCE_RE.test(bobWhisper.nonce ?? '') &&
  JSON.stringify(bobWhisper.keys) === JSON.stringify({ [wRCy.selfId]: ROLL_WRAP }) &&
  JSON.stringify(bobEcho?.keys) === '{}' && bobEcho.nonce === bobWhisper.nonce &&
  !rolls(rAda).some((ev) => ev.mid === 'roll:2') && !rolls(rLate).some((ev) => ev.mid === 'roll:2'));
for (let i = 0; i < 3; i++) rAda.ws.send(JSON.stringify({ type: 'roll', mid: `roll:s${i}`, box: BOX, scope: 'space' }));
await wait(200);
check('a roll past the burst is dropped', rolls(rCy).filter((ev) => ev.scope === 'space').length === 2);

for (const cl of [rAda, rBob, rCy, rLate]) cl.ws.close();
await wait(100);

// Space move: the owner's sealed move reaches each other session with its own key alone,
// and the old Space then refuses every join, the owner's included.
const MOVE_SPACE = 'move-space-smoke';
const mvOwner = client('MvOwner', { room: null, spaceId: MOVE_SPACE, userId: uid('mv-owner') });
const wMvOwner = await mvOwner.ready;
mvOwner.ws.send(JSON.stringify({ type: 'claim-ownership' }));
await wait(100);
const mvBob = client('MvBob', { room: null, spaceId: MOVE_SPACE, userId: uid('mv-bob') });
const wMvBob = await mvBob.ready;
const mvCy = client('MvCy', { room: null, spaceId: MOVE_SPACE, userId: uid('mv-cy') });
await mvCy.ready;
check('a fresh-join welcome advertises the Space move', wMvOwner.spaceMove === true);
const MV_WRAP = Buffer.alloc(60, 9).toString('base64');
const MV_SIG = moveMark(MOVE_SPACE, uid('mv-owner')).sig;
mvBob.ws.send(JSON.stringify({ type: 'move-space', mid: 'mv:0', box: BOX, keys: { [wMvBob.selfId]: MV_WRAP }, sig: moveMark(MOVE_SPACE, uid('mv-bob')).sig }));
await wait(100);
check("a member's move is ignored", !mvCy.events.some((ev) => ev.type === 'space-moved') && !mvOwner.events.some((ev) => ev.type === 'space-moved'));
mvOwner.ws.send(JSON.stringify({ type: 'move-space', mid: 'mv:1', box: BOX, keys: { [wMvBob.selfId]: MV_WRAP }, sig: moveMark('other-space', uid('mv-owner')).sig }));
await wait(100);
check("an owner's move signed for another Space is ignored", !mvBob.events.some((ev) => ev.type === 'space-moved'));
mvOwner.ws.send(JSON.stringify({ type: 'move-space', mid: 'mv:1', box: BOX, keys: { [wMvBob.selfId]: MV_WRAP }, sig: MV_SIG }));
await wait(200);
const bobMoved = mvBob.events.find((ev) => ev.type === 'space-moved');
check("the owner's move reaches a keyed session, stamped and signed, with only its own key",
  bobMoved?.userId === uid('mv-owner') && bobMoved.from === wMvOwner.selfId && bobMoved.mid === 'mv:1' && bobMoved.sig === MV_SIG &&
  JSON.stringify(bobMoved.keys) === JSON.stringify({ [wMvBob.selfId]: MV_WRAP }));
check('a session with no wrapped key is not told', !mvCy.events.some((ev) => ev.type === 'space-moved'));
for (const cl of [mvOwner, mvBob, mvCy]) cl.ws.close();
await wait(100);
const mvBack = client('MvOwner', { room: null, spaceId: MOVE_SPACE, userId: uid('mv-owner') });
const wMvBack = await mvBack.ready;
check("the moved Space refuses even its owner -> join-denied space-moved, with the owner's mark",
  wMvBack.type === 'join-denied' && wMvBack.reason === 'space-moved' && wMvBack.ownerId === uid('mv-owner') && wMvBack.sig === MV_SIG);
mvBack.ws.close();
await wait(100);

// A mover's join re-seeds the marks a server never held, as after a restart or on the other host, each on its owner's
// signature; a mark anyone signed under their own key refuses nobody who names another owner.
const reseeder = client('Reseeder', {
  room: null, spaceId: 'reseed-space', userId: uid('reseeder'),
  movedFrom: [moveMark('reseed-old-space', uid('reseed-owner')), moveMark('forged-old-space', uid('forger'))],
});
await reseeder.ready;
const walkBack = client('WalkBack', { room: null, spaceId: 'reseed-old-space', userId: uid('walk-back'), ownerId: uid('reseed-owner') });
const wWalkBack = await walkBack.ready;
check("a mover's join re-marks a Space it left that this server never saw moved",
  wWalkBack.type === 'join-denied' && wWalkBack.reason === 'space-moved' && wWalkBack.ownerId === uid('reseed-owner'));
const notForged = client('NotForged', { room: null, spaceId: 'forged-old-space', userId: uid('not-forged'), ownerId: uid('reseed-owner') });
const wNotForged = await notForged.ready;
check("a mark signed by someone else refuses nobody who names a different owner", wNotForged.type === 'welcome');
for (const cl of [reseeder, walkBack, notForged]) cl.ws.close();
await wait(100);

// A member who missed the hand-over before a move still names the owner before it: a server recording no owner refuses
// it on the hand-overs the mover's mark carries, and so does one where such a member seeded that earlier owner first.
const handedOn = (spaceId) => [{ gen: 1, ownerId: uid('ho-next'), sig: handOver(spaceId, 1, uid('ho-next'), uid('ho-first')) }];
const hoMark = (spaceId) => ({ ...moveMark(spaceId, uid('ho-next')), ownerChain: handedOn(spaceId) });
const hoMover = client('HoMover', { room: null, spaceId: 'ho-mover-space', userId: uid('ho-mover'), movedFrom: [hoMark('ho-old-space')] });
await hoMover.ready;
const hoStale = client('HoStale', { room: null, spaceId: 'ho-old-space', userId: uid('ho-stale'), ownerId: uid('ho-first') });
const wHoStale = await hoStale.ready;
check('a member who missed the hand-over before a move is refused on the hand-overs the mark carries',
  wHoStale.type === 'join-denied' && wHoStale.reason === 'space-moved' && wHoStale.ownerId === uid('ho-next') && wHoStale.ownerChain?.[0]?.gen === 1);
const hoSeeder = client('HoSeeder', { room: null, spaceId: 'ho-seeded-space', userId: uid('ho-seeder'), ownerId: uid('ho-first') });
const wHoSeeder = await hoSeeder.ready;
const hoMover2 = client('HoMover2', { room: null, spaceId: 'ho-mover-space', userId: uid('ho-mover2'), movedFrom: [hoMark('ho-seeded-space')] });
await hoMover2.ready;
const hoLate = client('HoLate', { room: null, spaceId: 'ho-seeded-space', userId: uid('ho-late'), ownerId: uid('ho-first') });
const wHoLate = await hoLate.ready;
check('where such a member seeded the earlier owner first, a mover re-marks it and the next such join is refused',
  wHoSeeder.type === 'welcome' && wHoLate.type === 'join-denied' && wHoLate.reason === 'space-moved' && wHoLate.ownerId === uid('ho-next'));
const hoForged = {
  ...moveMark('ho-forged-space', uid('ho-forger')),
  ownerChain: [{ gen: 1, ownerId: uid('ho-forger'), sig: handOver('ho-forged-space', 1, uid('ho-forger'), uid('ho-forger')) }],
};
const hoMover3 = client('HoMover3', { room: null, spaceId: 'ho-mover-space', userId: uid('ho-mover3'), movedFrom: [hoForged] });
await hoMover3.ready;
const hoSafe = client('HoSafe', { room: null, spaceId: 'ho-forged-space', userId: uid('ho-safe'), ownerId: uid('ho-first') });
const wHoSafe = await hoSafe.ready;
check('hand-overs the earlier owner never signed refuse nobody', wHoSafe.type === 'welcome');
for (const cl of [hoMover, hoStale, hoSeeder, hoMover2, hoLate, hoMover3, hoSafe]) cl.ws.close();
await wait(100);

for (const cl of [a, c, d, e]) cl.ws.close();
await wait(100);

console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
