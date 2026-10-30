import { KeyRound } from 'lucide-react';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import {
  normalizeEndpoint,
  type ChatBody,
  type CustomStatus,
  type FileOffer,
  type Peer,
  type PeerId,
  type PresenceStatus,
  type RollReplay,
  type ServerMessage,
  type SpacePresence,
  type StatusBody,
} from '@chickadee/shared';
import { isBuiltInEndpoint, rollBody } from './chatArrival';
import { SPACE_CHAT_KEY } from './chatTypes';
import type { Signaling } from '../hooks/useSignaling';
import {
  lineAad,
  moveAad,
  offerAad,
  openInOrder,
  openLine,
  openOfferBox,
  openStatusBox,
  openWhisper,
  openWrapped,
  publishedWhisperKey,
  reactionAad,
  sealLine,
  sealOfferBox,
  sealStatusBox,
  sealWhisper,
  spaceLineKey,
  statusAad,
  verifiedWhisperKey,
  whisperAad,
  type WhisperPeer,
} from './chatCrypto';
import { readCurrentRoom } from './currentRoom';
import { appearsOnline, readPresence, statusKey, subscribePresence, writePresence } from './presence';
import type { SetMirror } from './localPeer';
import type { SignalingState } from '../hooks/useSignaling';
import { onSettingChange, readSetting, store } from './settings';
import { readSpace } from './spaceRecord';
import { threadKey } from './whisper';
import { showToast } from './toasts';

/**
 * The Space cipher: what opens and seals a Space's chat lines, reactions, statuses, whispers, push offers and its move. It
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

/** Whether the connected server is one the app ships with, whose dice a roll can be trusted from. */
function onBuiltInServer(): boolean {
  const config = window.chickadee;
  const builtIn = [config?.signalingUrl, ...(config?.fallbackSignalingUrls ?? [])].flatMap((url) => (url ? [normalizeEndpoint(url) ?? ''] : []));
  return isBuiltInEndpoint(readPresence().endpoint, builtIn);
}

/**
 * A server roll needs no opening, only a line's admission (failing silently: a keyless Space shows no chat)
 * and its ordering and moved-on checks. A whisper roll checks only the Space.
 */
export function receiveRoll(msg: Roll, scope: Scope | 'whisper', deliver: (verified: boolean) => void): void {
  const checked = scope === 'whisper' ? 'space' : scope;
  const at = arrival(checked);
  if (typeof admit(at, checked, msg.room) === 'string') return;
  openInOrder(Promise.resolve(onBuiltInServer()), (verified) => {
    if (movedOn(at, checked)) return;
    if (scope === 'whisper' && msg.userId !== store.getUserId()) reveal(msg.userId, msg.to!, msg.from);
    deliver(verified);
  });
}

/** `deliver` gets a null for each entry that failed, and the whole batch is one failure report; a roll entry fails silently. */
export function receiveReplay(entries: readonly (Line | RollReplay)[], scope: Scope, deliver: (bodies: (ChatBody | null)[], verified: boolean) => void): void {
  const at = arrival(scope);
  const verified = onBuiltInServer();
  const opened = entries.map((entry) =>
    'box' in entry ? open(at, scope, entry) : Promise.resolve(typeof admit(at, scope, entry.room) === 'string' ? null : rollBody(entry)),
  );
  openInOrder(Promise.all(opened), (results) => {
    if (movedOn(at, scope)) return;
    const failure = results.find((r) => typeof r === 'string');
    if (failure) report(at.spaceId, failure);
    deliver(results.map((r) => (typeof r === 'string' ? null : r)), verified);
  });
}

/** False, with nothing queued, when there is no Space, channel or key: there is no plaintext fallback. */
export function sendLine(scope: Scope, mid: string, body: ChatBody, send: (box: string) => void): boolean {
  const spaceId = readSetting('activeSpaceId');
  const channel = scope === 'space' ? SPACE_CHAT_KEY : readCurrentRoom();
  const spaceKey = readSpace(spaceId)?.spaceKey;
  if (!spaceId || !channel || !spaceKey) return false;
  const userId = store.getUserId();
  // Through the inbound chain, so two quick lines leave in the order they were typed.
  openInOrder(spaceLineKey(spaceKey, spaceId).then((key) => sealLine(key, lineAad(spaceId, channel, mid, userId), body)), send);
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
    if (body?.text && !movedOn(at, 'room')) deliver(body.text);
  });
}

/** False, sending nothing, outside a room or without the Space key. */
export function sendReaction(mid: string, text: string, send: (box: string) => void): boolean {
  const spaceId = readSetting('activeSpaceId');
  const room = readCurrentRoom();
  const spaceKey = readSpace(spaceId)?.spaceKey;
  if (!spaceId || !room || !spaceKey) return false;
  openInOrder(spaceLineKey(spaceKey, spaceId).then((key) => sealLine(key, reactionAad(spaceId, room, mid, store.getUserId()), { text })), send);
  return true;
}

/** Hands `send` the offer sealed under the active Space's key, so the server relays no file name or size; plain in a Space without one. */
export function sealOffer(toUserId: string, transferId: string, offer: FileOffer, send: (sealed: FileOffer | { box: string }) => void): void {
  const spaceId = readSetting('activeSpaceId');
  const spaceKey = readSpace(spaceId)?.spaceKey;
  if (!spaceId || !spaceKey) return send(offer);
  const aad = offerAad(spaceId, transferId, store.getUserId(), toUserId);
  void spaceLineKey(spaceKey, spaceId)
    .then((key) => sealOfferBox(key, aad, offer))
    .then((box) => send({ box }));
}

/** Null for a box that does not open under our Space key, and for a plain offer while we hold one, since the server could have written it. */
export async function openOffer(msg: Extract<ServerMessage, { type: 'file-offer' }>, fromUserId: string): Promise<FileOffer | null> {
  const spaceId = readSetting('activeSpaceId');
  const spaceKey = readSpace(spaceId)?.spaceKey;
  if (!('box' in msg)) return spaceKey ? null : msg;
  if (!spaceId || !spaceKey) return null;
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
      const spaceId = readSetting('activeSpaceId');
      const spaceKey = readSpace(spaceId)?.spaceKey;
      const userId = store.getUserId();
      const id = spaceId && spaceKey && userId ? `${spaceId}\n${spaceKey}` : '';
      if (id === published) return;
      if (published) publish('');
      published = id;
      const mine = ++latest;
      if (!id) return;
      void publishedWhisperKey(spaceKey!, spaceId!, userId).then((key) => {
        if (mine === latest) publish(key);
      });
    };
    sync();
    const stops = [onSettingChange('spaces', sync), onSettingChange('activeSpaceId', sync)];
    return () => {
      latest++;
      for (const stop of stops) stop();
    };
  }, [setMirror]);
}

/**
 * Seals our status for the active Space and sets it on the Local Peer, again whenever the Space or
 * its key changes, so a key adopted later reaches peers too; '' without a key.
 */
export function useStatusMirror(setMirror: SetMirror, status: PresenceStatus, customStatus: CustomStatus | null): void {
  useEffect(() => {
    let sealedFor: string | null = null;
    let latest = 0;
    const sync = (): void => {
      const spaceId = readSetting('activeSpaceId');
      const spaceKey = readSpace(spaceId)?.spaceKey;
      const userId = store.getUserId();
      const id = spaceId && spaceKey && userId ? `${spaceId}\n${spaceKey}` : '';
      if (id === sealedFor) return;
      sealedFor = id;
      const mine = ++latest;
      if (!id) return setMirror('status-state', { box: '' });
      void spaceLineKey(spaceKey!, spaceId!)
        .then((key) => sealStatusBox(key, statusAad(spaceId!, userId), { status, customStatus }))
        .then((box) => {
          if (mine === latest) setMirror('status-state', { box });
        });
    };
    sync();
    const stops = [onSettingChange('spaces', sync), onSettingChange('activeSpaceId', sync)];
    return () => {
      latest++;
      for (const stop of stops) stop();
    };
  }, [setMirror, status, customStatus]);
}

// Status boxes opening, or that did not open, under the current Space key; one that opens lands in
// presence `statuses` and leaves this set, so a presence reset that empties `statuses` reopens it.
const statusTried = new Set<string>();
let statusScan: { peers: unknown; spacePresence: unknown; pair: string } = { peers: null, spacePresence: null, pair: '' };

const statusPeers = (s: SignalingState): Peer[] => [...s.peers, ...s.spacePresence.map((p) => p.peer)];

function openStatuses(): void {
  const spaceId = readSetting('activeSpaceId');
  const spaceKey = readSpace(spaceId)?.spaceKey;
  const state = readPresence();
  const pair = spaceId && spaceKey ? `${spaceId}\n${spaceKey}` : '';
  if (statusScan.peers === state.peers && statusScan.spacePresence === state.spacePresence && statusScan.pair === pair) return;
  if (statusScan.pair !== pair) statusTried.clear();
  statusScan = { peers: state.peers, spacePresence: state.spacePresence, pair };
  if (!spaceId || !spaceKey) return;
  const peers = statusPeers(state);
  const live = new Set(peers.map(statusKey));
  for (const key of statusTried) if (!live.has(key)) statusTried.delete(key);
  for (const peer of peers) {
    const key = statusKey(peer);
    if (!peer.statusBox || state.statuses.has(key) || statusTried.has(key)) continue;
    statusTried.add(key);
    void spaceLineKey(spaceKey, spaceId)
      .then((k) => openStatusBox(k, statusAad(spaceId, peer.userId), peer.statusBox))
      .then((body) => {
        if (!body || statusScan.pair !== pair) return;
        statusTried.delete(key);
        writePresence((prev) => withStatus(prev, key, body));
      });
  }
}

/** `statuses` with `key` added and every entry no member carries any more dropped; the same state when `key` left meanwhile. */
function withStatus(state: SignalingState, key: string, body: StatusBody): SignalingState {
  const live = new Set(statusPeers(state).map(statusKey));
  if (!live.has(key)) return state;
  const statuses = new Map([...state.statuses].filter(([k]) => live.has(k)));
  statuses.set(key, body);
  return { ...state, statuses };
}

// Registered at import like scanKeys below, so a status opens before anyone asks who is online.
subscribePresence(openStatuses);
onSettingChange('spaces', openStatuses);
onSettingChange('activeSpaceId', openStatuses);

type Whisper = Extract<ServerMessage, { type: 'whisper' }>;

async function openIncoming(msg: Whisper, spaceId: string | null): Promise<ChatBody | Failure> {
  if (!spaceId) return 'race';
  const spaceKey = readSpace(spaceId)?.spaceKey;
  if (!spaceKey) return 'no-key';
  const { spacePresence, selfId } = readPresence();
  const sender = spacePresence.find((p) => p.peer.id === msg.from)?.peer;
  if (!sender || !selfId) return 'race';
  const published = sender.whisperKey;
  const key = await verifiedWhisperKey(spaceKey, spaceId, msg.userId, published);
  if (!key) return 'wrong-key';
  if (!Object.hasOwn(msg.keys, selfId)) return 'race';
  return (await openWhisper(spaceId, msg.mid, whisperAad(spaceId, msg.mid, msg.userId, msg.to), msg.box, msg.keys, selfId, { key, published })) ?? 'wrong-key';
}

/** A whisper not wrapped for this session, or whose Space moved on while it opened, drops without a toast. */
export function receiveWhisper(msg: Whisper, deliver: (body: ChatBody) => void): void {
  const spaceId = readSetting('activeSpaceId');
  openInOrder(openIncoming(msg, spaceId), (result) => {
    if (readSetting('activeSpaceId') !== spaceId) return;
    if (typeof result === 'string') return report(spaceId, result);
    reveal(msg.userId, msg.to, msg.from);
    deliver(result);
  });
}

function reveal(userId: string, to: readonly string[], from: string): void {
  const key = `${threadKey([userId, ...to], store.getUserId())}\n${from}`;
  if (revealed.has(key)) return;
  revealed.add(key);
  bump();
}

// Thread key + session id of each whisper sender: an invisible sender stays answerable in that
// thread until that session ends, and a new session id closes it without any expiry.
const revealed = new Set<string>();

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
  const spaceId = readSetting('activeSpaceId');
  const spaceKey = readSpace(spaceId)?.spaceKey;
  const { spacePresence } = readPresence();
  const pair = spaceId && spaceKey ? `${spaceId}\n${spaceKey}` : '';
  if (scanned.spacePresence === spacePresence && scanned.pair === pair) return;
  const pairChanged = scanned.pair !== pair;
  scanned = { spacePresence, pair };
  if (pairChanged) revealed.clear();
  const wanted = new Set<string>();
  if (spaceId && spaceKey) {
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
onSettingChange('spaces', scanKeys);
onSettingChange('activeSpaceId', scanKeys);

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
 * Space key. Neither holding a key keeps a Space that never got one working as before.
 */
export function linkVerdict(peer: Pick<Peer, 'userId' | 'whisperKey'>): LinkVerdict {
  const spaceId = readSetting('activeSpaceId');
  const spaceKey = readSpace(spaceId)?.spaceKey;
  if (!spaceKey) return peer.whisperKey ? 'we-lack-key' : 'allow';
  if (!peer.whisperKey) return 'they-lack-key';
  const verdict = verdicts.get(verdictKey(`${spaceId}\n${spaceKey}`, peer.userId, peer.whisperKey));
  return verdict === true ? 'allow' : verdict === false ? 'they-lack-key' : 'pending';
}

/** Null when no Space member has this session id. */
export function linkVerdictFor(peerId: PeerId): LinkVerdict | null {
  const found = readPresence().spacePresence.find((p) => p.peer.id === peerId);
  return found ? linkVerdict(found.peer) : null;
}

export const allowsDirectLink = (peerId: PeerId): boolean => linkVerdictFor(peerId) === 'allow';

type LinkSummary = { linkable: string; gates: string };
let summary: LinkSummary & { spacePresence: unknown; version: number } = { spacePresence: null, version: -1, linkable: '', gates: '' };

/**
 * The userIds with a live session we may link with, and each peer a key gates (`<peerId>\t<ours|theirs>`),
 * newline-joined so a selector re-renders only on a change. Cached per roster and verdict version, because
 * presence is written on every speaking edge and the roster survives those by identity.
 */
export function directLinkSummary(spacePresence: readonly SpacePresence[]): LinkSummary {
  if (summary.spacePresence === spacePresence && summary.version === version) return summary;
  const linkable = new Set<string>();
  const gates: string[] = [];
  for (const { peer, leftAt } of spacePresence) {
    const verdict = linkVerdict(peer);
    if (verdict === 'allow' && leftAt === undefined) linkable.add(peer.userId);
    else if (verdict === 'we-lack-key') gates.push(`${peer.id}\tours`);
    else if (verdict === 'they-lack-key') gates.push(`${peer.id}\ttheirs`);
  }
  summary = { spacePresence, version, linkable: [...linkable].sort().join('\n'), gates: gates.join('\n') };
  return summary;
}

/**
 * A whisper reaches a member who is online with whispers on and a whisper key that verifies under our Space key; one still being checked is not yet reachable.
 * Inside `thread`, an invisible member counts as online once their current session has whispered there.
 */
export function whisperReach(userId: string, thread?: string | null): { reachable: true } | { reachable: false; reason: WhisperUnreachable } {
  return reachAmong(userId, (p) => appearsOnline(p, readCurrentRoom(), readPresence().statuses) || (p.leftAt === undefined && !!thread && revealed.has(`${thread}\n${p.peer.id}`)));
}

function reachAmong(userId: string, live: (p: SpacePresence) => boolean): { reachable: true } | { reachable: false; reason: WhisperUnreachable } {
  const online = readPresence().spacePresence.filter((p) => p.peer.userId === userId && live(p));
  if (online.length === 0) return { reachable: false, reason: 'Offline' };
  const listening = online.filter((p) => !p.peer.whispersOff);
  if (listening.length === 0) return { reachable: false, reason: 'Whispers are off' };
  const spaceId = readSetting('activeSpaceId');
  const spaceKey = readSpace(spaceId)?.spaceKey;
  if (!spaceId || !spaceKey) return { reachable: false, reason: 'You need the current invite code' };
  const pair = `${spaceId}\n${spaceKey}`;
  return listening.some((p) => verdicts.get(verdictKey(pair, userId, p.peer.whisperKey)) === true)
    ? { reachable: true }
    : { reachable: false, reason: 'Needs the current invite code' };
}

/**
 * Seals `body` once, only when someone we can see is reachable, and wraps its key for every live
 * session of `to` (Invisible included) whose key verifies. Returns who it could not seal for, or
 * null, sending nothing, when there is no key or nobody visible is reachable.
 */
export function sendWhisper(
  to: readonly string[],
  mid: string,
  body: ChatBody,
  send: (sealed: { box: string; keys: Record<string, string> }) => void,
): string[] | null {
  const spaceId = readSetting('activeSpaceId');
  const spaceKey = readSpace(spaceId)?.spaceKey;
  if (!spaceId || !spaceKey) return null;
  const userId = store.getUserId();
  const thread = threadKey(to, userId);
  if (!to.some((member) => whisperReach(member, thread).reachable)) return null;
  const sessions = readPresence().spacePresence.filter((p) => p.leftAt === undefined && !p.peer.whispersOff && to.includes(p.peer.userId));
  openInOrder(
    (async () => {
      const recipients = await wrapTargets(spaceKey, spaceId, sessions);
      return recipients.length ? sealWhisper(spaceId, mid, whisperAad(spaceId, mid, userId, to), body, recipients) : null;
    })(),
    (sealed) => {
      if (sealed) send(sealed);
    },
  );
  return undelivered(to);
}

/** The sessions whose published whisper key verifies under the Space key, each ready to have a message key wrapped for it. */
async function wrapTargets(spaceKey: string, spaceId: string, sessions: readonly SpacePresence[]): Promise<(WhisperPeer & { sessionId: string })[]> {
  const recipients: (WhisperPeer & { sessionId: string })[] = [];
  for (const { peer } of sessions) {
    const key = await verifiedWhisperKey(spaceKey, spaceId, peer.userId, peer.whisperKey);
    if (key) recipients.push({ sessionId: peer.id, key, published: peer.whisperKey });
  }
  return recipients;
}

/**
 * Seals the active Space's move for every other live session whose key verifies, whatever its
 * status or whisper switch; null without a Space key. With nobody to seal for, `keys` is empty.
 */
export async function sealSpaceMove(mid: string, body: object): Promise<{ box: string; keys: Record<string, string> } | null> {
  const spaceId = readSetting('activeSpaceId');
  const spaceKey = readSpace(spaceId)?.spaceKey;
  if (!spaceId || !spaceKey) return null;
  const { spacePresence, selfId } = readPresence();
  const sessions = spacePresence.filter((p) => p.leftAt === undefined && p.peer.id !== selfId);
  return sealWhisper(spaceId, mid, moveAad(spaceId, mid, store.getUserId()), body, await wrapTargets(spaceKey, spaceId, sessions));
}

/** What a move the active Space's owner sealed for this session holds, still unchecked; null for any other. */
export async function openSpaceMove(msg: Extract<ServerMessage, { type: 'space-moved' }>): Promise<unknown> {
  const spaceId = readSetting('activeSpaceId');
  const space = readSpace(spaceId);
  if (!spaceId || !space?.spaceKey || !space.ownerId || msg.userId !== space.ownerId) return null;
  const { spacePresence, selfId } = readPresence();
  const sender = spacePresence.find((p) => p.peer.id === msg.from)?.peer;
  if (!sender || !selfId) return null;
  const key = await verifiedWhisperKey(space.spaceKey, spaceId, msg.userId, sender.whisperKey);
  return key ? openWrapped(spaceId, msg.mid, moveAad(spaceId, msg.mid, msg.userId), msg.box, msg.keys, selfId, { key, published: sender.whisperKey }) : null;
}

/** The members of `to` with no live session that can be whispered. */
export const undelivered = (to: readonly string[]): string[] => to.filter((member) => !reachAmong(member, (p) => p.leftAt === undefined).reachable);
