// Signaling smoke test: verifies presence (welcome/peer-joined/peer-left), the
// unified hybrid room cap (8), the stage spotlight (claim/busy/take-over/release/
// leave-frees), the per-peer state broadcasts, the moderation layer (room
// moderator derivation, kick/ban, room/space locks, ownership transfer, seed, Space move),
// identity binding (a claimed userId can only be re-claimed with its token), the
// sticky Space name (a rename reaches members who were offline for it), and the
// shared-folder relay and switch, against a running signaling server on
// ws://localhost:8080.
//
// The moderation, governance, identity and space-name phases all exercise STICKY
// server maps that are never cleared short of a process restart, so run this against a
// freshly-started server: re-running it against an already-exercised one
// produces unrelated false failures, not real regressions.
import { WebSocket } from 'ws';

const URL = 'ws://localhost:8080';
const ROOM = 'smoke';
const SPACE = 'smoke-space';
// A Space admits only rooms its list holds, seeded by its first join: every room a
// phase enters is on the list a client sends unless it names its own.
const SMOKE_ROOMS = [
  ROOM, 'room-1', 'some-room', 'fb', 'cap-room', 'relink-room', 'chat-a', 'chat-b', 'folder-a', 'folder-b',
  'ft-room-a', 'ft-room-b', 'ft-room-x', 'r-a', 'w-a', 'w-b', 'mod-room', 'lock-room', 'identity-room',
  'fallback-room', 'general',
].map((id) => ({ id, label: id, icon: 'sofa' }));

// Every join carries a token, as the app's does: one per userId by default, so a
// user's rejoins keep matching the binding their first join made. Pass null to omit it.
function client(displayName, { room = ROOM, userId = `uid-${displayName}`, spaceId = SPACE, rooms = SMOKE_ROOMS, bannerDataUrl, soundboardClips, identityToken = `smoke-token:${userId}` } = {}) {
  const events = [];
  const ws = new WebSocket(URL);
  const ready = new Promise((resolve) => {
    ws.on('open', () => {
      const join = { type: 'join', spaceId, room, displayName, userId, protocol: 2 };
      join.rooms = rooms;
      if (bannerDataUrl !== undefined) join.bannerDataUrl = bannerDataUrl;
      if (soundboardClips) join.soundboardClips = soundboardClips;
      if (identityToken !== null) join.identityToken = identityToken;
      ws.send(JSON.stringify(join));
    });
    ws.on('message', (d) => {
      const msg = JSON.parse(d.toString());
      events.push(msg);
      if (msg.type === 'welcome' || msg.type === 'join-denied') resolve(msg);
    });
  });
  return { ws, events, ready, displayName };
}

/** One-shot non-mutating existence probe over a throwaway socket. */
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

const b = client('Bravo');
const wb = await b.ready;
check('B joins -> welcome lists A', wb.type === 'welcome' && wb.peers.length === 1 && wb.peers[0].displayName === 'Alpha');
check('welcome carries muted=false for existing peers', wb.peers[0].muted === false);
check('welcome carries cameraOn=false for existing peers', wb.peers[0].cameraOn === false);
check('welcome carries screenStreamId=null for existing peers', wb.peers[0].screenStreamId === null);
check('welcome carries voicePreference="" for existing peers', wb.peers[0].voicePreference === '');
check('welcome carries accentColor="" for existing peers', wb.peers[0].accentColor === '');
check('welcome carries wantsVideo=true for existing peers', wb.peers[0].wantsVideo === true);
check(
  'welcome carries empty videoSubscriptions for existing peers',
  Array.isArray(wb.peers[0].videoSubscriptions) && wb.peers[0].videoSubscriptions.length === 0,
);
check('welcome carries userId for existing peers', wb.peers[0].userId === 'uid-Alpha');

await wait(150);
check('A is notified B joined', a.events.some((e) => e.type === 'peer-joined' && e.peer.displayName === 'Bravo'));

const c = client('Charlie');
const wc = await c.ready;
const d = client('Delta');
const wd = await d.ready;
check('D is 4th peer -> welcome lists 3 existing', wd.type === 'welcome' && wd.peers.length === 3);

// Hybrid rooms hold up to 8 (unified cap; the golden-ratio media model keeps an
// 8-way video mesh safe). Fill peers 5..8, then a 9th is rejected.
const fillers = [];
for (let i = 5; i <= 8; i++) {
  const fc = client(`Fill${i}`, { userId: `uid-fill${i}` });
  fc.welcome = await fc.ready;
  fillers.push(fc);
}
check('hybrid room accepts a 5th peer (cap 8, not 4)', fillers[0].welcome.type === 'welcome');
check(
  'hybrid room 8th peer welcomed listing 7 existing',
  fillers[3].welcome.type === 'welcome' && fillers[3].welcome.peers.length === 7,
);
const e = client('Echo', { userId: 'uid-echo' });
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
const rlRooms = [{ id: 'relink-room', label: 'R', icon: 'sofa' }];
const rl = client('RelinkFar', { room: 'relink-room', userId: 'uid-relinkfar', rooms: rlRooms });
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
const STAGE_ROOMS = [{ id: 'stage-room', label: 'S', icon: 'sofa' }];
const sg1 = client('StageG1', { room: 'stage-room', spaceId: 'stage-space', userId: 'uid-sg1', rooms: STAGE_ROOMS });
const wsg1 = await sg1.ready;
const sg2 = client('StageG2', { room: 'stage-room', spaceId: 'stage-space', userId: 'uid-sg2', rooms: STAGE_ROOMS });
await sg2.ready;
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
check('chat carries the SERVER-stamped sender userId', helloChat?.userId === 'uid-Alpha');

a.ws.send(JSON.stringify({ type: 'chat', mid: 'ua:2', box: BOX, userId: 'user-zzz', text: 'leaked', replyTo: 'ub:7', image: { hash: 'e'.repeat(64) } }));
await wait(200);
const spoofed = c.events.find((ev) => ev.type === 'chat' && ev.mid === 'ua:2');
check('a client-asserted userId is ignored in favor of the connection', spoofed?.userId === 'uid-Alpha');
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
c.ws.send(JSON.stringify({ type: 'voice-state', voicePreference: 'uk-female' }));
await wait(200);
const cVoice = (ev) => ev.type === 'voice-state' && ev.from === wc.selfId && ev.voicePreference === 'uk-female';
check('A receives C voice-state', a.events.some(cVoice));
check('D receives C voice-state', d.events.some(cVoice));
check('C does not receive its own voice-state', !c.events.some((ev) => ev.type === 'voice-state'));

// Presence status: the one space-wide mirror that broadcasts a DELTA
// (space-peer-status) rather than the whole Peer via space-peer-update. Status
// flips automatically when away, so carrying the full presence for it re-fanned
// every member's avatar across the Space on a timer.
c.events.length = 0;
a.events.length = 0;
d.events.length = 0;
c.ws.send(JSON.stringify({ type: 'status-state', status: 'away' }));
await wait(200);
const cStatus = (ev) => ev.type === 'space-peer-status' && ev.userId === 'uid-Charlie' && ev.status === 'away';
check('A receives C space-peer-status delta', a.events.some(cStatus));
check('D receives C space-peer-status delta', d.events.some(cStatus));
check(
  'a status change does NOT fan out a full space-peer-update',
  !a.events.some((ev) => ev.type === 'space-peer-update'),
);
check(
  'room members still receive the room-scoped status-state mirror',
  a.events.some((ev) => ev.type === 'status-state' && ev.from === wc.selfId && ev.status === 'away'),
);

// Custom status rides the SAME status-state / space-peer-status pair as the
// presence enum, so the two can never arrive out of order or drift apart.
const GAMEPAD = String.fromCodePoint(0x1f3ae);
c.events.length = 0;
a.events.length = 0;
d.events.length = 0;
c.ws.send(
  JSON.stringify({
    type: 'status-state',
    status: 'dnd',
    customStatus: { emoji: GAMEPAD, text: 'grinding ranked' },
  }),
);
await wait(200);
const cCustom = (ev) =>
  ev.customStatus && ev.customStatus.emoji === GAMEPAD && ev.customStatus.text === 'grinding ranked';
check(
  'A receives the custom status on the room-scoped status-state',
  a.events.some((ev) => ev.type === 'status-state' && ev.from === wc.selfId && ev.status === 'dnd' && cCustom(ev)),
);
check(
  'D receives the custom status on the space-peer-status delta',
  d.events.some((ev) => ev.type === 'space-peer-status' && ev.userId === 'uid-Charlie' && cCustom(ev)),
);
check(
  'a custom status still does NOT fan out a full space-peer-update',
  !a.events.some((ev) => ev.type === 'space-peer-update'),
);

// An over-long text is clamped, and a bogus emoji is STRIPPED rather than
// rejecting the whole status (a newer peer's odd glyph must not cost them
// their line).
a.events.length = 0;
c.ws.send(
  JSON.stringify({
    type: 'status-state',
    status: 'dnd',
    customStatus: { emoji: 'not-an-emoji', text: 'x'.repeat(200) },
  }),
);
await wait(200);
const clamped = a.events.find((ev) => ev.type === 'status-state' && ev.from === wc.selfId);
check('an invalid status emoji is stripped, not fatal', clamped?.customStatus?.emoji === '');
check('an over-long status text is clamped to 60', clamped?.customStatus?.text.length === 60);

// A mid-joiner learns it from `welcome`, not just from the live mirror.
const statusJoiner = client('StatusJoiner', { userId: 'uid-status-joiner' });
const wStatusJoiner = await statusJoiner.ready;
check(
  'a mid-joiner sees an existing peer custom status in welcome',
  wStatusJoiner.type === 'welcome' &&
    wStatusJoiner.peers.some((p) => p.userId === 'uid-Charlie' && p.customStatus?.text.length === 60),
);

// Absent customStatus means "none", not "unchanged": a stale line must never
// outlive the message that would have cleared it.
a.events.length = 0;
c.ws.send(JSON.stringify({ type: 'status-state', status: 'online' }));
await wait(200);
check(
  'omitting customStatus clears it',
  a.events.some((ev) => ev.type === 'status-state' && ev.from === wc.selfId && ev.customStatus === null),
);
statusJoiner.ws.close();
await wait(100);

// Opt-in video sink mirror: C joins A (subscriptions:['uid-Alpha']) and stays
// undocked (wantsVideo:true); A/D told, C not echoed.
c.ws.send(JSON.stringify({ type: 'sink-state', subscriptions: ['uid-Alpha'], wantsVideo: true }));
await wait(200);
const cSink = (ev) =>
  ev.type === 'sink-state' &&
  ev.from === wc.selfId &&
  ev.wantsVideo === true &&
  Array.isArray(ev.subscriptions) &&
  ev.subscriptions.length === 1 &&
  ev.subscriptions[0] === 'uid-Alpha';
check('A receives C sink-state(subscriptions:[uid-Alpha], wantsVideo:true)', a.events.some(cSink));
check('D receives C sink-state(subscriptions:[uid-Alpha], wantsVideo:true)', d.events.some(cSink));
check('C does not receive its own sink-state', !c.events.some((ev) => ev.type === 'sink-state'));

// Accent color mirror: C sets a color, A/D told (space-wide), C not echoed.
c.ws.send(JSON.stringify({ type: 'accent-state', accentColor: '#8B5CF6' }));
await wait(200);
const cAccent = (ev) => ev.type === 'accent-state' && ev.from === wc.selfId && ev.accentColor === '#8b5cf6';
check('A receives C accent-state (lowercased)', a.events.some(cAccent));
check('D receives C accent-state', d.events.some(cAccent));
check('C does not receive its own accent-state', !c.events.some((ev) => ev.type === 'accent-state'));

// Invalid accent colors are sanitized to '' by the server.
c.ws.send(JSON.stringify({ type: 'accent-state', accentColor: 'red; drop table' }));
await wait(200);
check(
  'invalid accent-state is sanitized to ""',
  a.events.some((ev) => ev.type === 'accent-state' && ev.from === wc.selfId && ev.accentColor === ''),
);

// Name mirror: a rename rides the open socket, so the room and the Space see it
// with no new welcome. C renames, then back, for the checks below.
a.events.length = 0;
const cWelcomes = c.events.filter((ev) => ev.type === 'welcome').length;
c.ws.send(JSON.stringify({ type: 'name-state', displayName: 'Charlotte' }));
await wait(200);
check('A receives C name-state', a.events.some((ev) => ev.type === 'name-state' && ev.from === wc.selfId && ev.displayName === 'Charlotte'));
check(
  "A sees C's new name in Space presence",
  a.events.some((ev) => ev.type === 'space-peer-update' && ev.presence.peer.id === wc.selfId && ev.presence.peer.displayName === 'Charlotte'),
);
check(
  'C gets neither its own name-state nor a new welcome',
  !c.events.some((ev) => ev.type === 'name-state') && c.events.filter((ev) => ev.type === 'welcome').length === cWelcomes,
);
c.ws.send(JSON.stringify({ type: 'name-state', displayName: { first: 'x' } }));
await wait(200);
check(
  'a junk name-state is sanitized to "Anonymous"',
  a.events.some((ev) => ev.type === 'name-state' && ev.from === wc.selfId && ev.displayName === 'Anonymous'),
);
c.ws.send(JSON.stringify({ type: 'name-state', displayName: 'Charlie' }));
await wait(200);

// Soundboard manifest mirror: C advertises a custom-clip library, A/D told
// (room broadcast, like avatar/accent), C not echoed. One malformed entry
// (bad hash) and one missing/empty `group` are dropped while the
// well-formed one survives.
const CLIP_HASH = '1'.repeat(64);
// Counted rather than asserted absent: unlike the status section, by this point
// A has legitimately seen full updates from the avatar/accent mirrors and from
// joins, so only the delta since this send says anything.
const preManifestFullUpdates = a.events.filter((ev) => ev.type === 'space-peer-update').length;
c.ws.send(
  JSON.stringify({
    type: 'soundboard-manifest-state',
    clips: [
      { hash: CLIP_HASH, name: 'Air Horn', durationMs: 2000, sizeBytes: 40_000, group: 'Party' },
      { hash: 'not-a-real-hash', name: 'Bad', durationMs: 100, sizeBytes: 100, group: 'Party' },
      { hash: '9'.repeat(64), name: 'No Group', durationMs: 100, sizeBytes: 100, group: '' },
    ],
  }),
);
await wait(200);
const cManifest = (ev) => ev.type === 'soundboard-manifest-state' && ev.from === wc.selfId;
check(
  'A receives C soundboard-manifest-state with the malformed/ungrouped entries dropped',
  a.events.some((ev) => cManifest(ev) && ev.clips.length === 1 && ev.clips[0].hash === CLIP_HASH && ev.clips[0].group === 'Party'),
);
check('D receives C soundboard-manifest-state', d.events.some(cManifest));
check('C does not receive its own soundboard-manifest-state', !c.events.some((ev) => ev.type === 'soundboard-manifest-state'));

// The space-wide half. Nothing asserted this before, so flipping the mirror's
// scope while leaving the server's dispatch behind would have passed the whole
// suite: the checks above are satisfied by the ROOM broadcast, which fires for
// every scope. A manifest is re-sent on every library edit, so it fans out as a
// delta rather than as a whole SpacePresence with the sender's avatar in it.
const cSbDelta = (ev) => ev.type === 'space-peer-soundboard' && ev.userId === 'uid-Charlie';
check(
  'A receives C space-peer-soundboard delta carrying the sanitized clips',
  a.events.some((ev) => cSbDelta(ev) && ev.clips.length === 1 && ev.clips[0].hash === CLIP_HASH),
);
check('D receives C space-peer-soundboard delta', d.events.some(cSbDelta));
check(
  'a manifest change does NOT fan out a full space-peer-update',
  a.events.filter((ev) => ev.type === 'space-peer-update').length === preManifestFullUpdates,
);
check('C does not receive its own space-peer-soundboard delta', !c.events.some(cSbDelta));

// Clip ICONS ride the same manifest. An allowlisted name survives the relay
// intact; an unrecognized one is STRIPPED while the clip itself survives:
// dropping a peer's sound over a cosmetic field would be absurd, and this is
// exactly what a newer peer picking an icon we don't know looks like.
const ICON_OK_HASH = '2'.repeat(64);
const ICON_BAD_HASH = '3'.repeat(64);
c.ws.send(
  JSON.stringify({
    type: 'soundboard-manifest-state',
    clips: [
      { hash: ICON_OK_HASH, name: 'Bell', durationMs: 500, sizeBytes: 20_000, group: 'Party', icon: 'bell' },
      { hash: ICON_BAD_HASH, name: 'Mystery', durationMs: 500, sizeBytes: 20_000, group: 'Party', icon: 'drop-table' },
    ],
  }),
);
await wait(200);
const iconManifest = a.events.filter((ev) => cManifest(ev) && ev.clips.some((cl) => cl.hash === ICON_OK_HASH)).pop();
check(
  'an allowlisted clip icon is relayed intact',
  iconManifest?.clips.find((cl) => cl.hash === ICON_OK_HASH)?.icon === 'bell',
);
const mystery = iconManifest?.clips.find((cl) => cl.hash === ICON_BAD_HASH);
check(
  'an unrecognized clip icon is stripped but the clip survives',
  mystery !== undefined && mystery.name === 'Mystery' && mystery.icon === undefined,
);

// Clip COLOURS ride the manifest exactly like icons, with one extra property
// icons don't have: a canonical form, so the relay lowercases. A malformed
// value is stripped while the clip survives.
const COLOR_OK_HASH = '4'.repeat(64);
const COLOR_BAD_HASH = '5'.repeat(64);
c.ws.send(
  JSON.stringify({
    type: 'soundboard-manifest-state',
    clips: [
      { hash: COLOR_OK_HASH, name: 'Violet', durationMs: 500, sizeBytes: 20_000, group: 'Party', color: '#FF6700' },
      { hash: COLOR_BAD_HASH, name: 'Mystery', durationMs: 500, sizeBytes: 20_000, group: 'Party', color: 'red; drop table' },
    ],
  }),
);
await wait(200);
const colorManifest = a.events.filter((ev) => cManifest(ev) && ev.clips.some((cl) => cl.hash === COLOR_OK_HASH)).pop();
check(
  'a valid clip colour is relayed, normalized to lowercase',
  colorManifest?.clips.find((cl) => cl.hash === COLOR_OK_HASH)?.color === '#ff6700',
);
const badColor = colorManifest?.clips.find((cl) => cl.hash === COLOR_BAD_HASH);
check(
  'a malformed clip colour is stripped but the clip survives',
  badColor !== undefined && badColor.name === 'Mystery' && badColor.color === undefined,
);

// The active-clip cap is enforced live by the server, not just the unit-level
// sanitizer: a compliant client never exceeds it, so this defends a
// stale/malicious sender.
//
// Mirrors MAX_ACTIVE_SOUNDBOARD_CLIPS from @chickadee/shared. It can't be
// imported: shared ships a TypeScript entry and this script runs on bare node.
// Kept as ONE local so bumping the cap is a one-line change here rather than
// four scattered literals (it was, and they drifted).
const MAX_ACTIVE = 25;
const manyClips = Array.from({ length: MAX_ACTIVE + 1 }, (_, i) => ({
  hash: i.toString().padStart(64, '0'),
  name: `clip-${i}`,
  durationMs: 100,
  sizeBytes: 100,
  group: 'A',
}));
c.ws.send(JSON.stringify({ type: 'soundboard-manifest-state', clips: manyClips }));
await wait(200);
check(
  `server truncates an over-cap manifest to MAX_ACTIVE_SOUNDBOARD_CLIPS (${MAX_ACTIVE})`,
  a.events.some((ev) => cManifest(ev) && ev.clips.length === MAX_ACTIVE),
);

// Groups are local organization now: peers render one flat list per owner,
// so the server must NOT truncate by group. (It used to keep only 2.)
const threeGroupClips = [
  { hash: 'a'.repeat(64), name: 'A1', durationMs: 100, sizeBytes: 100, group: 'A' },
  { hash: 'b'.repeat(64), name: 'B1', durationMs: 100, sizeBytes: 100, group: 'B' },
  { hash: 'c'.repeat(64), name: 'C1', durationMs: 100, sizeBytes: 100, group: 'C' },
];
c.ws.send(JSON.stringify({ type: 'soundboard-manifest-state', clips: threeGroupClips }));
await wait(200);
check(
  'server relays a manifest spanning 3 groups intact, no group axis',
  a.events.some((ev) => cManifest(ev) && ev.clips.length === 3 && new Set(ev.clips.map((cl) => cl.group)).size === 3),
);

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

// The join message itself seeds soundboardClips (like avatarDataUrl): a peer
// who already had a library before connecting shows it correctly to the next joiner.
const foxtrot = client('Foxtrot', {
  userId: 'uid-foxtrot',
  soundboardClips: [{ hash: '2'.repeat(64), name: 'Ding', durationMs: 500, sizeBytes: 12_000, group: 'Party' }],
});
await foxtrot.ready;
const golf = client('Golf', { userId: 'uid-golf' });
const wg = await golf.ready;
const foxtrotInWelcome = wg.peers.find((p) => p.displayName === 'Foxtrot');
check(
  'welcome seeds a join-time soundboardClips library for an existing peer',
  !!foxtrotInWelcome && foxtrotInWelcome.soundboardClips?.length === 1 && foxtrotInWelcome.soundboardClips[0].hash === '2'.repeat(64),
);
check(
  // Alpha never sent soundboard-manifest-state (unlike Charlie, used by the
  // manifest-mirror test above) and joined without soundboardClips.
  'a peer with no soundboardClips shows an empty library in welcome',
  wg.peers.find((p) => p.displayName === 'Alpha')?.soundboardClips?.length === 0,
);
foxtrot.ws.close();
golf.ws.close();

// Phase 6C: a join without a userId gets no reply, like one without a spaceId.
const noUser = new WebSocket(URL);
let noUserReplied = false;
noUser.on('open', () => noUser.send(JSON.stringify({ type: 'join', spaceId: SPACE, room: 'fb', displayName: 'NoUser', identityToken: 'smoke-token:no-user' })));
noUser.on('message', () => { noUserReplied = true; });
await wait(200);
check('join without userId is rejected (no reply)', noUserReplied === false);
noUser.close();

// Space presence and room switching tests
const clientA = client('SpaceAlpha', { room: null, userId: 'uid-s-alpha' });
const wa_space = await clientA.ready;
check('SpaceAlpha joins space with room null -> welcome with 0 peers', wa_space.type === 'welcome' && wa_space.peers.length === 0);

clientA.ws.send(JSON.stringify({ type: 'join-room', room: 'room-1' }));
await wait(150);
check('SpaceAlpha receives space-presence snapshot', clientA.events.some((ev) => ev.type === 'space-presence'));
const welcomeEvents = clientA.events.filter((ev) => ev.type === 'welcome');
check('SpaceAlpha receives welcome for room-1 after join-room', welcomeEvents.length === 2 && welcomeEvents[1].peers.length === 0);

const clientB = client('SpaceBravo', { room: 'room-1', userId: 'uid-s-bravo' });
const wb_space = await clientB.ready;
check('SpaceBravo joins room-1 directly -> welcome lists SpaceAlpha', wb_space.type === 'welcome' && wb_space.peers.length === 1 && wb_space.peers[0].displayName === 'SpaceAlpha');

await wait(150);
check('SpaceAlpha notified SpaceBravo joined room-1', clientA.events.some((ev) => ev.type === 'peer-joined' && ev.peer.displayName === 'SpaceBravo'));

clientA.ws.send(JSON.stringify({ type: 'join-room', room: null }));
await wait(150);
check('SpaceBravo notified SpaceAlpha left room-1', clientB.events.some((ev) => ev.type === 'peer-left'));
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

// Input validation: a valid avatar passes through; an invalid one is nulled.
const VALID_AVATAR = 'data:image/png;base64,iVBORw0KGgo=';
c.ws.send(JSON.stringify({ type: 'avatar-state', avatarDataUrl: VALID_AVATAR }));
await wait(150);
check(
  'A receives C valid avatar unchanged',
  a.events.some((ev) => ev.type === 'avatar-state' && ev.from === wc.selfId && ev.avatarDataUrl === VALID_AVATAR),
);

c.ws.send(JSON.stringify({ type: 'avatar-state', avatarDataUrl: 'javascript:alert(1)' }));
await wait(150);
check(
  'A receives C invalid avatar sanitized to null',
  a.events.some((ev) => ev.type === 'avatar-state' && ev.from === wc.selfId && ev.avatarDataUrl === null),
);

// Input validation: an over-long display name is capped (<= 32 chars).
const longName = client('X'.repeat(100), { room: 'cap-room', spaceId: 'cap-space' });
await longName.ready;
const capPeer = client('CapPeer', { room: 'cap-room', spaceId: 'cap-space' });
const wCap = await capPeer.ready;
check('over-long displayName capped to 32 chars', wCap.peers[0].displayName.length <= 32);
longName.ws.close();
capPeer.ws.close();

// Input validation: a join without spaceId is rejected (no reply of any kind).
const noSpace = new WebSocket(URL);
let noSpaceReplied = false;
noSpace.on('open', () => noSpace.send(JSON.stringify({ type: 'join', room: 'x', displayName: 'NoSpace' })));
noSpace.on('message', () => { noSpaceReplied = true; });
await wait(200);
check('join without spaceId is rejected (no reply)', noSpaceReplied === false);
noSpace.close();

// Phase 7: Space Owner (first-claim-wins) + Space Banner (owner-gated, sanitized).
// Uses a brand-new spaceId: spaceOwners/spaceBanners are never cleared (by design,
// see apps/signaling/src/index.ts), so this assumes a freshly-started server, same
// as the rest of this file.
const OWNER_SPACE = 'owner-banner-space';
const VALID_BANNER = 'data:image/webp;base64,aGVsbG8=';

const ownerA = client('OwnerA', { room: null, spaceId: OWNER_SPACE, userId: 'uid-owner-a', bannerDataUrl: null, uiAccentColor: null });
const wOwnerA = await ownerA.ready;
check('fresh space -> welcome ownerId is null', wOwnerA.ownerId === null);
check('fresh space -> welcome bannerDataUrl is null', wOwnerA.bannerDataUrl === null);
check('fresh space -> welcome uiAccentColor is null', wOwnerA.uiAccentColor === null);

const ownerB = client('OwnerB', { room: null, spaceId: OWNER_SPACE, userId: 'uid-owner-b' });
await ownerB.ready;

ownerA.ws.send(JSON.stringify({ type: 'claim-ownership' }));
await wait(150);
const aIsOwner = (ev) => ev.type === 'owner-state' && ev.spaceId === OWNER_SPACE && ev.ownerId === 'uid-owner-a';
check('OwnerA (self) receives owner-state confirming itself as owner', ownerA.events.some(aIsOwner));
check('OwnerB receives owner-state naming OwnerA as owner', ownerB.events.some(aIsOwner));

// A later claim by someone else is a no-op: first-claim-wins, no take-over.
ownerB.ws.send(JSON.stringify({ type: 'claim-ownership' }));
await wait(150);
check(
  'a later claim by a non-owner does not change ownership',
  !ownerB.events.some((ev) => ev.type === 'owner-state' && ev.ownerId === 'uid-owner-b'),
);

// Non-owner set-banner is silently ignored, no banner-state broadcast at all.
const beforeBBanner = ownerA.events.length;
ownerB.ws.send(JSON.stringify({ type: 'set-banner', bannerDataUrl: VALID_BANNER }));
await wait(150);
check(
  'non-owner set-banner is silently ignored (no banner-state broadcast)',
  !ownerA.events.slice(beforeBBanner).some((ev) => ev.type === 'banner-state'),
);

// Non-owner set-space-ui-accent is silently ignored, no space-ui-accent-state broadcast at all.
const beforeBAccent = ownerA.events.length;
ownerB.ws.send(JSON.stringify({ type: 'set-space-ui-accent', uiAccentColor: '#00ffff' }));
await wait(150);
check(
  'non-owner set-space-ui-accent is silently ignored (no space-ui-accent-state broadcast)',
  !ownerA.events.slice(beforeBAccent).some((ev) => ev.type === 'space-ui-accent-state'),
);

// Owner's set-banner broadcasts to everyone, including self (self-confirm).
ownerA.ws.send(JSON.stringify({ type: 'set-banner', bannerDataUrl: VALID_BANNER }));
await wait(150);
const bannerSet = (ev) =>
  ev.type === 'banner-state' && ev.spaceId === OWNER_SPACE && ev.bannerDataUrl === VALID_BANNER && ev.updatedBy === 'uid-owner-a';
check('OwnerA (self) receives banner-state after setting', ownerA.events.some(bannerSet));
check('OwnerB receives banner-state after the owner sets it', ownerB.events.some(bannerSet));

// Owner's set-space-ui-accent broadcasts to everyone, including self (self-confirm).
ownerA.ws.send(JSON.stringify({ type: 'set-space-ui-accent', uiAccentColor: '#00ffff' }));
await wait(150);
const accentSet = (ev) =>
  ev.type === 'space-ui-accent-state' && ev.spaceId === OWNER_SPACE && ev.uiAccentColor === '#00ffff' && ev.updatedBy === 'uid-owner-a';
check('OwnerA (self) receives space-ui-accent-state after setting', ownerA.events.some(accentSet));
check('OwnerB receives space-ui-accent-state after the owner sets it', ownerB.events.some(accentSet));

// Invalid banner (bad scheme) sanitizes to null.
ownerA.ws.send(JSON.stringify({ type: 'set-banner', bannerDataUrl: 'javascript:alert(1)' }));
await wait(150);
check(
  'invalid banner is sanitized to null',
  ownerB.events.some((ev) => ev.type === 'banner-state' && ev.bannerDataUrl === null),
);

// Invalid accent color (bad format) sanitizes to null.
ownerA.ws.send(JSON.stringify({ type: 'set-space-ui-accent', uiAccentColor: 'not-a-color' }));
await wait(150);
check(
  'invalid space UI accent is sanitized to null',
  ownerB.events.some((ev) => ev.type === 'space-ui-accent-state' && ev.uiAccentColor === null),
);

// Restore a known banner and UI accent, then confirm a mid-joiner's welcome reflects owner + banner + uiAccent.
ownerA.ws.send(JSON.stringify({ type: 'set-banner', bannerDataUrl: VALID_BANNER }));
ownerA.ws.send(JSON.stringify({ type: 'set-space-ui-accent', uiAccentColor: '#00ffff' }));
await wait(150);
const ownerC = client('OwnerC', { room: null, spaceId: OWNER_SPACE, userId: 'uid-owner-c' });
const wOwnerC = await ownerC.ready;
check('mid-joiner welcome reflects the claimed owner', wOwnerC.ownerId === 'uid-owner-a');
check('mid-joiner welcome reflects the current banner', wOwnerC.bannerDataUrl === VALID_BANNER);
check('mid-joiner welcome reflects the current uiAccentColor', wOwnerC.uiAccentColor === '#00ffff');

// Regression guard: a same-space room-switch welcome must OMIT ownerId/bannerDataUrl/uiAccentColor
// entirely (not send them as null): absence means "no update," since these fields
// are Space-scoped and must survive a room switch (unlike the room-scoped spotlight).
ownerC.ws.send(JSON.stringify({ type: 'join-room', room: 'some-room' }));
await wait(150);
const ownerCWelcomes = ownerC.events.filter((ev) => ev.type === 'welcome');
const roomSwitchWelcome = ownerCWelcomes[ownerCWelcomes.length - 1];
check(
  'room-switch welcome omits ownerId/bannerDataUrl/uiAccentColor entirely (not just null)',
  !('ownerId' in roomSwitchWelcome) && !('bannerDataUrl' in roomSwitchWelcome) && !('uiAccentColor' in roomSwitchWelcome),
);

ownerA.ws.close();
ownerB.ws.close();
ownerC.ws.close();
await wait(100);

// Regression guard: a joiner with no locally-cached banner (bannerDataUrl: null)
// must not lock the Space's banner to "none" ahead of the real owner's own
// rejoin: this is exactly what happens after a signaling-server restart when
// a second client reconnects before the owner does.
const RACE_SPACE = 'banner-seed-race-space';
const bystander = client('Bystander', { room: null, spaceId: RACE_SPACE, userId: 'uid-bystander', bannerDataUrl: null });
await bystander.ready;
const raceOwner = client('RaceOwner', { room: null, spaceId: RACE_SPACE, userId: 'uid-race-owner', bannerDataUrl: VALID_BANNER });
const wRaceOwner = await raceOwner.ready;
check(
  "a banner-less joiner does not lock out a later joiner's real banner",
  wRaceOwner.bannerDataUrl === VALID_BANNER,
);
bystander.ws.close();
raceOwner.ws.close();
await wait(100);

// File-transfer relay: directed, SPACE-scoped (crosses rooms, the whole point,
// since the sidebar USERS list is space-wide), sanitized, never cross-space.
const FT_SPACE = 'ft-space';
const ftA = client('FtSender', { room: 'ft-room-a', spaceId: FT_SPACE, userId: 'uid-ft-a' });
const wFtA = await ftA.ready;
const ftB = client('FtReceiver', { room: 'ft-room-b', spaceId: FT_SPACE, userId: 'uid-ft-b' });
const wFtB = await ftB.ready;
const ftX = client('FtStranger', { room: 'ft-room-x', spaceId: 'ft-other-space', userId: 'uid-ft-x' });
await ftX.ready;

// The key new capability: delivery across DIFFERENT rooms of the same space.
ftA.ws.send(JSON.stringify({ type: 'file-offer', to: wFtB.selfId, transferId: 'tr-1', name: 'video.mp4', size: 1048576 }));
await wait(200);
check(
  'file-offer relayed cross-room within the space with from stamped',
  ftB.events.some(
    (ev) => ev.type === 'file-offer' && ev.from === wFtA.selfId && ev.transferId === 'tr-1' && ev.name === 'video.mp4' && ev.size === 1048576,
  ),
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
ftX.ws.send(JSON.stringify({ type: 'file-offer', to: wFtA.selfId, transferId: 'tr-x', name: 'x.bin', size: 1 }));
await wait(200);
check('file-offer NOT relayed across spaces', !ftA.events.some((ev) => ev.type === 'file-offer'));

// Invalid offers are dropped: bad size, empty name, missing transferId, self-send.
const ftBOffersBefore = ftB.events.filter((ev) => ev.type === 'file-offer').length;
ftA.ws.send(JSON.stringify({ type: 'file-offer', to: wFtB.selfId, transferId: 'tr-2', name: 'x.bin', size: -1 }));
ftA.ws.send(JSON.stringify({ type: 'file-offer', to: wFtB.selfId, transferId: 'tr-3', name: '', size: 10 }));
ftA.ws.send(JSON.stringify({ type: 'file-offer', to: wFtB.selfId, transferId: '', name: 'x.bin', size: 10 }));
ftA.ws.send(JSON.stringify({ type: 'file-offer', to: wFtA.selfId, transferId: 'tr-4', name: 'x.bin', size: 10 }));
await wait(200);
check(
  'invalid file-offers (bad size / empty name / missing id / self-send) are dropped',
  ftB.events.filter((ev) => ev.type === 'file-offer').length === ftBOffersBefore && !ftA.events.some((ev) => ev.type === 'file-offer'),
);

// Over-long file name arrives clamped to 160.
ftA.ws.send(JSON.stringify({ type: 'file-offer', to: wFtB.selfId, transferId: 'tr-5', name: 'n'.repeat(300), size: 10 }));
await wait(200);
check(
  'file-offer name clamped to 160',
  ftB.events.some((ev) => ev.type === 'file-offer' && ev.transferId === 'tr-5' && ev.name.length === 160),
);

// Multi-file batch offers: a valid batch relays with `files` intact (entries
// clamped); malformed batches are dropped whole.
ftA.ws.send(JSON.stringify({
  type: 'file-offer', to: wFtB.selfId, transferId: 'batch-1', name: 'a.mp4', size: 30,
  files: [{ name: 'a.mp4', size: 10 }, { name: 'x'.repeat(300), size: 20 }],
}));
await wait(200);
check(
  'batch file-offer relays with files intact and entry names clamped',
  ftB.events.some(
    (ev) => ev.type === 'file-offer' && ev.transferId === 'batch-1' && Array.isArray(ev.files) &&
      ev.files.length === 2 && ev.files[0].name === 'a.mp4' && ev.files[0].size === 10 && ev.files[1].name.length === 160,
  ),
);

const ftBBatchesBefore = ftB.events.filter((ev) => ev.type === 'file-offer').length;
ftA.ws.send(JSON.stringify({ type: 'file-offer', to: wFtB.selfId, transferId: 'batch-2', name: 'a', size: 1, files: [{ name: 'a', size: 1 }] }));
ftA.ws.send(JSON.stringify({ type: 'file-offer', to: wFtB.selfId, transferId: 'batch-3', name: 'a', size: 1, files: [] }));
ftA.ws.send(JSON.stringify({
  type: 'file-offer', to: wFtB.selfId, transferId: 'batch-4', name: 'a', size: 33,
  files: Array.from({ length: 33 }, (_, i) => ({ name: `f${i}`, size: 1 })),
}));
ftA.ws.send(JSON.stringify({
  type: 'file-offer', to: wFtB.selfId, transferId: 'batch-5', name: 'a', size: 2,
  files: [{ name: 'a', size: 1 }, { name: 'b', size: -1 }],
}));
await wait(200);
check(
  'invalid batches (1 entry / empty / 33 entries / one bad size) are dropped whole',
  ftB.events.filter((ev) => ev.type === 'file-offer').length === ftBBatchesBefore,
);

// A keyed Space's offer is a sealed box: relayed as it is, with no name or size
// beside it, and dropped past its bound.
const OFFER_BOX = 'QUJD'.repeat(20);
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
check(
  'file-fetch-signal relayed verbatim with its request id preserved',
  ftB.events.some(
    (ev) => ev.type === 'file-fetch-signal' && ev.from === wFtA.selfId && ev.requestId === 'pull-1' && ev.sdp && ev.sdp.type === 'offer' && ev.sdp.sdp === 'v=0 fake',
  ),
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

// soundboard-fetch-signal carries the request's own id and relays sdp/candidate verbatim.
ftB.ws.send(
  JSON.stringify({
    type: 'soundboard-fetch-signal',
    to: wFtA.selfId,
    requestId: 'req-1',
    sdp: { type: 'answer', sdp: 'v=0 fake-answer' },
  }),
);
await wait(200);
check(
  'soundboard-fetch-signal relayed verbatim with its request id preserved',
  ftA.events.some(
    (ev) =>
      ev.type === 'soundboard-fetch-signal' &&
      ev.from === wFtB.selfId &&
      ev.requestId === 'req-1' &&
      ev.sdp &&
      ev.sdp.type === 'answer' &&
      ev.sdp.sdp === 'v=0 fake-answer',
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

ftB.ws.send(
  JSON.stringify({
    type: 'chat-image-fetch-signal',
    to: wFtA.selfId,
    requestId: 'img-1',
    sdp: { type: 'answer', sdp: 'v=0 fake-image-answer' },
  }),
);
await wait(200);
check(
  'chat-image-fetch-signal relayed verbatim with its request id preserved',
  ftA.events.some(
    (ev) =>
      ev.type === 'chat-image-fetch-signal' &&
      ev.from === wFtB.selfId &&
      ev.requestId === 'img-1' &&
      ev.sdp &&
      ev.sdp.sdp === 'v=0 fake-image-answer',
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
const m1 = client('ModOne', { room: MOD_ROOM, spaceId: MOD_SPACE, userId: 'uid-m1' });
const wm1 = await m1.ready;
check('first joiner welcome names self as moderator', wm1.moderatorId === wm1.selfId);
check('fresh space welcome omits spaceSwitches/bannedUsers without a record',
  !('spaceSwitches' in wm1) && !('bannedUsers' in wm1));
check('fresh space welcome carries empty lockedRooms', Array.isArray(wm1.lockedRooms) && wm1.lockedRooms.length === 0);

const m2 = client('ModTwo', { room: MOD_ROOM, spaceId: MOD_SPACE, userId: 'uid-m2' });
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

const m3a = client('ModThreeA', { room: MOD_ROOM, spaceId: MOD_SPACE, userId: 'uid-m3' });
const wm3a = await m3a.ready;
await wait(100);
check('join into a locked room -> lobby welcome + kicked room-locked, connection kept',
  wm3a.type === 'welcome' && wm3a.peers.length === 0 && m3a.ws.readyState === WebSocket.OPEN &&
  m3a.events.some((ev) => ev.type === 'kicked' && ev.scope === 'room' && ev.room === MOD_ROOM && ev.reason === 'room-locked'));
m3a.ws.close();

const m3 = client('ModThree', { room: null, spaceId: MOD_SPACE, userId: 'uid-m3' });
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
const lk1 = client('LockOne', { room: LOCK_ROOM, spaceId: MOD_SPACE, userId: 'uid-lk1' });
await lk1.ready;
const lk2 = client('LockTwo', { room: LOCK_ROOM, spaceId: MOD_SPACE, userId: 'uid-lk2' });
await lk2.ready;
lk1.ws.send(JSON.stringify({ type: 'set-room-lock', room: LOCK_ROOM, locked: true }));
await wait(150);

lk2.ws.close();
await wait(150);
const lk2back = client('LockTwoBack', { room: LOCK_ROOM, spaceId: MOD_SPACE, userId: 'uid-lk2' });
const wlk2back = await lk2back.ready;
await wait(100);
check('someone inside when the room was locked can reconnect into it',
  wlk2back.type === 'welcome' && wlk2back.peers.some((p) => p.userId === 'uid-lk1') &&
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

m2.ws.send(JSON.stringify({ type: 'set-soundboard-mute', userId: 'uid-m3', muted: true }));
await wait(150);
const muteState = (ev) => ev.type === 'soundboard-mute-state' && ev.userId === 'uid-m3';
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

m2.ws.send(JSON.stringify({ type: 'set-soundboard-mute', userId: 'uid-m3', muted: false }));
await wait(150);
const beforeUnmutedTrigger = sbCount(m2);
m3.ws.send(sbTrigger());
await wait(150);
check('unmuting restores the user', sbCount(m2) === beforeUnmutedTrigger + 1);

const beforeM3Mute = m2.events.length;
m3.ws.send(JSON.stringify({ type: 'set-soundboard-mute', userId: 'uid-m2', muted: true }));
await wait(150);
check('non-mod set-soundboard-mute is silently ignored',
  !m2.events.slice(beforeM3Mute).some((ev) => ev.type === 'soundboard-mute-state'));

const m4 = client('ModFour', { room: MOD_ROOM, spaceId: MOD_SPACE, userId: 'uid-m4' });
const wm4 = await m4.ready;
check("a mid-joiner inherits the room's soundboard mutes from welcome", Array.isArray(wm4.mutedSoundboards));
m4.ws.close();
await wait(150);

// (3) Owner authority: claim, then a cross-room kick-from-room.
const modOwner = client('ModOwner', { room: null, spaceId: MOD_SPACE, userId: 'uid-mod-owner' });
await modOwner.ready;
modOwner.ws.send(JSON.stringify({ type: 'claim-ownership' }));
await wait(150);

// A mod's space-scoped actions are denied (m2 is mod but not owner).
const beforeModBan = m2.events.length;
m2.ws.send(JSON.stringify({ type: 'ban-user', userId: 'uid-m3' }));
m2.ws.send(JSON.stringify({ type: 'kick-user', userId: 'uid-m3', scope: 'space' }));
await wait(150);
check('mod ban-user / kick-space are silently ignored',
  !m2.events.slice(beforeModBan).some((ev) => ev.type === 'ban-state') &&
  !m3.events.some((ev) => ev.type === 'kicked'));

modOwner.ws.send(JSON.stringify({ type: 'kick-user', userId: 'uid-m3', scope: 'room' }));
await wait(200);
check('room-kick target receives kicked scope:room with the bare room id',
  m3.events.some((ev) => ev.type === 'kicked' && ev.scope === 'room' && ev.room === MOD_ROOM));
check('room-kick target gets an empty-peers lobby welcome (space connection survives)',
  m3.events.filter((ev) => ev.type === 'welcome').length === 3 &&
  m3.events.filter((ev) => ev.type === 'welcome')[2].peers.length === 0);
check('room broadcasts peer-left for the kicked member',
  m2.events.some((ev) => ev.type === 'peer-left' && ev.peerId === wm3.selfId));

// (4) Ban: target is closed out, evicted from the roster, and denied on rejoin.
modOwner.ws.send(JSON.stringify({ type: 'ban-user', userId: 'uid-m3' }));
await wait(250);
check('ban target receives kicked scope:space reason:banned, naming the Space',
  m3.events.some((ev) => ev.type === 'kicked' && ev.scope === 'space' && ev.spaceId === MOD_SPACE && ev.reason === 'banned'));
check('ban target socket is closed by the server', m3.ws.readyState === WebSocket.CLOSED || m3.ws.readyState === WebSocket.CLOSING);
check('bystanders receive ban-state listing the banned user',
  m2.events.some((ev) => ev.type === 'ban-state' && ev.bannedUsers?.some((b) => b.userId === 'uid-m3' && b.displayName === 'ModThree')));
check('bystanders receive space-peer-remove for the banned user',
  m2.events.some((ev) => ev.type === 'space-peer-remove' && ev.userId === 'uid-m3'));

const m3banned = client('ModThreeBanned', { room: null, spaceId: MOD_SPACE, userId: 'uid-m3' });
const wm3banned = await m3banned.ready;
check('banned userId rejoin -> join-denied banned', wm3banned.type === 'join-denied' && wm3banned.reason === 'banned');
m3banned.ws.close();

modOwner.ws.send(JSON.stringify({ type: 'unban-user', userId: 'uid-m3' }));
await wait(150);
check('unban broadcasts ban-state without the user',
  m2.events.some((ev) => ev.type === 'ban-state' && Array.isArray(ev.bannedUsers) && !ev.bannedUsers.some((b) => b.userId === 'uid-m3')));

const m3back = client('ModThreeBack', { room: null, spaceId: MOD_SPACE, userId: 'uid-m3' });
const wm3back = await m3back.ready;
check('unbanned userId can rejoin', wm3back.type === 'welcome');

// (5) Space lock: newcomers denied; recently-present members and the owner get in.
modOwner.ws.send(JSON.stringify({ type: 'set-space-switch', name: 'locked', on: true }));
await wait(150);
check('space-switch-state (locked) broadcast to members',
  m2.events.some((ev) => ev.type === 'space-switch-state' && ev.spaceId === MOD_SPACE && ev.name === 'locked' && ev.on === true));

const newcomer = client('Newcomer', { room: null, spaceId: MOD_SPACE, userId: 'uid-brand-new' });
const wNewcomer = await newcomer.ready;
check('locked space rejects a brand-new userId -> join-denied space-locked',
  wNewcomer.type === 'join-denied' && wNewcomer.reason === 'space-locked');
newcomer.ws.close();

m3back.ws.close();
await wait(150);
const m3return = client('ModThreeReturn', { room: null, spaceId: MOD_SPACE, userId: 'uid-m3' });
const wm3return = await m3return.ready;
check('locked space admits a recently-present (<10 min) member', wm3return.type === 'welcome');
check('locked space welcome carries the lock', wm3return.spaceSwitches?.locked === true);
m3return.ws.close();

modOwner.ws.send(JSON.stringify({ type: 'set-space-switch', name: 'locked', on: false }));
await wait(150);

// (6) Transfer of ownership: new owner gains set-banner, old owner loses it.
modOwner.ws.send(JSON.stringify({ type: 'transfer-ownership', toUserId: 'uid-m2' }));
await wait(150);
const m2IsOwner = (ev) => ev.type === 'owner-state' && ev.spaceId === MOD_SPACE && ev.ownerId === 'uid-m2';
check('transfer broadcasts owner-state naming the new owner (both ends)',
  modOwner.events.some(m2IsOwner) && m2.events.some(m2IsOwner));

const beforeOldOwnerBanner = m2.events.length;
modOwner.ws.send(JSON.stringify({ type: 'set-banner', bannerDataUrl: VALID_BANNER }));
await wait(150);
check('old owner set-banner is a no-op after the transfer',
  !m2.events.slice(beforeOldOwnerBanner).some((ev) => ev.type === 'banner-state'));

m2.ws.send(JSON.stringify({ type: 'set-banner', bannerDataUrl: VALID_BANNER }));
await wait(150);
check('new owner set-banner broadcasts banner-state',
  modOwner.events.some((ev) => ev.type === 'banner-state' && ev.updatedBy === 'uid-m2'));

m2.ws.close();
m3.ws.close();
modOwner.ws.close();
await wait(100);

// (7) Seed: on a fresh space, the confirmed owner's persisted bans + lock are
// adopted; a non-owner's seed is ignored.
const SEED_SPACE = 'seed-space';
const seedOwner = client('SeedOwner', { room: null, spaceId: SEED_SPACE, userId: 'uid-seed-owner' });
await seedOwner.ready;
seedOwner.ws.send(JSON.stringify({ type: 'claim-ownership' }));
await wait(150);
seedOwner.ws.send(JSON.stringify({
  type: 'seed-moderation',
  bannedUsers: [{ userId: 'uid-seed-banned', displayName: 'Banned Guy' }],
  switches: { locked: true },
}));
await wait(150);

const seedBanned = client('SeedBanned', { room: null, spaceId: SEED_SPACE, userId: 'uid-seed-banned' });
const wSeedBanned = await seedBanned.ready;
check('seeded ban denies the banned userId on join', wSeedBanned.type === 'join-denied' && wSeedBanned.reason === 'banned');
seedBanned.ws.close();

const seedNewcomer = client('SeedNewcomer', { room: null, spaceId: SEED_SPACE, userId: 'uid-seed-new' });
const wSeedNewcomer = await seedNewcomer.ready;
check('seeded space lock denies a newcomer', wSeedNewcomer.type === 'join-denied' && wSeedNewcomer.reason === 'space-locked');
seedNewcomer.ws.close();
seedOwner.ws.close();
await wait(100);

const SEED2_SPACE = 'seed-space-2';
const s2Owner = client('Seed2Owner', { room: null, spaceId: SEED2_SPACE, userId: 'uid-s2-owner' });
await s2Owner.ready;
s2Owner.ws.send(JSON.stringify({ type: 'claim-ownership' }));
await wait(150);
const s2NonOwner = client('Seed2NonOwner', { room: null, spaceId: SEED2_SPACE, userId: 'uid-s2-other' });
await s2NonOwner.ready;
s2NonOwner.ws.send(JSON.stringify({
  type: 'seed-moderation',
  bannedUsers: [{ userId: 'uid-s2-victim', displayName: 'Victim' }],
  switches: { locked: true },
}));
await wait(150);
const s2Victim = client('Seed2Victim', { room: null, spaceId: SEED2_SPACE, userId: 'uid-s2-victim' });
const wS2Victim = await s2Victim.ready;
check("a non-owner's seed-moderation is ignored (victim joins fine)", wS2Victim.type === 'welcome');
s2Owner.ws.close();
s2NonOwner.ws.close();
s2Victim.ws.close();
await wait(100);

// Phase 9: Room/space governance; update-rooms is validated server-side
// (owner manages everything; a member holds ONE self-created room), the wire
// spaceId is ignored, and rename-space is owner-gated. Fresh space ids again.
const GOV_SPACE = 'gov-space';
const GOV_ROOMS = [{ id: 'general', label: 'General', icon: 'chat-bubble' }];

const govOwner = client('GovOwner', { room: null, spaceId: GOV_SPACE, userId: 'uid-gov-owner', rooms: GOV_ROOMS });
await govOwner.ready;
const govUser = client('GovUser', { room: null, spaceId: GOV_SPACE, userId: 'uid-gov-user' });
await govUser.ready;

// Unowned space is strict: a member can't touch the seeded room list yet.
const beforeUnowned = govOwner.events.length;
govUser.ws.send(JSON.stringify({ type: 'update-rooms', spaceId: GOV_SPACE, rooms: [{ ...GOV_ROOMS[0], label: 'Hax' }] }));
await wait(150);
check('unowned space: member rename of a seeded room is denied (strict until claimed)',
  !govOwner.events.slice(beforeUnowned).some((ev) => ev.type === 'rooms-updated'));
check('denied update-rooms resyncs the sender with the authoritative list',
  govUser.events.some((ev) => ev.type === 'rooms-updated' && ev.rooms.length === 1 && ev.rooms[0].label === 'General'));

govOwner.ws.send(JSON.stringify({ type: 'claim-ownership' }));
await wait(150);

// Non-owner rename-space is a silent no-op; the owner's goes through. The Space
// id (invite code) never changes; only the name, which Phase 12 covers sticking.
govUser.ws.send(JSON.stringify({ type: 'rename-space', spaceId: GOV_SPACE, newSpaceName: 'Hax' }));
await wait(150);
check('non-owner rename-space is silently ignored',
  !govOwner.events.some((ev) => ev.type === 'space-renamed'));
govOwner.ws.send(JSON.stringify({ type: 'rename-space', spaceId: GOV_SPACE, newSpaceName: 'Gov 2' }));
await wait(150);
check('owner rename-space broadcasts space-renamed with the SAME space id',
  govUser.events.some((ev) => ev.type === 'space-renamed' && ev.spaceId === GOV_SPACE && ev.newSpaceName === 'Gov 2'));

// Member creates their one room; server stamps createdBy (spoof ignored), and
// the wire spaceId is ignored in favor of the connection's space.
govUser.ws.send(JSON.stringify({
  type: 'update-rooms',
  spaceId: 'some-other-space',
  rooms: [...GOV_ROOMS, { id: 'my-room', label: 'My Room', icon: 'sofa', createdBy: 'uid-spoofed' }],
}));
await wait(150);
const myRoomAdded = (ev) =>
  ev.type === 'rooms-updated' && ev.spaceId === GOV_SPACE &&
  ev.rooms.some((r) => r.id === 'my-room' && r.createdBy === 'uid-gov-user');
check('member add of one room broadcasts, keyed to the CONNECTION space, creator-stamped (spoof ignored)',
  govOwner.events.some(myRoomAdded) && govUser.events.some(myRoomAdded));

// A second created room is denied; renaming their own room is fine; touching
// the seeded room or the whole list stays denied.
const beforeSecond = govOwner.events.length;
govUser.ws.send(JSON.stringify({
  type: 'update-rooms', spaceId: GOV_SPACE,
  rooms: [...GOV_ROOMS, { id: 'my-room', label: 'My Room', icon: 'sofa' }, { id: 'second', label: 'Second', icon: 'sofa' }],
}));
await wait(150);
check('member is limited to ONE created room (second add denied)',
  !govOwner.events.slice(beforeSecond).some((ev) => ev.type === 'rooms-updated'));

govUser.ws.send(JSON.stringify({
  type: 'update-rooms', spaceId: GOV_SPACE,
  rooms: [...GOV_ROOMS, { id: 'my-room', label: 'Renamed Mine', icon: 'sofa' }],
}));
await wait(150);
check('member may rename their own created room',
  govOwner.events.some((ev) => ev.type === 'rooms-updated' && ev.rooms.some((r) => r.id === 'my-room' && r.label === 'Renamed Mine')));

const beforeWipe = govOwner.events.length;
govUser.ws.send(JSON.stringify({ type: 'update-rooms', spaceId: GOV_SPACE, rooms: [] }));
await wait(150);
check('member cannot remove the seeded room (wipe denied)',
  !govOwner.events.slice(beforeWipe).some((ev) => ev.type === 'rooms-updated'));

// The owner can remove the member's room; the freed quota lets them create again.
govOwner.ws.send(JSON.stringify({ type: 'update-rooms', spaceId: GOV_SPACE, rooms: GOV_ROOMS }));
await wait(150);
check('owner may remove a member-created room',
  govUser.events.some((ev) => ev.type === 'rooms-updated' && ev.rooms.length === 1 && ev.rooms[0].id === 'general'));
govUser.ws.send(JSON.stringify({
  type: 'update-rooms', spaceId: GOV_SPACE,
  rooms: [...GOV_ROOMS, { id: 'my-room-2', label: 'Mine Again', icon: 'sofa' }],
}));
await wait(150);
check('quota frees after removal: member may create again',
  govOwner.events.some((ev) => ev.type === 'rooms-updated' && ev.rooms.some((r) => r.id === 'my-room-2' && r.createdBy === 'uid-gov-user')));

// User limit: saved on the room, governed like its name, enforced for everyone.
const MINE_AGAIN = { id: 'my-room-2', label: 'Mine Again', icon: 'sofa' };
govOwner.ws.send(JSON.stringify({ type: 'update-rooms', spaceId: GOV_SPACE, rooms: [{ ...GOV_ROOMS[0], userLimit: 2 }, MINE_AGAIN] }));
await wait(150);
check('owner sets a user limit and rooms-updated carries it',
  govUser.events.some((ev) => ev.type === 'rooms-updated' && ev.rooms.some((r) => r.id === 'general' && r.userLimit === 2)));

const beforeLimitHack = govOwner.events.length;
govUser.ws.send(JSON.stringify({ type: 'update-rooms', spaceId: GOV_SPACE, rooms: [{ ...GOV_ROOMS[0], userLimit: 7 }, MINE_AGAIN] }));
await wait(150);
check("member cannot change the user limit of a room they don't manage",
  !govOwner.events.slice(beforeLimitHack).some((ev) => ev.type === 'rooms-updated'));

const lim1 = client('LimitOne', { room: 'general', spaceId: GOV_SPACE, userId: 'uid-lim1' });
await lim1.ready;
const lim2 = client('LimitTwo', { room: 'general', spaceId: GOV_SPACE, userId: 'uid-lim2' });
await lim2.ready;
const lim3 = client('LimitThree', { room: null, spaceId: GOV_SPACE, userId: 'uid-lim3' });
await lim3.ready;
lim3.ws.send(JSON.stringify({ type: 'join-room', room: 'general' }));
await wait(150);
check('a room at its user limit refuses the next person with room-full, connection kept',
  lim3.events.some((ev) => ev.type === 'kicked' && ev.scope === 'room' && ev.room === 'general' && ev.reason === 'room-full') &&
  lim3.ws.readyState === WebSocket.OPEN);
const lastLim3 = govOwner.events.filter((ev) => ev.type === 'space-peer-update' && ev.presence.peer.userId === 'uid-lim3').at(-1);
check('a refused person never shows as being in that room', lastLim3?.presence.roomId === null);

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
  type: 'update-rooms', spaceId: GOV_SPACE,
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
govOwner.ws.send(JSON.stringify({ type: 'update-rooms', spaceId: GOV_SPACE, rooms: [{ ...LIMITED, featuresOff: ['chat'] }, MINE_AGAIN] }));
await wait(150);
sendAll(lim1);
await wait(150);
check('with only chat off, a message is dropped while a reaction and a trigger still go through',
  JSON.stringify([chatCount(lim2, false), chatCount(lim2, true), sbCount(lim2)]) ===
  JSON.stringify([beforeChatOnly[0], beforeChatOnly[1] + 1, beforeChatOnly[2] + 1]));

const beforeFeatureHack = govOwner.events.length;
govUser.ws.send(JSON.stringify({ type: 'update-rooms', spaceId: GOV_SPACE, rooms: [LIMITED, MINE_AGAIN] }));
await wait(150);
check("member cannot switch the features of a room they don't manage",
  !govOwner.events.slice(beforeFeatureHack).some((ev) => ev.type === 'rooms-updated'));

// Deleting an occupied room moves the people inside out, rather than leaving
// them in a room nobody's list shows any more.
const lim1WelcomesBefore = lim1.events.filter((ev) => ev.type === 'welcome').length;
govOwner.ws.send(JSON.stringify({ type: 'update-rooms', spaceId: GOV_SPACE, rooms: [MINE_AGAIN] }));
await wait(200);
const lim1Welcomes = lim1.events.filter((ev) => ev.type === 'welcome');
check('deleting an occupied room sends its occupants kicked room-deleted and a lobby welcome',
  lim1.events.some((ev) => ev.type === 'kicked' && ev.scope === 'room' && ev.room === 'general' && ev.reason === 'room-deleted') &&
  lim1Welcomes.length === lim1WelcomesBefore + 1 && lim1Welcomes.at(-1).peers.length === 0);
lim1.ws.close();
lim2.ws.close();
lim3.ws.close();

govOwner.ws.close();
govUser.ws.close();

// The room list is sticky like the name: it carries saved room settings, so a
// joiner's stale local copy must not re-seed it once the Space has emptied.
await wait(150);
const govBack = client('GovBack', { room: null, spaceId: GOV_SPACE, userId: 'uid-gov-back', rooms: GOV_ROOMS });
const wGovBack = await govBack.ready;
check("the server keeps an emptied Space's room list over a joiner's stale copy",
  wGovBack.rooms.length === 1 && wGovBack.rooms[0].id === 'my-room-2' && wGovBack.rooms[0].createdBy === 'uid-gov-user');
govBack.ws.close();
await wait(100);

// Phase 10: Identity binding; a userId, once claimed with a token, can only be
// re-claimed by presenting that same token. Every member can read every other
// member's userId off presence, and spaceOwners / the canModerate matrix / the
// receiving client's file-transfer trust list all key on it, so without this an
// invited member can simply assert someone else's userId to inherit their
// authority. Sticky map (like spaceOwners/spaceBans), so this too assumes a
// freshly-started server.
const ID_SPACE = 'identity-space';
const ID_ROOM = 'identity-room';
const ID_TOKEN = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const ID_OTHER_TOKEN = '11111111-2222-3333-4444-555555555555';

const idOwner = client('IdOwner', { room: ID_ROOM, spaceId: ID_SPACE, userId: 'uid-id-owner', identityToken: ID_TOKEN });
const wIdOwner = await idOwner.ready;
check('first claim with a token is admitted', wIdOwner.type === 'welcome');

// The impersonation attempt this whole phase exists to stop.
const impostor = client('Impostor', { room: ID_ROOM, spaceId: ID_SPACE, userId: 'uid-id-owner', identityToken: ID_OTHER_TOKEN });
const wImpostor = await impostor.ready;
check('a different token for a bound userId is denied',
  wImpostor.type === 'join-denied' && wImpostor.reason === 'identity-conflict');

// Omitting the field entirely must not slip past the binding either.
const impostor2 = client('Impostor2', { room: ID_ROOM, spaceId: ID_SPACE, userId: 'uid-id-owner', identityToken: null });
const wImpostor2 = await impostor2.ready;
check('a bound userId claimed with NO token is denied',
  wImpostor2.type === 'join-denied' && wImpostor2.reason === 'identity-conflict');

// The rejected joins must not have disturbed the real user: this is what the
// "gate before ghost cleanup" ordering in handleJoin buys. Before that ordering,
// each attempt above would have force-disconnected the legitimate connection.
check('a denied claim leaves the real user connected',
  !idOwner.events.some((ev) => ev.type === 'peer-left' && ev.peerId === wIdOwner.selfId) &&
  idOwner.ws.readyState === WebSocket.OPEN);

// A genuine reconnect still works: same token, same userId.
idOwner.ws.close();
await wait(150);
const idOwnerAgain = client('IdOwner', { room: ID_ROOM, spaceId: ID_SPACE, userId: 'uid-id-owner', identityToken: ID_TOKEN });
const wIdOwnerAgain = await idOwnerAgain.ready;
check('the real owner rejoins with the same token', wIdOwnerAgain.type === 'welcome');

// Bindings are per-space: the same userId is unclaimed elsewhere.
const idElsewhere = client('IdElsewhere', {
  room: ID_ROOM, spaceId: 'identity-space-2', userId: 'uid-id-owner', identityToken: ID_OTHER_TOKEN,
});
const wIdElsewhere = await idElsewhere.ready;
check('bindings are scoped per space', wIdElsewhere.type === 'welcome');

// A join with no usable token is refused even for a userId nobody has claimed,
// and the refusal binds nothing: that userId's first real token still claims it.
const untokened = client('Untokened', { room: ID_ROOM, spaceId: ID_SPACE, userId: 'uid-untokened', identityToken: null });
const wUntokened = await untokened.ready;
check('a join with no token is denied, even for an unclaimed userId',
  wUntokened.type === 'join-denied' && wUntokened.reason === 'identity-conflict');
const shortTok = client('ShortTok', { room: ID_ROOM, spaceId: ID_SPACE, userId: 'uid-untokened', identityToken: 'abc' });
const wShortTok = await shortTok.ready;
check('a too-short token is denied the same way',
  wShortTok.type === 'join-denied' && wShortTok.reason === 'identity-conflict');
const claimed = client('Claimed', { room: ID_ROOM, spaceId: ID_SPACE, userId: 'uid-untokened', identityToken: ID_TOKEN });
const wClaimed = await claimed.ready;
check('a refused join binds nothing, so the first real token still claims the userId', wClaimed.type === 'welcome');

for (const cl of [idOwnerAgain, idElsewhere, untokened, shortTok, claimed]) cl.ws.close();
await wait(100);


// Phase 11: Space backup signaling servers, owner-managed, space-wide, and
// mirrored to every member (the list can't be fetched from the server it exists
// to replace, so it must already be on each client's disk). Sticky like
// spaceOwners/spaceBans, so this too assumes a freshly-started server.
const FB_SPACE = 'fallback-space';
const FB_ROOM = 'fallback-room';

const fbOwner = client('FbOwner', { room: FB_ROOM, spaceId: FB_SPACE, userId: 'uid-fb-owner' });
const wFbOwner = await fbOwner.ready;
// Ownership is an explicit first-claim-wins claim, not implied by joining first.
fbOwner.ws.send(JSON.stringify({ type: 'claim-ownership' }));
await wait(150);
check('fallback space: first joiner welcomes with no backup list',
  wFbOwner.type === 'welcome' && !('fallbackSignalingUrls' in wFbOwner));

const fbMember = client('FbMember', { room: FB_ROOM, spaceId: FB_SPACE, userId: 'uid-fb-member' });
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
const fbLate = client('FbLate', { room: FB_ROOM, spaceId: FB_SPACE, userId: 'uid-fb-late' });
const wFbLate = await fbLate.ready;
check('a mid-joiner receives the current backup list in welcome',
  JSON.stringify(wFbLate.fallbackSignalingUrls) === JSON.stringify(['wss://kept.example.com']));

// The list is space-scoped: an unrelated space is unaffected.
const fbOther = client('FbOther', { room: FB_ROOM, spaceId: 'fallback-other-space', userId: 'uid-fb-other' });
const wFbOther = await fbOther.ready;
check('backup lists are scoped per space',
  !('fallbackSignalingUrls' in wFbOther));

// Owner seed restores the list after a restart wiped it (apply-if-absent).
const seedSpace = 'fallback-seed-space';
const fbSeedOwner = client('FbSeedOwner', { room: FB_ROOM, spaceId: seedSpace, userId: 'uid-fb-seed' });
await fbSeedOwner.ready;
fbSeedOwner.ws.send(JSON.stringify({ type: 'claim-ownership' }));
await wait(150);
fbSeedOwner.ws.send(JSON.stringify({ type: 'seed-moderation', bannedUsers: [], switches: {}, fallbackUrls: ['wss://seeded.example.com'] }));
await wait(150);
const fbSeedWatcher = client('FbSeedWatcher', { room: FB_ROOM, spaceId: seedSpace, userId: 'uid-fb-seed-watch' });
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

const nameOwner = client('NameOwner', { room: NAME_ROOM, spaceId: NAME_SPACE, userId: 'uid-name-owner' });
const wNameOwner = await nameOwner.ready;
check('a space with no name record omits spaceName entirely (omit means keep)',
  !('spaceName' in wNameOwner));
nameOwner.ws.send(JSON.stringify({ type: 'claim-ownership' }));
await wait(150);

// The member is present for the join, then goes offline BEFORE the rename:
// exactly the case that used to strand them on the old name.
const nameMember = client('NameMember', { room: NAME_ROOM, spaceId: NAME_SPACE, userId: 'uid-name-member' });
await nameMember.ready;
await wait(100);
nameMember.ws.close();
await wait(200);

nameOwner.ws.send(JSON.stringify({ type: 'rename-space', spaceId: NAME_SPACE, newSpaceName: 'Renamed While Away' }));
await wait(150);

const nameMemberBack = client('NameMember', { room: NAME_ROOM, spaceId: NAME_SPACE, userId: 'uid-name-member' });
const wNameBack = await nameMemberBack.ready;
check('a member offline at the rename gets the new name from their next welcome',
  wNameBack.spaceName === 'Renamed While Away');

const nameNewcomer = client('NameNewcomer', { room: NAME_ROOM, spaceId: NAME_SPACE, userId: 'uid-name-newcomer' });
const wNameNewcomer = await nameNewcomer.ready;
check('a newcomer joining by invite code gets the current name, not the code slug',
  wNameNewcomer.spaceName === 'Renamed While Away');

// A non-owner rename is already known to broadcast nothing; it must not reach
// the record either, or the next joiner would pick it up anyway.
nameNewcomer.ws.send(JSON.stringify({ type: 'rename-space', spaceId: NAME_SPACE, newSpaceName: 'Hax' }));
await wait(150);
const nameProbe = client('NameProbe', { room: NAME_ROOM, spaceId: NAME_SPACE, userId: 'uid-name-probe' });
const wNameProbe = await nameProbe.ready;
check('a non-owner rename never reaches the stored name', wNameProbe.spaceName === 'Renamed While Away');

check('the name is scoped per space', !('spaceName' in (await client('NameOther', {
  room: NAME_ROOM, spaceId: 'name-other-space', userId: 'uid-name-other',
}).ready)));

// Owner seed restores a name the server has no record of (the restart case).
const nameSeedSpace = 'name-seed-space';
const nameSeedOwner = client('NameSeedOwner', { room: NAME_ROOM, spaceId: nameSeedSpace, userId: 'uid-name-seed' });
await nameSeedOwner.ready;
nameSeedOwner.ws.send(JSON.stringify({ type: 'claim-ownership' }));
await wait(150);
nameSeedOwner.ws.send(JSON.stringify({ type: 'seed-moderation', bannedUsers: [], switches: {}, spaceName: 'Seeded Name' }));
await wait(150);
const nameSeedWatcher = client('NameSeedWatcher', { room: NAME_ROOM, spaceId: nameSeedSpace, userId: 'uid-name-seed-watch' });
const wNameSeedWatcher = await nameSeedWatcher.ready;
check("the owner's seed restores a name the server had no record of",
  wNameSeedWatcher.spaceName === 'Seeded Name');

// Apply-if-absent: a later seed carrying a stale name must not undo a rename.
nameSeedOwner.ws.send(JSON.stringify({ type: 'rename-space', spaceId: nameSeedSpace, newSpaceName: 'Renamed After Seed' }));
await wait(150);
nameSeedOwner.ws.send(JSON.stringify({ type: 'seed-moderation', bannedUsers: [], switches: {}, spaceName: 'Seeded Name' }));
await wait(150);
const nameSeedLate = client('NameSeedLate', { room: NAME_ROOM, spaceId: nameSeedSpace, userId: 'uid-name-seed-late' });
const wNameSeedLate = await nameSeedLate.ready;
check('a stale seed cannot undo a rename the server already recorded',
  wNameSeedLate.spaceName === 'Renamed After Seed');

for (const cl of [nameOwner, nameMemberBack, nameNewcomer, nameProbe, nameSeedOwner, nameSeedWatcher, nameSeedLate]) cl.ws.close();
await wait(100);

// Shared folder: its own directed, space-scoped pull family, the trusted-viewer
// notice that never touches presence, the Everyone-mode delta, and the owner's
// switch that silences all of it.
const FOLDER_SPACE = 'folder-space';
const FOLDER_REV = '0123456789abcdef';
const folderHost = client('FolderHost', { room: 'folder-a', spaceId: FOLDER_SPACE, userId: 'uid-folder-host' });
const wFolderHost = await folderHost.ready;
const folderViewer = client('FolderViewer', { room: 'folder-b', spaceId: FOLDER_SPACE, userId: 'uid-folder-viewer' });
const wFolderViewer = await folderViewer.ready;
const folderOutsider = client('FolderOutsider', { room: 'folder-a', spaceId: 'folder-other-space', userId: 'uid-folder-out' });
await folderOutsider.ready;

const folderRequest = (from, requestId, extra = {}) =>
  from.ws.send(JSON.stringify({ type: 'shared-folder-fetch-request', to: wFolderHost.selfId, requestId, ...extra }));
folderRequest(folderViewer, 'cat-1', { rev: FOLDER_REV });
folderRequest(folderViewer, 'dl-1', { files: [{ path: 'Mods/a.txt', size: 3 }] });
folderRequest(folderViewer, 'dl-bad', { files: [{ path: 'ok.txt', size: 1 }, { path: '../x', size: 1 }] });
folderRequest(folderOutsider, 'cat-x');
await wait(200);
const hostRequests = () => folderHost.events.filter((ev) => ev.type === 'shared-folder-fetch-request');
check('shared-folder catalog request relayed cross-room, from stamped, revision kept',
  hostRequests().some((ev) => ev.requestId === 'cat-1' && ev.from === wFolderViewer.selfId && ev.rev === FOLDER_REV));
check('shared-folder download request relayed with its refs intact',
  hostRequests().some((ev) => ev.requestId === 'dl-1' && ev.files?.length === 1 && ev.files[0].path === 'Mods/a.txt' && ev.files[0].size === 3));
check('a download request with one bad ref is dropped whole', !hostRequests().some((ev) => ev.requestId === 'dl-bad'));
check('shared-folder requests never cross Spaces', !hostRequests().some((ev) => ev.requestId === 'cat-x'));

folderHost.ws.send(JSON.stringify({ type: 'shared-folder-notice', to: wFolderViewer.selfId, shared: true }));
await wait(150);
check('a trusted-viewer notice reaches its target, from stamped',
  folderViewer.events.some((ev) => ev.type === 'shared-folder-notice' && ev.from === wFolderHost.selfId && ev.shared === true));

folderHost.ws.send(JSON.stringify({ type: 'shared-folder-state', shared: true }));
await wait(150);
check('Everyone mode reaches the Space as a delta, with no full presence fan-out',
  folderViewer.events.some((ev) => ev.type === 'space-peer-shared-folder' && ev.userId === 'uid-folder-host' && ev.shared === true) &&
  !folderViewer.events.some((ev) => ev.type === 'space-peer-update' && ev.presence.peer.sharedFolder === true));
const folderLate = client('FolderLate', { room: 'folder-b', spaceId: FOLDER_SPACE, userId: 'uid-folder-late' });
await folderLate.ready;
await wait(100);
check('a later joiner sees the flag in its presence snapshot',
  folderLate.events.some((ev) => ev.type === 'space-presence' &&
    ev.presence.some((entry) => entry.peer.userId === 'uid-folder-host' && entry.peer.sharedFolder === true)));

folderViewer.ws.send(JSON.stringify({ type: 'set-space-switch', name: 'sharedFoldersOff', on: true }));
await wait(150);
check('a non-owner (even a room moderator) cannot switch shared folders off',
  !folderHost.events.some((ev) => ev.type === 'space-switch-state'));
folderHost.ws.send(JSON.stringify({ type: 'claim-ownership' }));
await wait(150);
folderHost.ws.send(JSON.stringify({ type: 'set-space-switch', name: 'sharedFoldersOff', on: true }));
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
const folderMid = client('FolderMid', { room: 'folder-b', spaceId: FOLDER_SPACE, userId: 'uid-folder-mid' });
const wFolderMid = await folderMid.ready;
check('a mid-joiner learns the switch from welcome', wFolderMid.spaceSwitches?.sharedFoldersOff === true);

for (const cl of [folderHost, folderViewer, folderOutsider, folderLate, folderMid]) cl.ws.close();
await wait(100);

// Space chat and the catch-up buffers: a Space line reaches every room and the
// lobby, a room line only its room, and a later joiner's welcome replays both
// (lines only, never reactions).
const CHAT_SPACE = 'chat-space';
const chatIn = client('ChatIn', { room: 'chat-a', spaceId: CHAT_SPACE, userId: 'uid-chat-in' });
await chatIn.ready;
const chatOther = client('ChatOther', { room: 'chat-b', spaceId: CHAT_SPACE, userId: 'uid-chat-other' });
await chatOther.ready;
const chatLobby = client('ChatLobby', { room: null, spaceId: CHAT_SPACE, userId: 'uid-chat-lobby' });
await chatLobby.ready;
chatLobby.ws.send(JSON.stringify({ type: 'chat', box: BOX, mid: 'cl:1', scope: 'space' }));
chatIn.ws.send(JSON.stringify({ type: 'chat', box: BOX, mid: 'ci:1' }));
chatIn.ws.send(JSON.stringify({ type: 'chat', mid: 'ci:r', box: BOX, reaction: true }));
await wait(200);
const sawSpaceLine = (cl) => cl.events.some((ev) => ev.type === 'chat' && ev.mid === 'cl:1' && ev.box === BOX && ev.scope === 'space');
check('a Space line from the lobby reaches members in every room', sawSpaceLine(chatIn) && sawSpaceLine(chatOther));
check('a room line stays in its room', !chatOther.events.some((ev) => ev.type === 'chat' && ev.mid === 'ci:1') &&
  !chatLobby.events.some((ev) => ev.type === 'chat' && ev.mid === 'ci:1'));
const chatLate = client('ChatLate', { room: 'chat-a', spaceId: CHAT_SPACE, userId: 'uid-chat-late' });
const wChatLate = await chatLate.ready;
check('a late joiner is replayed the Space chat', wChatLate.recentSpaceChat?.map((l) => l.mid).join() === 'cl:1' &&
  wChatLate.recentSpaceChat[0].name === 'ChatLobby');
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
check("an edit of someone else's line is relayed stamped with its sender, for receivers to refuse", edits(chatIn).some((ev) => ev.mid === 'ci:1' && ev.userId === 'uid-chat-late'));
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
const wSender = client('WSender', { room: 'w-a', spaceId: WHISPER_SPACE, userId: 'uid-w-sender' });
const wSenderWelcome = await wSender.ready;
const wTarget = client('WTarget', { room: 'w-b', spaceId: WHISPER_SPACE, userId: 'uid-w-target' });
const wTargetWelcome = await wTarget.ready;
const wLobby = client('WLobby', { room: null, spaceId: WHISPER_SPACE, userId: 'uid-w-lobby' });
const wLobbyWelcome = await wLobby.ready;
const wBystander = client('WBystander', { room: 'w-a', spaceId: WHISPER_SPACE, userId: 'uid-w-bystander' });
await wBystander.ready;
// A whisper is a sealed box plus the message key wrapped per recipient session; the server relays the box
// and each session's own wrapped key, unread.
const WRAPPED = Buffer.alloc(60, 9).toString('base64');
const W_KEYS = { [wTargetWelcome.selfId]: WRAPPED, [wLobbyWelcome.selfId]: WRAPPED, 'session-elsewhere': WRAPPED };
wSender.ws.send(JSON.stringify({ type: 'whisper', to: ['uid-w-target', 'uid-w-lobby', 'uid-w-gone'], mid: 'w:1', box: BOX, keys: W_KEYS, text: 'leaked' }));
wSender.ws.send(JSON.stringify({ type: 'whisper', to: ['uid-w-sender'], mid: 'w:2', box: BOX, keys: W_KEYS }));
wSender.ws.send(JSON.stringify({ type: 'whisper', to: ['uid-w-target'], mid: 'w:3', text: 'plain' }));
wSender.ws.send(JSON.stringify({ type: 'whisper', to: ['uid-w-target'], box: BOX, keys: W_KEYS }));
await wait(200);
const whispers = (cl) => cl.events.filter((ev) => ev.type === 'whisper');
const gotW1 = (cl, selfId) => whispers(cl).some((ev) => ev.mid === 'w:1' && ev.from === wSenderWelcome.selfId && ev.userId === 'uid-w-sender' &&
  ev.box === BOX && JSON.stringify(ev.keys) === JSON.stringify({ [selfId]: WRAPPED }) && ev.text === undefined &&
  ev.to.join() === 'uid-w-target,uid-w-lobby,uid-w-gone');
check('a whisper reaches each named member, in another room and in the lobby, stamped, with its full group and only its own key',
  gotW1(wTarget, wTargetWelcome.selfId) && gotW1(wLobby, wLobbyWelcome.selfId));
check("a whisper reaches nobody it doesn't name, not even the sender's room", whispers(wBystander).length === 0 && whispers(wSender).length === 0);
check('a whisper without a box, keys or mid is dropped', whispers(wTarget).length === 1);
check('a whisper to yourself reaches nobody', ![wTarget, wLobby, wBystander, wSender].some((cl) => whispers(cl).some((ev) => ev.mid === 'w:2')));
wSender.ws.send(JSON.stringify({ type: 'whisper', to: ['uid-w-target'], mid: 'w:1', box: BOX, keys: W_KEYS, edit: true }));
await wait(150);
check('a whisper edit is relayed flagged', whispers(wTarget).some((ev) => ev.mid === 'w:1' && ev.edit === true));
const W_PUBLISHED = `${Buffer.alloc(32, 1).toString('base64')}.${Buffer.alloc(32, 2).toString('base64')}`;
wTarget.ws.send(JSON.stringify({ type: 'whisper-state', off: true, key: W_PUBLISHED }));
await wait(150);
check('switching whispers off reaches the Space as a delta',
  wLobby.events.some((ev) => ev.type === 'space-peer-whispers' && ev.userId === 'uid-w-target' && ev.off === true && ev.key === W_PUBLISHED));

for (const cl of [wSender, wTarget, wLobby, wBystander]) cl.ws.close();
await wait(100);

// Rolls: the server rolls and mints the mid, the sender gets its own roll back,
// a late joiner is replayed it, a whisper roll reaches its thread alone, a roll
// cannot be edited, and a burst past three is dropped.
const ROLL_SPACE = 'roll-space';
const SPEC = { count: 2, sides: 6, modifier: 3 };
const rAda = client('RAda', { room: 'r-a', spaceId: ROLL_SPACE, userId: 'uid-r-ada' });
const wRAda = await rAda.ready;
const rBob = client('RBob', { room: 'r-a', spaceId: ROLL_SPACE, userId: 'uid-r-bob' });
await rBob.ready;
const rCy = client('RCy', { room: null, spaceId: ROLL_SPACE, userId: 'uid-r-cy' });
await rCy.ready;
check('a fresh-join welcome says the server rolls', wRAda.serverRolls === true);
const rolls = (cl) => cl.events.filter((ev) => ev.type === 'roll');
rAda.ws.send(JSON.stringify({ type: 'roll', spec: SPEC, mid: 'chosen', values: [6, 6], replyTo: 'x:1' }));
await wait(200);
const [adaRoll] = rolls(rAda);
check('the room and the sender get the same server roll under a minted mid',
  adaRoll?.mid !== 'chosen' && /^[0-9a-f-]{36}$/.test(adaRoll?.mid ?? '') && adaRoll.room === 'r-a' && adaRoll.replyTo === 'x:1' &&
  adaRoll.roll.values.length === 2 && adaRoll.roll.values.every((v) => v >= 1 && v <= 6) &&
  JSON.stringify(rolls(rBob)) === JSON.stringify([adaRoll]) && rolls(rCy).length === 0);
const rLate = client('RLate', { room: 'r-a', spaceId: ROLL_SPACE, userId: 'uid-r-late' });
const wRLate = await rLate.ready;
check('a late joiner is replayed the roll with its values',
  wRLate.recentRoomChat?.length === 1 && wRLate.recentRoomChat[0].mid === adaRoll?.mid &&
  JSON.stringify(wRLate.recentRoomChat[0].roll) === JSON.stringify(adaRoll?.roll) && wRLate.recentRoomChat[0].box === undefined);
rAda.ws.send(JSON.stringify({ type: 'chat', box: BOX, mid: adaRoll?.mid, edit: true }));
rBob.ws.send(JSON.stringify({ type: 'roll', spec: SPEC, to: ['uid-r-cy'] }));
await wait(200);
check('an edit naming a roll is not relayed', !rBob.events.some((ev) => ev.type === 'chat' && ev.edit === true));
const [bobWhisper] = rolls(rCy);
check('a whisper roll reaches the named member and the sender alone',
  bobWhisper?.to?.join() === 'uid-r-cy' && rolls(rBob).some((ev) => ev.mid === bobWhisper.mid) &&
  !rolls(rAda).some((ev) => ev.mid === bobWhisper.mid) && !rolls(rLate).some((ev) => ev.mid === bobWhisper.mid));
for (let i = 0; i < 3; i++) rAda.ws.send(JSON.stringify({ type: 'roll', spec: SPEC, scope: 'space' }));
await wait(200);
check('a roll past the burst is dropped', rolls(rCy).filter((ev) => ev.scope === 'space').length === 2);

for (const cl of [rAda, rBob, rCy, rLate]) cl.ws.close();
await wait(100);

// Space move: the owner's sealed move reaches each other session with its own key alone,
// and the old Space then refuses every join, the owner's included.
const MOVE_SPACE = 'move-space-smoke';
const mvOwner = client('MvOwner', { room: null, spaceId: MOVE_SPACE, userId: 'uid-mv-owner' });
const wMvOwner = await mvOwner.ready;
mvOwner.ws.send(JSON.stringify({ type: 'claim-ownership' }));
await wait(100);
const mvBob = client('MvBob', { room: null, spaceId: MOVE_SPACE, userId: 'uid-mv-bob' });
const wMvBob = await mvBob.ready;
const mvCy = client('MvCy', { room: null, spaceId: MOVE_SPACE, userId: 'uid-mv-cy' });
await mvCy.ready;
check('a fresh-join welcome advertises the Space move', wMvOwner.spaceMove === true);
const MV_WRAP = Buffer.alloc(60, 9).toString('base64');
mvBob.ws.send(JSON.stringify({ type: 'move-space', mid: 'mv:0', box: BOX, keys: { [wMvBob.selfId]: MV_WRAP } }));
await wait(100);
check("a member's move is ignored", !mvCy.events.some((ev) => ev.type === 'space-moved') && !mvOwner.events.some((ev) => ev.type === 'space-moved'));
mvOwner.ws.send(JSON.stringify({ type: 'move-space', mid: 'mv:1', box: BOX, keys: { [wMvBob.selfId]: MV_WRAP } }));
await wait(200);
const bobMoved = mvBob.events.find((ev) => ev.type === 'space-moved');
check("the owner's move reaches a keyed session, stamped, with only its own key",
  bobMoved?.userId === 'uid-mv-owner' && bobMoved.from === wMvOwner.selfId && bobMoved.mid === 'mv:1' &&
  JSON.stringify(bobMoved.keys) === JSON.stringify({ [wMvBob.selfId]: MV_WRAP }));
check('a session with no wrapped key is not told', !mvCy.events.some((ev) => ev.type === 'space-moved'));
for (const cl of [mvOwner, mvBob, mvCy]) cl.ws.close();
await wait(100);
const mvBack = client('MvOwner', { room: null, spaceId: MOVE_SPACE, userId: 'uid-mv-owner' });
const wMvBack = await mvBack.ready;
check('the moved Space refuses even its owner -> join-denied space-moved', wMvBack.type === 'join-denied' && wMvBack.reason === 'space-moved');
mvBack.ws.close();
await wait(100);

for (const cl of [a, c, d, e]) cl.ws.close();
await wait(100);

console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
