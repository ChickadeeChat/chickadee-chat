import { KeyRound } from 'lucide-react';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  ROLL_SEED_BYTES,
  isSingleEmoji,
  openedSignal,
  rollFromSeed,
  sanitizeChatBody,
  sanitizeRollBody,
  unopenedRoom,
  type ChatBody,
  type ChatReplay,
  type ClientMessage,
  type DiceRoll,
  type DiceSpec,
  type FileOffer,
  type Peer,
  type PeerId,
  type RollBody,
  type RollReplay,
  type ServerMessage,
  type SpaceInfo,
  type SpaceOwnerField,
} from '@chickadee/shared';
import { rollBody, type OpenedRoll } from './chatArrival';
import { SPACE_CHAT_KEY } from './chatTypes';
import type { Signaling } from '../hooks/useSignaling';
import {
  fromBase64,
  handshakeAad,
  lineAad,
  moveAad,
  offerAad,
  openHandshake,
  openInOrder,
  openInOrderBy,
  openLine,
  openBytes,
  openOfferBox,
  openRollBox,
  openWrapped,
  peerAad,
  publishedWhisperKey,
  reactionAad,
  sealBytes,
  sealHandshake,
  sealLine,
  sealOfferBox,
  sealWhisper,
  spaceAad,
  spaceLineKey,
  toBase64,
  verifiedWhisperKey,
  whisperAad,
  type WhisperPeer,
} from './chatCrypto';
import { readCurrentRoom } from './currentRoom';
import { readPresence, subscribePresence, writePresence } from './presence';
import {
  PEER_BOXES,
  PEER_BOX_KINDS,
  SOMEONE,
  SPACE_BOXES,
  SPACE_UNOPENED,
  openedRoom,
  roomBytes,
  type Opened, type PeerBox, type PeerBoxKind, type PeerBoxValue, type SeenPeer, type SeenSpacePresence } from './peerBoxes';
import type { SetMirror } from './localPeer';
import type { SignalingState } from '../hooks/useSignaling';
import { identityOf } from './identity';
import { onSettingChange, readSetting, store } from './settings';
import { activeSpaceKey, onActiveSpaceKey } from './spaceKey';
import { patchSpace, readSpace, type SpacePatch } from './spaceRecord';
import { showToast } from './toasts';

/**
 * The Space cipher: what opens and seals a Space's chat lines, reactions, members' fields, whispers, push offers and its move. It
 * reads the active Space, the current room, the Space key and presence itself,
 * so a caller hands it a wire message or a body and gets one back.
 */

/** `room` is the room slug the server names on a room line. */
type Line = { mid: string; userId: string; box: string; room?: string };
type Scope = 'space' | 'room';
/** `race`: the message arrived for another Space or room, or before we could open it, so it is not the user's to fix and raises no toast. */
type Failure = 'no-key' | 'wrong-key' | 'race';

const NO_KEY = "This Space's chat is encrypted. Ask the Space owner for a new invite code.";
const WRONG_KEY = "Some messages couldn't be decrypted: they were sent with a different invite code.";

/** One toast per Space connection, however many lines fail to open. */
let toastedFor: string | null = null;

/** A fresh Space connection: its first failure toasts again. */
export function resetUndecryptable(): void {
  toastedFor = null;
}

function report(spaceId: string | null, why: Failure): void {
  if (why === 'race') {
    console.warn('chat message dropped: it was for another Space or room, or not yet ours to open');
    return;
  }
  if (toastedFor === spaceId) return;
  toastedFor = spaceId;
  showToast(why === 'no-key' ? NO_KEY : WRONG_KEY, { ms: 6000, icon: KeyRound });
}

/** Where a line arrived: delivery checks it is still where the log it would join lives. */
const arrival = (scope: Scope) => ({ spaceId: readSetting('activeSpaceId'), room: scope === 'room' ? readCurrentRoom() : null });
type Arrival = ReturnType<typeof arrival>;
const movedOn = (at: Arrival, scope: Scope): boolean =>
  readSetting('activeSpaceId') !== at.spaceId || (scope === 'room' && readCurrentRoom() !== at.room);

/** What an entry, line or roll, live or replayed, joins its log under, or why it may not: no Space, another room than ours on arrival, or no key. */
function admit(at: Arrival, scope: Scope, room: string | undefined): { spaceId: string; spaceKey: string } | Failure {
  if (!at.spaceId || (scope === 'room' && (!room || room !== at.room))) return 'race';
  const spaceKey = readSpace(at.spaceId)?.spaceKey;
  return spaceKey ? { spaceId: at.spaceId, spaceKey } : 'no-key';
}

async function open(at: Arrival, scope: Scope, line: Line): Promise<ChatBody | Failure> {
  const admitted = admit(at, scope, line.room);
  if (typeof admitted === 'string') return admitted;
  const { spaceId, spaceKey } = admitted;
  const channel = scope === 'space' ? SPACE_CHAT_KEY : line.room!;
  return (await openLine(await spaceLineKey(spaceKey, spaceId), lineAad(spaceId, channel, line.mid, line.userId), line.box)) ?? 'wrong-key';
}

/** A line that fails to open, or whose Space or room moved on meanwhile, is dropped; only a real failure toasts. */
export function receiveLine(line: Line, scope: Scope, deliver: (body: ChatBody) => void): void {
  const at = arrival(scope);
  openInOrder(open(at, scope, line), (result) => {
    if (movedOn(at, scope)) return;
    if (typeof result === 'string') report(at.spaceId, result);
    else deliver(result);
  });
}

type Roll = Extract<ServerMessage, { type: 'roll' }>;

/** Our own whisper rolls' bodies by mid: we cannot unwrap our own whisper, so the echo is read from here. */
const pendingRolls = new Map<string, RollBody>();

/** The dice a sealed roll landed on: its seed from the box, its nonce from the server. */
async function openRoll(at: Arrival, scope: Scope | 'whisper', r: Roll | RollReplay): Promise<OpenedRoll | Failure> {
  const body = await openRollBody(at, scope, r);
  if (typeof body === 'string') return body;
  const values = await rollFromSeed(body.spec, fromBase64(body.seed), fromBase64(r.nonce));
  return { roll: { spec: body.spec, values }, ...(body.replyTo ? { replyTo: body.replyTo } : {}) };
}

async function openRollBody(at: Arrival, scope: Scope | 'whisper', r: Roll | RollReplay): Promise<RollBody | Failure> {
  if (scope === 'whisper') {
    const msg = r as Roll;
    if (msg.userId !== store.getUserId()) return openIncoming(msg, at.spaceId, 'whisper-roll', sanitizeRollBody);
    const own = pendingRolls.get(msg.mid);
    pendingRolls.delete(msg.mid);
    return own ?? 'race';
  }
  const admitted = admit(at, scope, r.room);
  if (typeof admitted === 'string') return admitted;
  const { spaceId, spaceKey } = admitted;
  const channel = scope === 'space' ? SPACE_CHAT_KEY : r.room!;
  return (await openRollBox(await spaceLineKey(spaceKey, spaceId), lineAad(spaceId, channel, r.mid, r.userId, 'roll'), r.box)) ?? 'wrong-key';
}

/** A roll that fails to open, or whose Space or room moved on meanwhile, is dropped; only a real failure toasts. */
export function receiveRoll(msg: Roll, scope: Scope | 'whisper', deliver: (opened: OpenedRoll) => void): void {
  const checked = scope === 'whisper' ? 'space' : scope;
  const at = arrival(checked);
  openInOrder(openRoll(at, scope, msg), (result) => {
    if (movedOn(at, checked)) return;
    if (typeof result === 'string') return report(at.spaceId, result);
    deliver(result);
  });
}

/** What a member's sealed name opens to under the Space key, else the placeholder. */
async function openName(spaceKey: string | undefined, spaceId: string | null, userId: string, box: string): Promise<string> {
  if (!spaceKey || !spaceId || !box) return SOMEONE;
  const bytes = await openBytes(await spaceLineKey(spaceKey, spaceId), peerAad('name', spaceId, userId), box);
  try {
    return (bytes && PEER_BOXES.name.decode(bytes)?.displayName) || SOMEONE;
  } catch {
    return SOMEONE;
  }
}

/** `deliver` gets a null for each entry that failed, and the whole batch is one failure report. A roll entry's body carries its dice. Each sender's name opens once per batch. */
export function receiveReplay(
  entries: readonly ChatReplay[],
  scope: Scope,
  deliver: (bodies: ((ChatBody & { roll?: DiceRoll }) | null)[], names: string[]) => void,
): void {
  const at = arrival(scope);
  const spaceKey = readSpace(at.spaceId)?.spaceKey;
  const names = new Map<string, Promise<string>>();
  const nameOf = (entry: ChatReplay): Promise<string> => {
    const id = `${entry.userId}\n${entry.nameBox}`;
    let name = names.get(id);
    if (!name) names.set(id, (name = openName(spaceKey, at.spaceId, entry.userId, entry.nameBox)));
    return name;
  };
  const opened = entries.map(async (entry) => {
    if (!('nonce' in entry)) return open(at, scope, entry);
    const rolled = await openRoll(at, scope, entry);
    return typeof rolled === 'string' ? rolled : { ...rollBody(rolled), roll: rolled.roll };
  });
  openInOrder(Promise.all([Promise.all(opened), Promise.all(entries.map(nameOf))]), ([results, senders]) => {
    if (movedOn(at, scope)) return;
    const failure = results.find((r) => typeof r === 'string');
    if (failure) report(at.spaceId, failure);
    deliver(
      results.map((r) => (typeof r === 'string' ? null : r)),
      senders,
    );
  });
}

/** `people`'s sealed names opened under one Space and sealed again for another, so a moved ban list stays readable; '' for one that does not open. */
export async function resealNames<T extends { userId: string; nameBox: string }>(
  people: readonly T[],
  from: { spaceId: string; spaceKey: string },
  to: { spaceId: string; spaceKey: string },
): Promise<T[]> {
  const key = await spaceLineKey(to.spaceKey, to.spaceId);
  return Promise.all(
    people.map(async (p) => {
      const name = await openName(from.spaceKey, from.spaceId, p.userId, p.nameBox);
      const plain = name === SOMEONE ? null : PEER_BOXES.name.encode(name);
      return { ...p, nameBox: plain ? await sealBytes(key, peerAad('name', to.spaceId, p.userId), plain) : '' };
    }),
  );
}

/** The ban list's sealed names, opened when shown and kept nowhere; a name still opening, or that does not, reads as the placeholder. */
export function useOpenedNames(spaceId: string, people: readonly { userId: string; nameBox: string }[]): ReadonlyMap<string, string> {
  const [names, setNames] = useState<ReadonlyMap<string, string>>(() => new Map());
  useEffect(() => {
    let live = true;
    const spaceKey = readSpace(spaceId)?.spaceKey;
    void Promise.all(people.map(async (p) => [p.userId, await openName(spaceKey, spaceId, p.userId, p.nameBox)] as const)).then((pairs) => {
      if (live) setNames(new Map(pairs));
    });
    return () => {
      live = false;
    };
  }, [spaceId, people]);
  return names;
}

/** False, with nothing queued, when there is no Space, channel or key: there is no plaintext fallback. */
export function sendLine(scope: Scope, mid: string, body: ChatBody | RollBody, send: (box: string) => void, kind: 'line' | 'roll' = 'line'): boolean {
  const active = activeSpaceKey();
  const channel = scope === 'space' ? SPACE_CHAT_KEY : readCurrentRoom();
  if (!active || !channel) return false;
  const { spaceId, spaceKey } = active;
  const userId = store.getUserId();
  // Through the inbound chain, so two quick lines leave in the order they were typed.
  const sealed = kind === 'line' ? { ...body, at: Date.now() } : body;
  openInOrder(spaceLineKey(spaceKey, spaceId).then((key) => sealLine(key, lineAad(spaceId, channel, mid, userId, kind), sealed)), send);
  return true;
}

type Reaction = Extract<ServerMessage, { type: 'chat'; reaction: true }>;

/** A reaction opens under the room we are in; one that does not drops silently, since it is a passing particle and a line already reports a bad key. */
export function receiveReaction(msg: Reaction, deliver: (text: string) => void): void {
  const at = arrival('room');
  const admitted = admit(at, 'room', at.room ?? undefined);
  if (typeof admitted === 'string') return;
  const { spaceId, spaceKey } = admitted;
  const opened = spaceLineKey(spaceKey, spaceId).then((key) => openLine(key, reactionAad(spaceId, at.room!, msg.mid, msg.userId), msg.box));
  openInOrder(opened, (body) => {
    if (body && isSingleEmoji(body.text) && !movedOn(at, 'room')) deliver(body.text);
  });
}

/** False, sending nothing, outside a room or without the Space key. */
export function sendReaction(mid: string, text: string, send: (box: string) => void): boolean {
  const active = activeSpaceKey();
  const room = readCurrentRoom();
  if (!active || !room) return false;
  const { spaceId, spaceKey } = active;
  openInOrder(spaceLineKey(spaceKey, spaceId).then((key) => sealLine(key, reactionAad(spaceId, room, mid, store.getUserId()), { text })), send);
  return true;
}

/** Hands `send` the offer sealed under the active Space's key, so the server relays no file name or size; sends nothing without one, since no plain offer exists. */
export function sealOffer(toUserId: string, transferId: string, offer: FileOffer, send: (sealed: { box: string }) => void): void {
  const active = activeSpaceKey();
  if (!active) return;
  const { spaceId, spaceKey } = active;
  const aad = offerAad(spaceId, transferId, store.getUserId(), toUserId);
  void spaceLineKey(spaceKey, spaceId)
    .then((key) => sealOfferBox(key, aad, offer))
    .then((box) => send({ box }));
}

/** Null without a Space key, and for a box that does not open under it. */
export async function openOffer(msg: Extract<ServerMessage, { type: 'file-offer' }>, fromUserId: string): Promise<FileOffer | null> {
  const active = activeSpaceKey();
  if (!active) return null;
  const { spaceId, spaceKey } = active;
  return openOfferBox(await spaceLineKey(spaceKey, spaceId), offerAad(spaceId, msg.transferId, fromUserId, store.getUserId()), msg.box);
}

/**
 * Publishes our whisper key on the `whisper-state` mirror whenever we hold the Space key, whatever
 * `enabled` says: the key is also the proof of holding it, and `off` alone tells peers we cannot be
 * whispered. The key is MAC'd under the Space key, so it waits for it, and a settings write that
 * leaves the active Space's (id, key) alone republishes nothing.
 */
export function useWhisperKeyMirror(setMirror: Signaling['setMirror'], enabled: boolean): void {
  // Apart, because a toggle that briefly cleared the key would read to every peer as losing it.
  const keyRef = useRef('');
  const offRef = useRef(!enabled);
  useEffect(() => {
    offRef.current = !enabled;
    setMirror('whisper-state', { off: !enabled, key: keyRef.current });
  }, [setMirror, enabled]);
  useEffect(() => {
    let published = '';
    let latest = 0;
    const publish = (key: string): void => {
      keyRef.current = key;
      setMirror('whisper-state', { off: offRef.current, key });
    };
    const sync = (): void => {
      const active = activeSpaceKey();
      const userId = store.getUserId();
      const id = active && userId ? active.pair : '';
      if (id === published) return;
      if (published) publish('');
      published = id;
      const mine = ++latest;
      if (!id) return;
      void publishedWhisperKey(active!.spaceKey, active!.spaceId, identityOf(userId, readSetting('identitySeed'))).then((key) => {
        if (mine === latest) publish(key);
      });
    };
    sync();
    const stop = onActiveSpaceKey(sync);
    return () => {
      latest++;
      stop();
    };
  }, [setMirror]);
}

/**
 * Seals one of our fields for the active Space and sets it on the Local Peer, again whenever the Space
 * or its key changes, so a key adopted later reaches peers too; '' without a key. An equal value is not
 * sealed again, since a fresh IV would make its box differ and re-send it to the whole Space.
 */
export function useSealedMirror<K extends PeerBoxKind>(setMirror: SetMirror, kind: K, value: PeerBoxValue<K>): void {
  // Outlives a rerun: an equal value's rerun must not cancel the seal still in flight.
  const last = useRef({ pair: '', value: '', seq: 0 });
  useEffect(() => {
    const { mirror, encode } = PEER_BOXES[kind] as PeerBox<PeerBoxValue<K>>;
    const plain = encode(value);
    const valueKey = typeof value === 'string' ? value : JSON.stringify(value);
    const sync = (): void => {
      const spaceId = readSetting('activeSpaceId');
      if (!spaceId) return;
      const active = activeSpaceKey();
      const spaceKey = active?.spaceKey;
      const userId = store.getUserId();
      const pair = `${spaceId}\n${spaceKey ?? ''}`;
      if (last.current.pair === pair && last.current.value === valueKey) return;
      const seq = ++last.current.seq;
      last.current = { pair, value: valueKey, seq };
      if (!spaceKey || !userId || !plain) return setMirror(mirror, { box: '' });
      void spaceLineKey(spaceKey, spaceId)
        .then((key) => sealBytes(key, peerAad(kind, spaceId, userId), plain))
        .then((box) => {
          if (seq === last.current.seq) setMirror(mirror, { box });
        });
    };
    sync();
    // Not the key signal alone: it stays null from a keyed Space through no Space to a keyless one, whose join must not carry the old box.
    const stops = [onActiveSpaceKey(sync), onSettingChange('activeSpaceId', sync)];
    return () => {
      for (const stop of stops) stop();
    };
  }, [setMirror, kind, value]);
}

/** One box opened, or not, for one session: `fields` null writes the kind's placeholder. */
type Opening = { kind: PeerBoxKind; sessionId: string; box: string; fields: Partial<Opened> | null };

// Each session's box per kind that is opening, or did not open, under the current Space key; one that
// opens leaves it, so a presence reset that drops the opened values opens it again.
const tried = new Map<string, string>();
// Peer objects already scanned under the current key: presence replaces only the entries a message changed, so a speaking edge scans one peer, not the Space.
let boxScanned = new WeakSet<SeenPeer>();
let boxScan: { peers: unknown; spacePresence: unknown; pair: string } = { peers: null, spacePresence: null, pair: '' };

const allPeers = (s: SignalingState): SeenPeer[] => [...s.peers, ...s.spacePresence.map((p) => p.peer)];

async function openPeerBox(spaceKey: string, spaceId: string, kind: PeerBoxKind, peer: SeenPeer, box: string): Promise<Opening> {
  const bytes = await openBytes(await spaceLineKey(spaceKey, spaceId), peerAad(kind, spaceId, peer.userId), box);
  let fields: Partial<Opened> | null = null;
  try {
    fields = bytes && PEER_BOXES[kind].decode(bytes);
  } catch {
    fields = null;
  }
  return { kind, sessionId: peer.id, box, fields };
}

/** Opens every member box not yet opened, then writes them all onto presence at once. */
function openPeerBoxes(): void {
  const active = activeSpaceKey();
  const state = readPresence();
  const pair = active?.pair ?? '';
  if (boxScan.peers === state.peers && boxScan.spacePresence === state.spacePresence && boxScan.pair === pair) return;
  if (boxScan.pair !== pair) {
    tried.clear();
    boxScanned = new WeakSet();
  }
  boxScan = { peers: state.peers, spacePresence: state.spacePresence, pair };
  if (!active) return;
  const { spaceId, spaceKey } = active;
  const opening: Promise<Opening>[] = [];
  const peers = allPeers(state);
  for (const peer of peers) {
    if (boxScanned.has(peer)) continue;
    boxScanned.add(peer);
    for (const kind of PEER_BOX_KINDS) {
      const id = `${kind}\n${peer.id}`;
      const box = peer[PEER_BOXES[kind].field];
      if (!box || peer.opened[kind] || tried.get(id) === box) continue;
      tried.set(id, box);
      opening.push(openPeerBox(spaceKey, spaceId, kind, peer, box));
    }
  }
  if (tried.size > 0) {
    const live = new Set(peers.map((p) => p.id));
    for (const id of tried.keys()) if (!live.has(id.slice(id.indexOf('\n') + 1))) tried.delete(id);
  }
  if (opening.length === 0) return;
  void Promise.all(opening).then((results) => {
    if (boxScan.pair !== pair) return;
    for (const r of results) if (r.fields) tried.delete(`${r.kind}\n${r.sessionId}`);
    writePresence((prev) => withOpened(prev, results));
  });
}

/** Each result onto every entry of its session still carrying that box; the same state when none is. */
function withOpened(state: SignalingState, results: readonly Opening[]): SignalingState {
  const bySession = Map.groupBy(results, (r) => r.sessionId);
  const apply = (peer: SeenPeer): SeenPeer => {
    let next = peer;
    for (const r of bySession.get(peer.id) ?? []) {
      const { field, unopened } = PEER_BOXES[r.kind];
      if (peer[field] !== r.box) continue;
      next = { ...next, ...(r.fields ?? unopened), opened: r.fields ? { ...next.opened, [r.kind]: true } : next.opened };
    }
    return next;
  };
  const peers = state.peers.map(apply);
  const spacePresence = state.spacePresence.map((p) => {
    const peer = apply(p.peer);
    return peer === p.peer ? p : { ...p, peer };
  });
  const changed = peers.some((p, i) => p !== state.peers[i]) || spacePresence.some((p, i) => p !== state.spacePresence[i]);
  return changed ? { ...state, peers, spacePresence } : state;
}

// Registered at import like scanKeys below, so a box opens before anyone asks who is online.
subscribePresence(openPeerBoxes);
onActiveSpaceKey(openPeerBoxes);

const OWNER_FIELDS = Object.keys(SPACE_BOXES) as SpaceOwnerField[];

// Boxes that did not open under a Space key: a later write to the record tries them again only under another key.
const unopenable = new Set<string>();

/** Whether a Space's record holds something to seal (our own value, no box yet) or to open (a box from the server). */
function recordWork(space: SpaceInfo): boolean {
  const key = space.spaceKey;
  if (!key) return false;
  const openable = (box: string | null | undefined): boolean => !!box && !unopenable.has(`${key}\n${box}`);
  return (
    OWNER_FIELDS.some((f) => (space.sealed?.includes(f) ? openable(space.boxes?.[f]) : space.boxes?.[f] === undefined)) ||
    space.rooms.some((r) => (r.sealed ? openable(r.box) : r.box === undefined))
  );
}

const recordRuns = new Map<string, Promise<void>>();

/** Seals what a Space's record holds unsealed and opens what it holds unopened, one run at a time per Space; a send waits on it for its boxes. */
export function sealSpaceRecord(spaceId: string): Promise<void> {
  const run = (recordRuns.get(spaceId) ?? Promise.resolve()).then(() => reconcileRecord(spaceId));
  recordRuns.set(spaceId, run.catch(() => {}));
  return run;
}

async function reconcileRecord(spaceId: string): Promise<void> {
  const space = readSpace(spaceId);
  const spaceKey = space?.spaceKey;
  if (!space || !spaceKey || !recordWork(space)) return;
  const key = await spaceLineKey(spaceKey, spaceId);
  const open = async <T>(box: string, aad: string, decode: (bytes: Uint8Array) => T | null): Promise<T | null> => {
    const bytes = await openBytes(key, aad, box);
    try {
      const value = bytes && decode(bytes);
      if (value) return value;
    } catch {
      // Not a body of this kind: as unopenable as a box under another key.
    }
    unopenable.add(`${spaceKey}\n${box}`);
    return null;
  };

  const fields = await Promise.all(
    OWNER_FIELDS.map(async (field) => {
      const { kind, encode, decode } = SPACE_BOXES[field];
      const box = space.boxes?.[field];
      const aad = spaceAad(kind, spaceId);
      if (space.sealed?.includes(field)) return box ? { field, box, opened: await open(box, aad, decode) } : null;
      if (box !== undefined) return null;
      const value = space[field] ?? null;
      const plain = encode(value);
      return { field, value, sealed: plain ? await sealBytes(key, aad, plain) : null };
    }),
  );
  const rooms = await Promise.all(
    space.rooms.map(async (room) => {
      const aad = spaceAad('room', spaceId, room.id);
      if (room.sealed) return room.box ? { id: room.id, box: room.box, opened: await open(room.box, aad, openedRoom) } : null;
      if (room.box !== undefined) return null;
      return { id: room.id, label: room.label, icon: room.icon, sealed: await sealBytes(key, aad, roomBytes(room)) };
    }),
  );

  // Onto the record as it is now: what changed while this ran is newer than what it read.
  const current = readSpace(spaceId);
  if (!current || current.spaceKey !== spaceKey) return;
  const values: SpacePatch = {};
  const boxes = { ...current.boxes };
  let sealed = current.sealed ?? [];
  for (const r of fields) {
    if (!r) continue;
    if ('opened' in r) {
      if (current.boxes?.[r.field] !== r.box || !sealed.includes(r.field)) continue;
      Object.assign(values, { [r.field]: r.opened ?? SPACE_UNOPENED[r.field] });
      if (r.opened !== null) sealed = sealed.filter((f) => f !== r.field);
    } else if ((current[r.field] ?? null) === r.value && current.boxes?.[r.field] === undefined && !sealed.includes(r.field)) {
      boxes[r.field] = r.sealed;
    }
  }
  const nextRooms = current.rooms.map((room, i) => {
    const r = rooms.find((x) => x?.id === room.id);
    if (!r) return room;
    if ('opened' in r) {
      if (room.box !== r.box || !room.sealed) return room;
      if (!r.opened) return { ...room, ...unopenedRoom(i) };
      const { sealed: _sealed, ...opened } = room;
      return { ...opened, ...r.opened };
    }
    return room.box === undefined && !room.sealed && room.label === r.label && room.icon === r.icon ? { ...room, box: r.sealed } : room;
  });
  patchSpace(spaceId, {
    ...values,
    boxes: Object.keys(boxes).length ? boxes : undefined,
    sealed: sealed.length ? sealed : undefined,
    rooms: nextRooms,
  });
}

function sealRecords(): void {
  for (const space of readSetting('spaces')) if (recordWork(space)) void sealSpaceRecord(space.id);
}

// Registered at import like the member-box opener: an adopted key, a new box from the server and a local edit all reach the record this way.
onSettingChange('spaces', sealRecords);
sealRecords();

type Whisper = Extract<ServerMessage, { type: 'whisper' }>;

async function openIncoming<T>(
  msg: Whisper | Roll,
  spaceId: string | null,
  kind: 'whisper' | 'whisper-roll',
  sanitize: (opened: unknown) => T | null,
): Promise<T | Failure> {
  if (!spaceId) return 'race';
  const spaceKey = readSpace(spaceId)?.spaceKey;
  if (!spaceKey) return 'no-key';
  const { spacePresence, selfId } = readPresence();
  const sender = spacePresence.find((p) => p.peer.id === msg.from)?.peer;
  if (!sender || !selfId) return 'race';
  const published = sender.whisperKey;
  const key = await verifiedWhisperKey(spaceKey, spaceId, msg.userId, published);
  if (!key) return 'wrong-key';
  const keys = msg.keys ?? {};
  if (!Object.hasOwn(keys, selfId)) return 'race';
  const opened = await openWrapped(spaceId, msg.mid, whisperAad(spaceId, msg.mid, msg.userId, msg.to ?? [], kind), msg.box, keys, selfId, { key, published });
  return (opened === null ? null : sanitize(opened)) ?? 'wrong-key';
}

/** A whisper not wrapped for this session, or whose Space moved on while it opened, drops without a toast. */
export function receiveWhisper(msg: Whisper, deliver: (body: ChatBody) => void): void {
  const spaceId = readSetting('activeSpaceId');
  openInOrder(openIncoming(msg, spaceId, 'whisper', sanitizeChatBody), (result) => {
    if (readSetting('activeSpaceId') !== spaceId) return;
    if (typeof result === 'string') return report(spaceId, result);
    deliver(result);
  });
}

export type WhisperUnreachable = 'Offline' | 'Whispers are off' | 'You need the current invite code' | 'Needs the current invite code';

// Whether each published whisper key verifies under the active Space's key; null while the check
// runs. Keyed by everything the answer depends on, so an entry is never stale.
const verdicts = new Map<string, boolean | null>();
const verdictKey = (pair: string, userId: string, published: string): string => `${pair}\n${userId}\n${published}`;
let scanned: { spacePresence: unknown; pair: string } = { spacePresence: null, pair: '' };
let version = 0;
const versionListeners = new Set<() => void>();

function bump(): void {
  version++;
  for (const listener of versionListeners) listener();
}

function scanKeys(): void {
  const active = activeSpaceKey();
  const { spacePresence } = readPresence();
  const pair = active?.pair ?? '';
  if (scanned.spacePresence === spacePresence && scanned.pair === pair) return;
  const pairChanged = scanned.pair !== pair;
  scanned = { spacePresence, pair };
  const wanted = new Set<string>();
  if (active) {
    const { spaceId, spaceKey } = active;
    for (const { peer } of spacePresence) {
      if (!peer.whisperKey) continue;
      const id = verdictKey(pair, peer.userId, peer.whisperKey);
      wanted.add(id);
      if (verdicts.has(id)) continue;
      verdicts.set(id, null);
      void verifiedWhisperKey(spaceKey, spaceId, peer.userId, peer.whisperKey).then((key) => {
        if (!verdicts.has(id)) return;
        verdicts.set(id, key !== null);
        bump();
      });
    }
  }
  for (const id of verdicts.keys()) if (!wanted.has(id)) verdicts.delete(id);
  if (pairChanged) bump();
}

// Registered at import, like lib/videoSubscriptions.ts, so verdicts are in before anyone asks who can be whispered.
subscribePresence(scanKeys);
onActiveSpaceKey(scanKeys);

/** Calls `listener` when a verification lands or the Space key changes. */
export function onLinkVerdicts(listener: () => void): () => void {
  versionListeners.add(listener);
  return () => versionListeners.delete(listener);
}

/** Re-renders when a verification lands or the Space key changes, which `whisperReach` reads. */
export function useWhisperReachVersion(): number {
  return useSyncExternalStore(onLinkVerdicts, () => version);
}

export type LinkVerdict = 'allow' | 'pending' | 'we-lack-key' | 'they-lack-key';

/**
 * Whether a direct connection to `peer` may open: its published whisper key is the proof it holds our
 * Space key, and a direct connection needs both ends to hold it, so without ours nobody links.
 */
export function linkVerdict(peer: Pick<Peer, 'userId' | 'whisperKey'>): LinkVerdict {
  const active = activeSpaceKey();
  if (!active) return 'we-lack-key';
  if (!peer.whisperKey) return 'they-lack-key';
  const verdict = verdicts.get(verdictKey(active.pair, peer.userId, peer.whisperKey));
  return verdict === true ? 'allow' : verdict === false ? 'they-lack-key' : 'pending';
}

/** Null when no member has this session id. */
export function linkVerdictFor(peerId: PeerId): LinkVerdict | null {
  // The room's roster first, as in handshakePeer: after a reconnect the welcome names a peer's new session before the Space roster.
  const { peers, spacePresence } = readPresence();
  const peer = peers.find((p) => p.id === peerId) ?? spacePresence.find((p) => p.peer.id === peerId)?.peer;
  return peer ? linkVerdict(peer) : null;
}

export const allowsDirectLink = (peerId: PeerId): boolean => linkVerdictFor(peerId) === 'allow';

type LinkSummary = { linkable: ReadonlySet<string>; whisperable: ReadonlySet<string>; gates: ReadonlyMap<PeerId, 'ours' | 'theirs'> };
let summary: LinkSummary & { spacePresence: unknown; version: number } = {
  spacePresence: null,
  version: -1,
  linkable: new Set(),
  whisperable: new Set(),
  gates: new Map(),
};

/**
 * The userIds with a live session we may link with, those a whisper reaches, and each peer a key gates as
 * ours or theirs. Cached per roster and verdict version, because presence is written on every speaking edge
 * and the roster survives those by identity.
 */
export function directLinkSummary(spacePresence: readonly SeenSpacePresence[]): LinkSummary {
  if (summary.spacePresence === spacePresence && summary.version === version) return summary;
  const linkable = new Set<string>();
  const whisperable = new Set<string>();
  const gates = new Map<PeerId, 'ours' | 'theirs'>();
  for (const { peer, leftAt } of spacePresence) {
    const verdict = linkVerdict(peer);
    if (verdict === 'allow' && leftAt === undefined) {
      linkable.add(peer.userId);
      if (!peer.whispersOff) whisperable.add(peer.userId);
    } else if (verdict === 'we-lack-key') gates.set(peer.id, 'ours');
    else if (verdict === 'they-lack-key') gates.set(peer.id, 'theirs');
  }
  summary = { spacePresence, version, linkable, whisperable, gates };
  return summary;
}

/** A whisper reaches a member who is online with whispers on and a whisper key that verifies under our Space key; one still being checked is not yet reachable. */
export function whisperReach(userId: string): { reachable: true } | { reachable: false; reason: WhisperUnreachable } {
  const online = readPresence().spacePresence.filter((p) => p.peer.userId === userId && p.leftAt === undefined);
  if (online.length === 0) return { reachable: false, reason: 'Offline' };
  const listening = online.filter((p) => !p.peer.whispersOff);
  if (listening.length === 0) return { reachable: false, reason: 'Whispers are off' };
  const active = activeSpaceKey();
  if (!active) return { reachable: false, reason: 'You need the current invite code' };
  return listening.some((p) => linkVerdict(p.peer) === 'allow')
    ? { reachable: true }
    : { reachable: false, reason: 'Needs the current invite code' };
}

/**
 * Seals `body` once, only when someone is reachable, and wraps its key for every live session of
 * `to` whose key verifies. Returns who it could not seal for, or null, sending nothing, when there
 * is no key or nobody is reachable.
 */
export function sendWhisper(
  to: readonly string[],
  mid: string,
  body: ChatBody | RollBody,
  send: (sealed: { box: string; keys: Record<string, string> }) => void,
  kind: 'whisper' | 'whisper-roll' = 'whisper',
): string[] | null {
  const active = activeSpaceKey();
  if (!active) return null;
  const { spaceId, spaceKey } = active;
  const userId = store.getUserId();
  if (!to.some((member) => whisperReach(member).reachable)) return null;
  const sessions = readPresence().spacePresence.filter((p) => p.leftAt === undefined && !p.peer.whispersOff && to.includes(p.peer.userId));
  openInOrder(
    (async () => {
      const recipients = await wrapTargets(spaceKey, spaceId, sessions);
      const sealed = kind === 'whisper' ? { ...body, at: Date.now() } : body;
      return recipients.length ? sealWhisper(spaceId, mid, whisperAad(spaceId, mid, userId, to, kind), sealed, recipients) : null;
    })(),
    (sealed) => {
      if (sealed) send(sealed);
    },
  );
  return undelivered(to);
}

/**
 * Seals a roll's seed and dice for the server to add its nonce to; false, sending nothing, when `sendLine` or `sendWhisper` refuses.
 * A whisper roll's body waits in `pendingRolls`, since its echo is the only copy we ever see.
 */
export function sendRoll(
  spec: DiceSpec,
  where: { channel: 'space' | 'room' } | { to: string[] },
  replyTo: string | undefined,
  send: (msg: Extract<ClientMessage, { type: 'roll' }>) => void,
): boolean {
  const mid = crypto.randomUUID();
  const body: RollBody = { seed: toBase64(crypto.getRandomValues(new Uint8Array(ROLL_SEED_BYTES))), spec, ...(replyTo ? { replyTo } : {}) };
  if ('to' in where) {
    const { to } = where;
    const sealed = ({ box, keys }: { box: string; keys: Record<string, string> }): void => {
      pendingRolls.set(mid, body);
      send({ type: 'roll', mid, to, box, keys });
    };
    return sendWhisper(to, mid, body, sealed, 'whisper-roll') !== null;
  }
  const space = where.channel === 'space';
  return sendLine(where.channel, mid, body, (box) => send({ type: 'roll', mid, box, ...(space ? { scope: 'space' as const } : {}) }), 'roll');
}

/** The sessions whose published whisper key verifies under the Space key, each ready to have a message key wrapped for it. */
async function wrapTargets(spaceKey: string, spaceId: string, sessions: readonly SeenSpacePresence[]): Promise<(WhisperPeer & { sessionId: string })[]> {
  const recipients: (WhisperPeer & { sessionId: string })[] = [];
  for (const { peer } of sessions) {
    const key = await verifiedWhisperKey(spaceKey, spaceId, peer.userId, peer.whisperKey);
    if (key) recipients.push({ sessionId: peer.id, key, published: peer.whisperKey });
  }
  return recipients;
}

/**
 * Seals the active Space's move for every other live session whose key verifies, whatever its
 * whisper switch; null without a Space key. With nobody to seal for, `keys` is empty.
 */
export async function sealSpaceMove(mid: string, body: object): Promise<{ box: string; keys: Record<string, string> } | null> {
  const active = activeSpaceKey();
  if (!active) return null;
  const { spaceId, spaceKey } = active;
  const { spacePresence, selfId } = readPresence();
  const sessions = spacePresence.filter((p) => p.leftAt === undefined && p.peer.id !== selfId);
  return sealWhisper(spaceId, mid, moveAad(spaceId, mid, store.getUserId()), body, await wrapTargets(spaceKey, spaceId, sessions));
}

/** What a move the active Space's owner sealed for this session holds, still unchecked; null for any other. */
export async function openSpaceMove(msg: Extract<ServerMessage, { type: 'space-moved' }>): Promise<unknown> {
  const active = activeSpaceKey();
  const space = active && readSpace(active.spaceId);
  if (!active || !space?.ownerId || msg.userId !== space.ownerId) return null;
  const { spaceId, spaceKey } = active;
  const { spacePresence, selfId } = readPresence();
  const sender = spacePresence.find((p) => p.peer.id === msg.from)?.peer;
  if (!sender || !selfId) return null;
  const key = await verifiedWhisperKey(spaceKey, spaceId, msg.userId, sender.whisperKey);
  return key ? openWrapped(spaceId, msg.mid, moveAad(spaceId, msg.mid, msg.userId), msg.box, msg.keys, selfId, { key, published: sender.whisperKey }) : null;
}

type Handshake = NonNullable<ReturnType<typeof openedSignal>>;

/** The peer's verified whisper key, or null when we hold no Space key, they are unlisted, or their key does not verify. */
async function handshakePeer(spaceKey: string, spaceId: string, peerId: PeerId): Promise<WhisperPeer | null> {
  // The room's roster first: after a reconnect the welcome names a peer's new session before the Space roster that follows it.
  const { peers, spacePresence } = readPresence();
  const peer = peers.find((p) => p.id === peerId) ?? spacePresence.find((p) => p.peer.id === peerId)?.peer;
  const key = peer && (await verifiedWhisperKey(spaceKey, spaceId, peer.userId, peer.whisperKey));
  return key && peer ? { key, published: peer.whisperKey } : null;
}

/** Seals a handshake payload for session `to` and hands the box to `send`, in call order per (`to`, `requestId`); nothing is sent when no key verifies. */
export function sealSignal(to: PeerId, type: string, requestId: string | null, payload: object, send: (box: string) => void): void {
  const active = activeSpaceKey();
  const { selfId } = readPresence();
  if (!active || !selfId) return;
  const { spaceId, spaceKey } = active;
  const aad = handshakeAad(spaceId, type, requestId ?? '', selfId, to);
  const sealed = handshakePeer(spaceKey, spaceId, to).then((peer) => peer && sealHandshake(spaceId, peer, aad, payload));
  openInOrderBy(JSON.stringify(['seal', to, requestId]), sealed, (box) => box && send(box));
}

/** Opens a box session `from` sealed for us and hands `deliver` its validated payload, in arrival order per (`from`, `requestId`); null for anything that did not open or validate. */
export function openSignal(from: PeerId, type: string, requestId: string | null, box: string, deliver: (payload: Handshake | null) => void): void {
  const active = activeSpaceKey();
  const { selfId } = readPresence();
  const opened = (async () => {
    if (!active || !selfId) return null;
    const peer = await handshakePeer(active.spaceKey, active.spaceId, from);
    return peer && openedSignal(type, await openHandshake(active.spaceId, peer, handshakeAad(active.spaceId, type, requestId ?? '', from, selfId), box));
  })();
  openInOrderBy(JSON.stringify(['open', from, requestId]), opened, deliver);
}

/** The members of `to` with no live session that can be whispered. */
export const undelivered = (to: readonly string[]): string[] => to.filter((member) => !whisperReach(member).reachable);
