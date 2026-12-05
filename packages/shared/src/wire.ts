import { MAX_PEERS_HYBRID, MAX_SPACE_ROSTER } from './capacity';
import { sanitizeRollNonce } from './dice';
import { isIdentityKey, sanitizeChallengeNonce, sanitizeIdentityProof, sanitizeMovedMarks, sanitizeOwnerChain } from './identity';
import { sanitizeLedger } from './ledger';
import { sanitizeFingerprint } from './signalingEndpoints';
import { DELTA_MIRROR, PEER_MIRRORS, type MirrorPayload, type PeerMirrorType } from './peerMirrors';
import type { ChatReplay, ClientMessage, Peer, ServerMessage, SpaceDeltaMessage, SpaceDeltaType, SpacePresence } from './protocol';
import {
  MAX_ID_LEN,
  SEALED_BANNER_MAX_LEN,
  SEALED_NOTE_MAX_LEN,
  SEALED_OFFER_MAX_LEN,
  SEALED_SIGNAL_MAX_LEN,
  SEALED_TEXT_MAX_LEN,
  clampString,
  sanitizeCaps,
  sanitizeContentHashes,
  sanitizeExternalUrl,
  sanitizeSealedBox,
  wireCap,
  sanitizeSpaceOrRoomId,
} from './sanitize';
import { CHAT_REPLAY_MAX, MAX_CHAT_IMAGE_FETCH_HASHES, MAX_WHISPER_RECIPIENTS, sanitizeChatId, sanitizeWhisperKey, sanitizeWhisperKeys } from './chatSanitize';
import { MAX_FILE_REASON_LEN } from './fileSanitize';
import { MAX_ROOMS, MAX_SPACE_MOVE_SESSIONS, sanitizeBanList, sanitizeRoomList, sanitizeSignalingEndpoints } from './spaceSanitize';
import { sanitizeSoundboardTriggerSource } from './soundboardSanitize';
import { SEALED_FOLDER_REQUEST_MAX_LEN, sanitizeSharedFolderFiles, sanitizeSharedFolderRev, type SharedFolderRequest } from './sharedFolder';
import { SPACE_SWITCH_NAMES, sanitizeSpaceSwitches } from './spaceSwitches';

type Raw = Record<string, unknown>;
type Wire<U extends { type: string }> = { [T in U['type']]: (m: Raw) => Extract<U, { type: T }> };

const UNUSABLE = new Error('unusable message');

/** A required field that is empty gives up on the whole message; parse returns null for it. */
function need<T>(value: T | null | undefined): T {
  if (!value) throw UNUSABLE;
  return value;
}

function attempt<T>(build: () => T): T | undefined {
  try {
    return build();
  } catch {
    return undefined;
  }
}

const id = (value: unknown): string => clampString(value, MAX_ID_LEN);
const idOrNull = (value: unknown): string | null => id(value) || null;
const flag = (value: unknown): boolean => value === true;
const revision = (value: unknown): number => (Number.isSafeInteger(value) && (value as number) >= 0 ? (value as number) : 0);
const ids = (value: unknown, max?: number): string[] => (Array.isArray(value) ? value.slice(0, max).map(id).filter(Boolean) : []);
const record = (value: unknown): Raw => need(typeof value === 'object' ? (value as Raw | null) : null);
const oneOf = <T extends string>(value: unknown, allowed: readonly T[]): T | null =>
  allowed.includes(value as T) ? (value as T) : null;

const spaceSwitch = (value: unknown) => need(oneOf(value, SPACE_SWITCH_NAMES));

/** An entry it cannot build is dropped and the rest kept; past `max` the rest are not looked at. */
function list<T>(value: unknown, build: (entry: unknown) => T, max?: number): T[] {
  return Array.isArray(value)
    ? value.slice(0, max).map((entry) => attempt(() => build(entry))).filter((built): built is T => built !== undefined)
    : [];
}

/** Kept only when the message carries it: an absent field can mean "no update". */
function optional<K extends string, V>(m: Raw, key: K, build: (value: unknown) => V): { [P in K]?: V } {
  return m[key] === undefined ? {} : ({ [key]: build(m[key]) } as { [P in K]?: V });
}

function mirrorWire<T extends PeerMirrorType>(type: T, m: Raw): MirrorPayload<T> {
  return (PEER_MIRRORS[type].wire as (m: Raw) => MirrorPayload<T>)(m);
}

/** Each field by the rule its mirror's `wire` applies, since a mirror is how a Peer's field changes. */
function peer(value: unknown): Peer {
  const p = record(value);
  const sink = mirrorWire('sink-state', { wantsVideo: p.wantsVideo, subscriptions: p.videoSubscriptions });
  return {
    id: need(id(p.id)),
    userId: need(id(p.userId)),
    nameBox: mirrorWire('name-state', { box: p.nameBox }).box,
    muted: Boolean(p.muted),
    speaking: Boolean(p.speaking),
    cameraOn: Boolean(p.cameraOn),
    screenStreamId: idOrNull(p.screenStreamId),
    deafened: Boolean(p.deafened),
    statusBox: mirrorWire('status-state', { box: p.statusBox }).box,
    avatarBox: mirrorWire('avatar-state', { box: p.avatarBox }).box,
    voiceBox: mirrorWire('voice-state', { box: p.voiceBox }).box,
    accentBox: mirrorWire('accent-state', { box: p.accentBox }).box,
    wantsVideo: sink.wantsVideo,
    videoSubscriptions: sink.subscriptions,
    soundboardBox: mirrorWire('soundboard-manifest-state', { box: p.soundboardBox }).box,
    sharedFolder: Boolean(p.sharedFolder),
    whispersOff: Boolean(p.whispersOff),
    whisperKey: sanitizeWhisperKey(p.whisperKey),
    caps: sanitizeCaps(p.caps),
    hostFp: mirrorWire('host-state', { fp: p.hostFp }).fp,
  };
}

function spacePresence(value: unknown): SpacePresence {
  const s = record(value);
  return { peer: peer(s.peer), ...whereabouts(s) };
}

/** Where a member is: their room, and when they left if they are offline. */
function whereabouts(s: Raw): Omit<SpacePresence, 'peer'> {
  return {
    roomId: idOrNull(s.roomId),
    ...(typeof s.leftAt === 'number' && Number.isFinite(s.leftAt) ? { leftAt: s.leftAt } : {}),
  };
}

/** A kind only while the stage is held; like the server's claim, anything but a camera is a screen. */
const stageKind = (holderId: string | null, kind: unknown): 'screen' | 'camera' | null =>
  holderId ? (kind === 'camera' ? 'camera' : 'screen') : null;

const SDP_TYPES: readonly RTCSdpType[] = ['offer', 'answer', 'pranswer', 'rollback'];

/** Rebuilt from its known fields alone, since it goes straight to an RTCPeerConnection. */
function description(value: unknown): RTCSessionDescriptionInit {
  const d = record(value);
  return { type: need(oneOf(d.type, SDP_TYPES)), ...(typeof d.sdp === 'string' ? { sdp: d.sdp } : {}) };
}

function candidate(value: unknown): RTCIceCandidateInit {
  const c = record(value);
  if (typeof c.candidate !== 'string') throw UNUSABLE;
  return {
    candidate: c.candidate,
    ...optional(c, 'sdpMid', (v) => (typeof v === 'string' ? v : null)),
    ...optional(c, 'sdpMLineIndex', (v) => (Number.isInteger(v) ? (v as number) : null)),
    ...optional(c, 'usernameFragment', (v) => (typeof v === 'string' ? v : null)),
  };
}

const reason = (m: Raw): { reason?: string } => {
  const text = clampString(m.reason, MAX_FILE_REASON_LEN);
  return text ? { reason: text } : {};
};

/** A relay's two ends: the server stamps `from`, a client names `to`. */
const sender = (m: Raw): string => need(id(m.from));
const target = (m: Raw): string => need(id(m.to));

/** The pull families' shared shape: a request's own id. */
const requestId = (m: Raw): string => need(id(m.requestId));

const handshakeBox = (m: Raw) => ({ box: need(sanitizeSealedBox(m.box, SEALED_SIGNAL_MAX_LEN)) });

const sdpHalf = (m: Raw) => ({ sdp: description(m.sdp) });
const iceHalf = (m: Raw) => ({ candidate: candidate(m.candidate) });

/** An opened fetch signal carries an sdp or a candidate: one that fails is left off, and one holding neither is not a handshake. */
function fetchHalf(m: Raw): { sdp?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit } {
  const sdp = attempt(() => description(m.sdp));
  const ice = attempt(() => candidate(m.candidate));
  return need(sdp || ice ? { ...(sdp ? { sdp } : {}), ...(ice ? { candidate: ice } : {}) } : null);
}

const signal = (m: Raw) => ({ requestId: requestId(m), ...handshakeBox(m) });

// `files` asks for a download and `rev` conditions a catalog request, never both.
function folderRequestHalf(m: Raw): SharedFolderRequest {
  if (m.files !== undefined) return { files: need(sanitizeSharedFolderFiles(m.files)) };
  const rev = sanitizeSharedFolderRev(m.rev);
  return rev ? { rev } : {};
}

/** What an opened handshake box holds: an sdp or a candidate, or a shared-folder request. */
export type OpenedHandshake = { sdp?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit } & SharedFolderRequest;

const SIGNAL_HALVES: Record<string, (m: Raw) => OpenedHandshake> = {
  offer: sdpHalf,
  answer: sdpHalf,
  'ice-candidate': iceHalf,
  'file-fetch-signal': fetchHalf,
  'soundboard-fetch-signal': fetchHalf,
  'chat-image-fetch-signal': fetchHalf,
  'shared-folder-fetch-signal': fetchHalf,
  'shared-folder-fetch-request': folderRequestHalf,
};

/** What an opened handshake box holds, rebuilt from its known fields alone; null when it is not one. */
export function openedSignal(type: string, value: unknown): OpenedHandshake | null {
  return (Object.hasOwn(SIGNAL_HALVES, type) ? attempt(() => SIGNAL_HALVES[type]!(record(value))) : undefined) ?? null;
}

const cancel = (m: Raw) => ({ requestId: requestId(m), ...reason(m) });

const hashes = (value: unknown, max?: number): string[] => {
  const out = sanitizeContentHashes(value, max);
  return need(out.length ? out : null);
};

const fileOffer = (m: Raw) => ({
  transferId: need(id(m.transferId)),
  box: need(sanitizeSealedBox(m.box, SEALED_OFFER_MAX_LEN)),
});

const soundboardTrigger = (m: Raw) => ({
  source: need(sanitizeSoundboardTriggerSource(m.source)),
  clipId: need(id(m.clipId)),
});

const sharedFolderRequest = (m: Raw) => ({ requestId: requestId(m), box: need(sanitizeSealedBox(m.box, SEALED_FOLDER_REQUEST_MAX_LEN)) });

/** A reaction is an opaque box like a line, room-only. */
const reaction = (m: Raw) => ({ reaction: true as const, box: need(sanitizeSealedBox(m.box)) });

const edit = (m: Raw) => (m.edit === true ? { edit: true as const } : {});

/** A line is an opaque box, Space-scoped or not. */
const boxLine = (m: Raw) => ({ box: need(sanitizeSealedBox(m.box)), ...(m.scope === 'space' ? { scope: 'space' as const } : {}), ...edit(m) });

/** Deduped whisper recipients: at least one, at most MAX_WHISPER_RECIPIENTS. */
const recipients = (value: unknown): string[] => {
  const to = [...new Set(ids(value))].slice(0, MAX_WHISPER_RECIPIENTS);
  return need(to.length ? to : null);
};

/** A sealed whisper, its `mid` required as for a line. */
function whisperLine(m: Raw) {
  return {
    to: recipients(m.to),
    mid: need(sanitizeChatId(m.mid)),
    box: need(sanitizeSealedBox(m.box)),
    keys: need(sanitizeWhisperKeys(m.keys)),
    ...edit(m),
  };
}

/** A sealed Space move and its owner's signature; `keys` may be empty, since an owner alone still closes the old Space. */
const moveLine = (m: Raw) => ({
  mid: need(sanitizeChatId(m.mid)),
  box: need(sanitizeSealedBox(m.box)),
  keys: sanitizeWhisperKeys(m.keys, MAX_SPACE_MOVE_SESSIONS) ?? {},
  sig: need(sanitizeIdentityProof(m.sig)),
});

/** A present `to` that is unusable drops the roll rather than letting it fall back to an open one. */
const rollTarget = (m: Raw): { to?: string[]; scope?: 'space' } =>
  m.to !== undefined ? { to: recipients(m.to) } : m.scope === 'space' ? { scope: 'space' } : {};

function chatReplay(value: unknown): ChatReplay {
  const r = record(value);
  const head = {
    userId: need(id(r.userId)),
    mid: need(sanitizeChatId(r.mid)),
    ...optional(r, 'room', (v) => need(id(v))),
    nameBox: mirrorWire('name-state', { box: r.nameBox }).box,
    ago: Number.isSafeInteger(r.ago) && (r.ago as number) > 0 ? (r.ago as number) : 0,
  };
  const box = need(sanitizeSealedBox(r.box));
  return r.nonce !== undefined ? { ...head, box, nonce: need(sanitizeRollNonce(r.nonce)) } : { ...head, box };
}

const chatReplays = (value: unknown): ChatReplay[] => list(value, chatReplay).slice(-CHAT_REPLAY_MAX);

/** The Space's sealed name; kept only when it is one, so a blank cannot overwrite a name someone holds. */
const spaceNameBox = (value: unknown): { spaceNameBox?: string } => {
  const box = sanitizeSealedBox(value, wireCap(SEALED_TEXT_MAX_LEN));
  return box ? { spaceNameBox: box } : {};
};

/** Becomes an `<a href>`, and a Space may point at any server: http(s) only, absent otherwise. */
const sourceUrl = (value: unknown): { sourceUrl?: string } => {
  const url = sanitizeExternalUrl(value);
  return url ? { sourceUrl: url } : {};
};
const bannerBox = (value: unknown): string | null => sanitizeSealedBox(value, SEALED_BANNER_MAX_LEN);
const uiAccentBox = (value: unknown): string | null => sanitizeSealedBox(value, wireCap(SEALED_TEXT_MAX_LEN));
const noteBox = (value: unknown): string | null => sanitizeSealedBox(value, wireCap(SEALED_NOTE_MAX_LEN));

/** The hand-overs leading to the owner a message names; absent when there are none, so a sample round-trips. */
const ownerChain = (value: unknown) => {
  const chain = sanitizeOwnerChain(value);
  return chain.length > 0 ? { ownerChain: chain } : {};
};

const secret = (m: Raw): { secret?: string } => (typeof m.secret === 'string' ? { secret: m.secret } : {});

const MIRRORS = Object.fromEntries(
  (Object.keys(PEER_MIRRORS) as PeerMirrorType[]).map((type) => [type, (m: Raw) => ({ ...mirrorWire(type, m), type, from: sender(m) })]),
) as unknown as Wire<Extract<ServerMessage, { type: PeerMirrorType }>>;

const CLIENT_MIRRORS = Object.fromEntries(
  (Object.keys(PEER_MIRRORS) as PeerMirrorType[]).map((type) => [type, (m: Raw) => ({ ...mirrorWire(type, m), type })]),
) as unknown as Wire<Extract<ClientMessage, { type: PeerMirrorType }>>;

const SPACE_DELTAS = Object.fromEntries(
  (Object.entries(DELTA_MIRROR) as [SpaceDeltaType, PeerMirrorType][]).map(([type, row]) => [
    type,
    (m: Raw) => ({ type, userId: need(id(m.userId)), ...mirrorWire(row, m) }),
  ]),
) as unknown as Wire<SpaceDeltaMessage>;

/**
 * One row per server message type: the message rebuilt as a fresh literal with
 * the rules the server applies to the same fields.
 */
const SERVER_WIRE: Wire<ServerMessage> = {
  ...MIRRORS,
  ...SPACE_DELTAS,
  challenge: (m) => ({ type: 'challenge', nonce: need(sanitizeChallengeNonce(m.nonce)) }),
  welcome: (m) => ({
    type: 'welcome',
    selfId: need(id(m.selfId)),
    peers: list(m.peers, peer, MAX_PEERS_HYBRID),
    rooms: sanitizeRoomList(m.rooms),
    ...optional(m, 'roomsRev', revision),
    ...optional(m, 'spotlightHolderId', idOrNull),
    ...optional(m, 'spotlightKind', (kind) => stageKind(idOrNull(m.spotlightHolderId), kind)),
    ...optional(m, 'ownerId', idOrNull),
    ...ownerChain(m.ownerChain),
    ...optional(m, 'bannerBox', bannerBox),
    ...optional(m, 'uiAccentBox', uiAccentBox),
    ...optional(m, 'noteBox', noteBox),
    ...optional(m, 'moderatorId', idOrNull),
    ...optional(m, 'mutedSoundboards', (v) => ids(v, MAX_PEERS_HYBRID)),
    ...optional(m, 'lockedRooms', (v) => ids(v, MAX_ROOMS)),
    ...optional(m, 'bannedUsers', sanitizeBanList),
    ...optional(m, 'fallbackSignalingUrls', sanitizeSignalingEndpoints),
    ...spaceNameBox(m.spaceNameBox),
    ...optional(m, 'spaceSwitches', sanitizeSpaceSwitches),
    // null is a server that takes ledgers and holds none; absent, an older server.
    ...optional(m, 'ledger', (v) => (v === null ? null : sanitizeLedger(v))),
    ...optional(m, 'recentSpaceChat', chatReplays),
    ...optional(m, 'recentRoomChat', (v) => chatReplays(v).filter((r) => r.room)),
    ...(m.sealedRolls === true ? { sealedRolls: true as const } : {}),
    ...(m.spaceMove === true ? { spaceMove: true as const } : {}),
    ...(m.rehome === true ? { rehome: true as const } : {}),
    ...(m.carry === true ? { carry: true as const } : {}),
    ...sourceUrl(m.sourceUrl),
  }),
  'peer-joined': (m) => ({ type: 'peer-joined', peer: peer(m.peer) }),
  'peer-left': (m) => ({ type: 'peer-left', peerId: need(id(m.peerId)), ...(m.dropped === true ? { dropped: true as const } : {}) }),
  'space-presence': (m) => ({ type: 'space-presence', presence: list(m.presence, spacePresence, MAX_SPACE_ROSTER) }),
  'space-peer-update': (m) => ({ type: 'space-peer-update', presence: spacePresence(m.presence) }),
  'space-peer-remove': (m) => ({ type: 'space-peer-remove', userId: need(id(m.userId)) }),
  'space-peer-room': (m) => ({ type: 'space-peer-room', userId: need(id(m.userId)), ...whereabouts(m) }),
  'host-addresses-ack': (m) => ({ type: 'host-addresses-ack', spaceId: id(m.spaceId), accepted: flag(m.accepted) }),
  'space-status': (m) => {
    const reason = oneOf(m.reason, ['not-found', 'wrong-secret'] as const);
    return { type: 'space-status', spaceId: id(m.spaceId), exists: flag(m.exists), ...(reason ? { reason } : {}) };
  },
  offer: (m) => ({ type: 'offer', from: sender(m), ...handshakeBox(m) }),
  answer: (m) => ({ type: 'answer', from: sender(m), ...handshakeBox(m) }),
  'ice-candidate': (m) => ({ type: 'ice-candidate', from: sender(m), ...handshakeBox(m) }),
  relink: (m) => ({ type: 'relink', from: sender(m) }),
  'file-offer': (m) => ({ type: 'file-offer', from: sender(m), ...fileOffer(m) }),
  'file-cancel': (m) => ({ type: 'file-cancel', from: sender(m), transferId: need(id(m.transferId)), ...reason(m) }),
  'file-fetch-request': (m) => ({ type: 'file-fetch-request', from: sender(m), requestId: requestId(m), transferId: need(id(m.transferId)) }),
  'file-fetch-signal': (m) => ({ type: 'file-fetch-signal', from: sender(m), ...signal(m) }),
  'file-fetch-cancel': (m) => ({ type: 'file-fetch-cancel', from: sender(m), ...cancel(m) }),
  'soundboard-trigger': (m) => ({ type: 'soundboard-trigger', from: sender(m), ...soundboardTrigger(m) }),
  'soundboard-stop': (m) => ({ type: 'soundboard-stop', from: sender(m) }),
  'soundboard-fetch-request': (m) => ({ type: 'soundboard-fetch-request', from: sender(m), requestId: requestId(m), hashes: hashes(m.hashes) }),
  'soundboard-fetch-signal': (m) => ({ type: 'soundboard-fetch-signal', from: sender(m), ...signal(m) }),
  'soundboard-fetch-cancel': (m) => ({ type: 'soundboard-fetch-cancel', from: sender(m), ...cancel(m) }),
  'chat-image-fetch-request': (m) => ({
    type: 'chat-image-fetch-request',
    from: sender(m),
    requestId: requestId(m),
    hashes: hashes(m.hashes, MAX_CHAT_IMAGE_FETCH_HASHES),
  }),
  'chat-image-fetch-signal': (m) => ({ type: 'chat-image-fetch-signal', from: sender(m), ...signal(m) }),
  'chat-image-fetch-cancel': (m) => ({ type: 'chat-image-fetch-cancel', from: sender(m), ...cancel(m) }),
  'shared-folder-fetch-request': (m) => ({ type: 'shared-folder-fetch-request', from: sender(m), ...sharedFolderRequest(m) }),
  'shared-folder-fetch-signal': (m) => ({ type: 'shared-folder-fetch-signal', from: sender(m), ...signal(m) }),
  'shared-folder-fetch-cancel': (m) => ({ type: 'shared-folder-fetch-cancel', from: sender(m), ...cancel(m) }),
  'shared-folder-notice': (m) => ({ type: 'shared-folder-notice', from: sender(m), shared: flag(m.shared) }),
  'spotlight-state': (m) => {
    const holderId = idOrNull(m.holderId);
    return { type: 'spotlight-state', holderId, kind: stageKind(holderId, m.kind) };
  },
  'spotlight-busy': (m) => ({ type: 'spotlight-busy', holderId: need(id(m.holderId)) }),
  'rooms-updated': (m) => ({ type: 'rooms-updated', spaceId: need(id(m.spaceId)), rooms: sanitizeRoomList(m.rooms), rev: revision(m.rev) }),
  'space-renamed': (m) => ({ type: 'space-renamed', spaceId: need(id(m.spaceId)), box: need(sanitizeSealedBox(m.box, wireCap(SEALED_TEXT_MAX_LEN))) }),
  'owner-state': (m) => ({ type: 'owner-state', spaceId: need(id(m.spaceId)), ownerId: idOrNull(m.ownerId), ...ownerChain(m.ownerChain) }),
  'banner-state': (m) => ({
    type: 'banner-state',
    spaceId: need(id(m.spaceId)),
    box: bannerBox(m.box),
    updatedBy: id(m.updatedBy),
  }),
  'space-ui-accent-state': (m) => ({
    type: 'space-ui-accent-state',
    spaceId: need(id(m.spaceId)),
    box: uiAccentBox(m.box),
    updatedBy: id(m.updatedBy),
  }),
  'space-note-state': (m) => ({ type: 'space-note-state', spaceId: need(id(m.spaceId)), box: noteBox(m.box), updatedBy: id(m.updatedBy) }),
  'moderator-state': (m) => ({ type: 'moderator-state', holderId: idOrNull(m.holderId) }),
  'room-lock-state': (m) => ({ type: 'room-lock-state', spaceId: need(id(m.spaceId)), room: need(id(m.room)), locked: flag(m.locked) }),
  'space-switch-state': (m) => ({ type: 'space-switch-state', spaceId: need(id(m.spaceId)), name: spaceSwitch(m.name), on: flag(m.on) }),
  'soundboard-mute-state': (m) => ({
    type: 'soundboard-mute-state',
    room: need(id(m.room)),
    userId: need(id(m.userId)),
    muted: flag(m.muted),
  }),
  'ban-state': (m) => ({ type: 'ban-state', spaceId: need(id(m.spaceId)), bannedUsers: sanitizeBanList(m.bannedUsers) }),
  rehome: (m) => ({ type: 'rehome', from: need(id(m.from)) }),
  'ledger-state': (m) => ({ type: 'ledger-state', spaceId: need(id(m.spaceId)), ledger: need(sanitizeLedger(m.ledger)) }),
  'space-fallbacks-state': (m) => ({ type: 'space-fallbacks-state', spaceId: need(id(m.spaceId)), urls: sanitizeSignalingEndpoints(m.urls) }),
  // An unknown scope or reason drops the message: each one selects what the client does.
  kicked: (m) =>
    m.scope === 'space'
      ? { type: 'kicked', scope: 'space', spaceId: need(id(m.spaceId)), reason: need(oneOf(m.reason, ['kicked', 'banned'] as const)) }
      : {
          type: 'kicked',
          scope: need(oneOf(m.scope, ['room'] as const)),
          ...optional(m, 'room', id),
          reason: need(oneOf(m.reason, ['kicked', 'room-deleted', 'room-full', 'room-locked'] as const)),
        },
  // An unusable owner or signature is left off rather than dropping the denial: the client then cannot confirm it.
  'join-denied': (m) => {
    const sig = sanitizeIdentityProof(m.sig);
    return {
      type: 'join-denied',
      spaceId: need(id(m.spaceId)),
      reason: need(oneOf(m.reason, ['banned', 'space-locked', 'identity-conflict', 'space-full', 'space-moved'] as const)),
      ...(isIdentityKey(m.ownerId) ? { ownerId: m.ownerId } : {}),
      ...ownerChain(m.ownerChain),
      ...(sig ? { sig } : {}),
    };
  },
  // A line's and a reaction's mid are inside the box's AAD, so neither may be missing.
  chat: (m) => {
    const head = { type: 'chat' as const, from: sender(m), userId: need(id(m.userId)), mid: need(sanitizeChatId(m.mid)) };
    if (m.reaction === true) return { ...head, ...reaction(m) };
    const line = boxLine(m);
    return { ...head, ...line, ...('scope' in line ? {} : { room: need(id(m.room)) }) };
  },
  whisper: (m) => ({ type: 'whisper', from: sender(m), userId: need(id(m.userId)), ...whisperLine(m) }),
  'space-moved': (m) => ({ type: 'space-moved', from: sender(m), userId: need(id(m.userId)), ...moveLine(m) }),
  roll: (m) => {
    const target = rollTarget(m);
    return {
      type: 'roll',
      from: sender(m),
      userId: need(id(m.userId)),
      mid: need(sanitizeChatId(m.mid)),
      box: need(sanitizeSealedBox(m.box)),
      nonce: need(sanitizeRollNonce(m.nonce)),
      ...target,
      ...(target.to ? { keys: sanitizeWhisperKeys(m.keys) ?? {} } : target.scope ? {} : { room: need(id(m.room)) }),
    };
  },
  pong: () => ({ type: 'pong' }),
};

/**
 * One row per client message type: the message rebuilt as a fresh literal, so a
 * handler holds only what its type says. A relay is rebuilt by the rule its
 * server row applies, which the receiving client's parse would apply anyway.
 */
const CLIENT_WIRE: Wire<ClientMessage> = {
  ...CLIENT_MIRRORS,
  // Clamps rather than drops where the server still answers or seeds: an unusable
  // proof is '' (denied identity-conflict), and only a non-null banner or UI
  // accent seeds, so a junk one is null while an absent or null one stays off.
  join: (m) => ({
    type: 'join',
    spaceId: need(sanitizeSpaceOrRoomId(m.spaceId)),
    room: sanitizeSpaceOrRoomId(m.room) || null,
    nameBox: mirrorWire('name-state', { box: m.nameBox }).box,
    userId: need(id(m.userId)),
    rooms: sanitizeRoomList(m.rooms),
    statusBox: mirrorWire('status-state', { box: m.statusBox }).box,
    avatarBox: mirrorWire('avatar-state', { box: m.avatarBox }).box,
    voiceBox: mirrorWire('voice-state', { box: m.voiceBox }).box,
    accentBox: mirrorWire('accent-state', { box: m.accentBox }).box,
    ...secret(m),
    proof: sanitizeIdentityProof(m.proof),
    ...optional(m, 'ownerId', idOrNull),
    ...ownerChain(m.ownerChain),
    ...(m.bannerBox == null ? {} : { bannerBox: bannerBox(m.bannerBox) }),
    ...(m.uiAccentBox == null ? {} : { uiAccentBox: uiAccentBox(m.uiAccentBox) }),
    soundboardBox: mirrorWire('soundboard-manifest-state', { box: m.soundboardBox }).box,
    // Strict, unlike the shared-folder-state mirror's Boolean.
    sharedFolder: flag(m.sharedFolder),
    whispersOff: flag(m.whispersOff),
    whisperKey: sanitizeWhisperKey(m.whisperKey),
    // A build from before the handshake sends none.
    protocol: Number.isSafeInteger(m.protocol) && (m.protocol as number) > 0 ? (m.protocol as number) : 0,
    ...(Array.isArray(m.movedFrom) ? { movedFrom: sanitizeMovedMarks(m.movedFrom) } : {}),
    ...optional(m, 'caps', sanitizeCaps),
    ...optional(m, 'hostFp', (fp) => mirrorWire('host-state', { fp }).fp),
  }),
  'join-room': (m) => ({ type: 'join-room', room: sanitizeSpaceOrRoomId(m.room) || null }),
  offer: (m) => ({ type: 'offer', to: target(m), ...handshakeBox(m) }),
  answer: (m) => ({ type: 'answer', to: target(m), ...handshakeBox(m) }),
  'ice-candidate': (m) => ({ type: 'ice-candidate', to: target(m), ...handshakeBox(m) }),
  relink: (m) => ({ type: 'relink', to: target(m) }),
  'file-offer': (m) => ({ type: 'file-offer', to: target(m), ...fileOffer(m) }),
  'file-cancel': (m) => ({ type: 'file-cancel', to: target(m), transferId: need(id(m.transferId)), ...reason(m) }),
  'file-fetch-request': (m) => ({ type: 'file-fetch-request', to: target(m), requestId: requestId(m), transferId: need(id(m.transferId)) }),
  'file-fetch-signal': (m) => ({ type: 'file-fetch-signal', to: target(m), ...signal(m) }),
  'file-fetch-cancel': (m) => ({ type: 'file-fetch-cancel', to: target(m), ...cancel(m) }),
  'soundboard-trigger': (m) => ({ type: 'soundboard-trigger', ...soundboardTrigger(m) }),
  'soundboard-stop': () => ({ type: 'soundboard-stop' }),
  'soundboard-fetch-request': (m) => ({ type: 'soundboard-fetch-request', to: target(m), requestId: requestId(m), hashes: hashes(m.hashes) }),
  'soundboard-fetch-signal': (m) => ({ type: 'soundboard-fetch-signal', to: target(m), ...signal(m) }),
  'soundboard-fetch-cancel': (m) => ({ type: 'soundboard-fetch-cancel', to: target(m), ...cancel(m) }),
  'chat-image-fetch-request': (m) => ({
    type: 'chat-image-fetch-request',
    to: target(m),
    requestId: requestId(m),
    hashes: hashes(m.hashes, MAX_CHAT_IMAGE_FETCH_HASHES),
  }),
  'chat-image-fetch-signal': (m) => ({ type: 'chat-image-fetch-signal', to: target(m), ...signal(m) }),
  'chat-image-fetch-cancel': (m) => ({ type: 'chat-image-fetch-cancel', to: target(m), ...cancel(m) }),
  'shared-folder-fetch-request': (m) => ({ type: 'shared-folder-fetch-request', to: target(m), ...sharedFolderRequest(m) }),
  'shared-folder-fetch-signal': (m) => ({ type: 'shared-folder-fetch-signal', to: target(m), ...signal(m) }),
  'shared-folder-fetch-cancel': (m) => ({ type: 'shared-folder-fetch-cancel', to: target(m), ...cancel(m) }),
  'shared-folder-notice': (m) => ({ type: 'shared-folder-notice', to: target(m), shared: flag(m.shared) }),
  // Like the server's slot, anything but a camera is a screen.
  'claim-spotlight': (m) => ({ type: 'claim-spotlight', kind: m.kind === 'camera' ? 'camera' : 'screen', ...optional(m, 'force', Boolean) }),
  'release-spotlight': () => ({ type: 'release-spotlight' }),
  'update-rooms': (m) => ({ type: 'update-rooms', spaceId: id(m.spaceId), rooms: sanitizeRoomList(m.rooms), rev: revision(m.rev) }),
  'rename-space': (m) => ({ type: 'rename-space', spaceId: id(m.spaceId), box: need(sanitizeSealedBox(m.box, wireCap(SEALED_TEXT_MAX_LEN))) }),
  'claim-ownership': () => ({ type: 'claim-ownership' }),
  'set-banner': (m) => ({ type: 'set-banner', box: bannerBox(m.box) }),
  'set-space-ui-accent': (m) => ({ type: 'set-space-ui-accent', box: uiAccentBox(m.box) }),
  'set-space-note': (m) => ({ type: 'set-space-note', box: noteBox(m.box) }),
  'kick-user': (m) => ({ type: 'kick-user', userId: need(id(m.userId)), scope: m.scope === 'space' ? 'space' : 'room' }),
  'set-room-lock': (m) => ({ type: 'set-room-lock', room: need(sanitizeSpaceOrRoomId(m.room)), locked: flag(m.locked) }),
  'set-soundboard-mute': (m) => ({ type: 'set-soundboard-mute', userId: need(id(m.userId)), muted: flag(m.muted) }),
  'transfer-ownership': (m) => ({ type: 'transfer-ownership', toUserId: need(id(m.toUserId)), sig: need(sanitizeIdentityProof(m.sig)) }),
  'set-space-fallbacks': (m) => ({ type: 'set-space-fallbacks', urls: sanitizeSignalingEndpoints(m.urls) }),
  'move-space': (m) => ({ type: 'move-space', ...moveLine(m) }),
  'seed-moderation': (m) => ({
    type: 'seed-moderation',
    fallbackUrls: sanitizeSignalingEndpoints(m.fallbackUrls),
    ...spaceNameBox(m.spaceNameBox),
    ...(noteBox(m.noteBox) ? { noteBox: noteBox(m.noteBox)! } : {}),
  }),
  rehome: () => ({ type: 'rehome' }),
  'set-ledger': (m) => ({ type: 'set-ledger', ledger: need(sanitizeLedger(m.ledger)) }),
  'seed-ledger': (m) => ({ type: 'seed-ledger', ledger: need(sanitizeLedger(m.ledger)) }),
  'check-space': (m) => ({ type: 'check-space', spaceId: id(m.spaceId), ...secret(m) }),
  'host-addresses': (m) => ({
    type: 'host-addresses',
    spaceId: need(id(m.spaceId)),
    userId: need(id(m.userId)),
    fp: need(sanitizeFingerprint(m.fp) || null),
    seq: revision(m.seq),
    urls: sanitizeSignalingEndpoints(m.urls),
    sig: need(sanitizeIdentityProof(m.sig) || null),
  }),
  // A line and a reaction need their mid: it is inside the box's AAD.
  chat: (m) => ({ type: 'chat', mid: need(sanitizeChatId(m.mid)), ...(m.reaction === true ? reaction(m) : boxLine(m)) }),
  whisper: (m) => ({ type: 'whisper', ...whisperLine(m) }),
  roll: (m) => {
    const target = rollTarget(m);
    return {
      type: 'roll',
      mid: need(sanitizeChatId(m.mid)),
      box: need(sanitizeSealedBox(m.box)),
      ...target,
      ...(target.to ? { keys: need(sanitizeWhisperKeys(m.keys)) } : {}),
    };
  },
  ping: () => ({ type: 'ping' }),
};

/** Never throws: malformed JSON, an unknown type, or a message its row cannot build is null. */
function parseBy<U extends { type: string }>(table: Wire<U>, data: string): U | null {
  return (
    attempt(() => {
      const raw: unknown = JSON.parse(data);
      if (!raw || typeof raw !== 'object') return null;
      const type = (raw as Raw).type;
      if (typeof type !== 'string' || !Object.hasOwn(table, type)) return null;
      return (table[type as U['type']] as (m: Raw) => U)(raw as Raw);
    }) ?? null
  );
}

/** Every message rebuilt by its row, because a client may send anything. */
export function parseClientMessage(data: string): ClientMessage | null {
  return parseBy(CLIENT_WIRE, data);
}

/** Every message rebuilt by its row, because a Space may point at ANY signaling server. */
export function parseServerMessage(data: string): ServerMessage | null {
  return parseBy(SERVER_WIRE, data);
}
