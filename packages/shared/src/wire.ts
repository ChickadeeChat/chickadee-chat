import { sanitizeDiceRoll, sanitizeDiceSpec } from './dice';
import { DELTA_MIRROR, PEER_MIRRORS, type MirrorPayload, type PeerMirrorType } from './peerMirrors';
import type { ChatReplay, ClientMessage, Peer, ServerMessage, SpaceDeltaMessage, SpaceDeltaType, SpacePresence } from './protocol';
import {
  CHAT_MAX_LEN,
  CHAT_REPLAY_MAX,
  MAX_CHAT_IMAGE_FETCH_HASHES,
  MAX_DISPLAY_NAME_LEN,
  MAX_FILE_REASON_LEN,
  MAX_ID_LEN,
  MAX_SPACE_MOVE_SESSIONS,
  MAX_VOICE_PREF_LEN,
  MAX_WHISPER_RECIPIENTS,
  SEALED_OFFER_MAX_LEN,
  clampString,
  sanitizeAccentColor,
  sanitizeAvatarDataUrl,
  sanitizePersonList,
  sanitizeBannerDataUrl,
  sanitizeChatId,
  sanitizeContentHashes,
  sanitizeCustomStatus,
  sanitizeFileOffer,
  sanitizeIdentityToken,
  sanitizeRoomList,
  sanitizeSealedBox,
  sanitizeSignalingEndpoints,
  sanitizeSoundboardClips,
  sanitizeSoundboardTriggerSource,
  sanitizeSpaceOrRoomId,
  sanitizeStatus,
  sanitizeUiAccentColor,
  sanitizeWhisperKey,
  sanitizeWhisperKeys,
} from './sanitize';
import { sanitizeSharedFolderFiles, sanitizeSharedFolderRev } from './sharedFolder';
import { SPACE_SWITCH_NAMES, type SpaceSwitches } from './spaceSwitches';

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
const ids = (value: unknown): string[] => (Array.isArray(value) ? value.map(id).filter(Boolean) : []);
const record = (value: unknown): Raw => need(typeof value === 'object' ? (value as Raw | null) : null);
const oneOf = <T extends string>(value: unknown, allowed: readonly T[]): T | null =>
  allowed.includes(value as T) ? (value as T) : null;

const spaceSwitch = (value: unknown) => need(oneOf(value, SPACE_SWITCH_NAMES));
/** Known switches with a boolean value only; anything else is no record, never off. */
const spaceSwitches = (value: unknown): SpaceSwitches => {
  const m = typeof value === 'object' && value !== null ? (value as Raw) : {};
  return Object.fromEntries(SPACE_SWITCH_NAMES.filter((name) => typeof m[name] === 'boolean').map((name) => [name, m[name]]));
};

/** An entry it cannot build is dropped and the rest kept. */
function list<T>(value: unknown, build: (entry: unknown) => T): T[] {
  return Array.isArray(value)
    ? value.map((entry) => attempt(() => build(entry))).filter((built): built is T => built !== undefined)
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
    displayName: mirrorWire('name-state', { displayName: p.displayName }).displayName,
    muted: Boolean(p.muted),
    speaking: Boolean(p.speaking),
    cameraOn: Boolean(p.cameraOn),
    screenStreamId: idOrNull(p.screenStreamId),
    deafened: Boolean(p.deafened),
    status: sanitizeStatus(p.status),
    customStatus: sanitizeCustomStatus(p.customStatus),
    avatarDataUrl: sanitizeAvatarDataUrl(p.avatarDataUrl),
    voicePreference: clampString(p.voicePreference, MAX_VOICE_PREF_LEN),
    accentColor: sanitizeAccentColor(p.accentColor),
    wantsVideo: sink.wantsVideo,
    videoSubscriptions: sink.subscriptions,
    soundboardClips: sanitizeSoundboardClips(p.soundboardClips),
    sharedFolder: Boolean(p.sharedFolder),
    whispersOff: Boolean(p.whispersOff),
    whisperKey: sanitizeWhisperKey(p.whisperKey),
  };
}

function spacePresence(value: unknown): SpacePresence {
  const s = record(value);
  return {
    peer: peer(s.peer),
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

/** A signal carries an sdp or a candidate; one that fails is left off, and the signal still goes. */
function signal(m: Raw) {
  const sdp = attempt(() => description(m.sdp));
  const ice = attempt(() => candidate(m.candidate));
  return { requestId: requestId(m), ...(sdp ? { sdp } : {}), ...(ice ? { candidate: ice } : {}) };
}

const cancel = (m: Raw) => ({ requestId: requestId(m), ...reason(m) });

const hashes = (value: unknown, max?: number): string[] => {
  const out = sanitizeContentHashes(value, max);
  return need(out.length ? out : null);
};

// A box is the whole offer, sealed; one bad entry drops a plain offer rather than shrinking it.
const fileOffer = (m: Raw) => ({
  transferId: need(id(m.transferId)),
  ...(m.box === undefined ? need(sanitizeFileOffer(m)) : { box: need(sanitizeSealedBox(m.box, SEALED_OFFER_MAX_LEN)) }),
});

const soundboardTrigger = (m: Raw) => ({
  source: need(sanitizeSoundboardTriggerSource(m.source)),
  clipId: need(id(m.clipId)),
});

// `files` asks for a download and `rev` conditions a catalog request, never both.
function sharedFolderRequest(m: Raw) {
  if (m.files !== undefined) return { requestId: requestId(m), files: need(sanitizeSharedFolderFiles(m.files)) };
  const rev = sanitizeSharedFolderRev(m.rev);
  return { requestId: requestId(m), ...(rev ? { rev } : {}) };
}

/** A reaction is plaintext, room-only and never empty. */
const reaction = (m: Raw) => ({ reaction: true as const, text: need(clampString(m.text, CHAT_MAX_LEN)) });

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

/** A sealed Space move; `keys` may be empty, since an owner alone still closes the old Space. */
const moveLine = (m: Raw) => ({
  mid: need(sanitizeChatId(m.mid)),
  box: need(sanitizeSealedBox(m.box)),
  keys: sanitizeWhisperKeys(m.keys, MAX_SPACE_MOVE_SESSIONS) ?? {},
});

const replyTo = (m: Raw): { replyTo?: string } => {
  const target = sanitizeChatId(m.replyTo);
  return target ? { replyTo: target } : {};
};

/** A present `to` that is unusable drops the roll rather than letting it fall back to an open one. */
const rollTarget = (m: Raw): { to?: string[]; scope?: 'space' } =>
  m.to !== undefined ? { to: recipients(m.to) } : m.scope === 'space' ? { scope: 'space' } : {};

function chatReplay(value: unknown): ChatReplay {
  const r = record(value);
  const head = {
    userId: need(id(r.userId)),
    mid: need(sanitizeChatId(r.mid)),
    ...optional(r, 'room', (v) => need(id(v))),
    name: clampString(r.name, MAX_DISPLAY_NAME_LEN),
    ago: Number.isSafeInteger(r.ago) && (r.ago as number) > 0 ? (r.ago as number) : 0,
  };
  return r.roll !== undefined ? { ...head, roll: need(sanitizeDiceRoll(r.roll)), ...replyTo(r) } : { ...head, box: need(sanitizeSealedBox(r.box)) };
}

const chatReplays = (value: unknown): ChatReplay[] => list(value, chatReplay).slice(-CHAT_REPLAY_MAX);

/** Kept only when non-empty, so a blank cannot overwrite a name someone holds. */
const spaceName = (value: unknown): { spaceName?: string } => {
  const name = clampString(value, MAX_DISPLAY_NAME_LEN);
  return name ? { spaceName: name } : {};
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
  welcome: (m) => ({
    type: 'welcome',
    selfId: need(id(m.selfId)),
    peers: list(m.peers, peer),
    rooms: sanitizeRoomList(m.rooms),
    ...optional(m, 'spotlightHolderId', idOrNull),
    ...optional(m, 'spotlightKind', (kind) => stageKind(idOrNull(m.spotlightHolderId), kind)),
    ...optional(m, 'ownerId', idOrNull),
    ...optional(m, 'bannerDataUrl', sanitizeBannerDataUrl),
    ...optional(m, 'uiAccentColor', sanitizeUiAccentColor),
    ...optional(m, 'moderatorId', idOrNull),
    ...optional(m, 'mutedSoundboards', ids),
    ...optional(m, 'lockedRooms', ids),
    ...optional(m, 'bannedUsers', sanitizePersonList),
    ...optional(m, 'fallbackSignalingUrls', sanitizeSignalingEndpoints),
    ...spaceName(m.spaceName),
    ...optional(m, 'spaceSwitches', spaceSwitches),
    ...optional(m, 'recentSpaceChat', chatReplays),
    ...optional(m, 'recentRoomChat', (v) => chatReplays(v).filter((r) => r.room)),
    ...(m.serverRolls === true ? { serverRolls: true as const } : {}),
    ...(m.spaceMove === true ? { spaceMove: true as const } : {}),
  }),
  'peer-joined': (m) => ({ type: 'peer-joined', peer: peer(m.peer) }),
  'peer-left': (m) => ({ type: 'peer-left', peerId: need(id(m.peerId)) }),
  'space-presence': (m) => ({ type: 'space-presence', presence: list(m.presence, spacePresence) }),
  'space-peer-update': (m) => ({ type: 'space-peer-update', presence: spacePresence(m.presence) }),
  'space-peer-remove': (m) => ({ type: 'space-peer-remove', userId: need(id(m.userId)) }),
  'space-status': (m) => {
    const reason = oneOf(m.reason, ['not-found', 'wrong-secret'] as const);
    return { type: 'space-status', spaceId: id(m.spaceId), exists: flag(m.exists), ...(reason ? { reason } : {}) };
  },
  offer: (m) => ({ type: 'offer', from: sender(m), sdp: description(m.sdp) }),
  answer: (m) => ({ type: 'answer', from: sender(m), sdp: description(m.sdp) }),
  'ice-candidate': (m) => ({ type: 'ice-candidate', from: sender(m), candidate: candidate(m.candidate) }),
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
  'rooms-updated': (m) => ({ type: 'rooms-updated', spaceId: need(id(m.spaceId)), rooms: sanitizeRoomList(m.rooms) }),
  'space-renamed': (m) => ({
    type: 'space-renamed',
    spaceId: need(id(m.spaceId)),
    newSpaceName: need(clampString(m.newSpaceName, MAX_DISPLAY_NAME_LEN)),
  }),
  'owner-state': (m) => ({ type: 'owner-state', spaceId: need(id(m.spaceId)), ownerId: idOrNull(m.ownerId) }),
  'banner-state': (m) => ({
    type: 'banner-state',
    spaceId: need(id(m.spaceId)),
    bannerDataUrl: sanitizeBannerDataUrl(m.bannerDataUrl),
    updatedBy: id(m.updatedBy),
  }),
  'space-ui-accent-state': (m) => ({
    type: 'space-ui-accent-state',
    spaceId: need(id(m.spaceId)),
    uiAccentColor: sanitizeUiAccentColor(m.uiAccentColor),
    updatedBy: id(m.updatedBy),
  }),
  'moderator-state': (m) => ({ type: 'moderator-state', holderId: idOrNull(m.holderId) }),
  'room-lock-state': (m) => ({ type: 'room-lock-state', spaceId: need(id(m.spaceId)), room: need(id(m.room)), locked: flag(m.locked) }),
  'space-switch-state': (m) => ({ type: 'space-switch-state', spaceId: need(id(m.spaceId)), name: spaceSwitch(m.name), on: flag(m.on) }),
  'soundboard-mute-state': (m) => ({
    type: 'soundboard-mute-state',
    room: need(id(m.room)),
    userId: need(id(m.userId)),
    muted: flag(m.muted),
  }),
  'ban-state': (m) => ({ type: 'ban-state', spaceId: need(id(m.spaceId)), bannedUsers: sanitizePersonList(m.bannedUsers) }),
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
  'join-denied': (m) => ({
    type: 'join-denied',
    spaceId: need(id(m.spaceId)),
    reason: need(oneOf(m.reason, ['banned', 'space-locked', 'identity-conflict', 'space-full', 'space-moved'] as const)),
  }),
  // A reaction's mid is the server's, and a line's is inside its box's AAD, so neither may be missing.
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
      roll: need(sanitizeDiceRoll(m.roll)),
      ...target,
      ...(target.to || target.scope ? {} : { room: need(id(m.room)) }),
      ...replyTo(m),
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
  // token is null (denied identity-conflict), and only a non-null banner or UI
  // accent seeds, so a junk one is null while an absent or null one stays off.
  join: (m) => ({
    type: 'join',
    spaceId: need(sanitizeSpaceOrRoomId(m.spaceId)),
    room: sanitizeSpaceOrRoomId(m.room) || null,
    displayName: mirrorWire('name-state', { displayName: m.displayName }).displayName,
    userId: need(id(m.userId)),
    rooms: sanitizeRoomList(m.rooms),
    status: sanitizeStatus(m.status),
    customStatus: sanitizeCustomStatus(m.customStatus),
    avatarDataUrl: sanitizeAvatarDataUrl(m.avatarDataUrl),
    voicePreference: clampString(m.voicePreference, MAX_VOICE_PREF_LEN),
    accentColor: sanitizeAccentColor(m.accentColor),
    ...secret(m),
    identityToken: sanitizeIdentityToken(m.identityToken),
    ...optional(m, 'ownerId', idOrNull),
    ...(m.bannerDataUrl == null ? {} : { bannerDataUrl: sanitizeBannerDataUrl(m.bannerDataUrl) }),
    ...(m.uiAccentColor == null ? {} : { uiAccentColor: sanitizeUiAccentColor(m.uiAccentColor) }),
    soundboardClips: sanitizeSoundboardClips(m.soundboardClips),
    // Strict, unlike the shared-folder-state mirror's Boolean.
    sharedFolder: flag(m.sharedFolder),
    whispersOff: flag(m.whispersOff),
    whisperKey: sanitizeWhisperKey(m.whisperKey),
    // A build from before the handshake sends none.
    protocol: Number.isSafeInteger(m.protocol) && (m.protocol as number) > 0 ? (m.protocol as number) : 0,
  }),
  'join-room': (m) => ({ type: 'join-room', room: sanitizeSpaceOrRoomId(m.room) || null }),
  offer: (m) => ({ type: 'offer', to: target(m), sdp: description(m.sdp) }),
  answer: (m) => ({ type: 'answer', to: target(m), sdp: description(m.sdp) }),
  'ice-candidate': (m) => ({ type: 'ice-candidate', to: target(m), candidate: candidate(m.candidate) }),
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
  'update-rooms': (m) => ({ type: 'update-rooms', spaceId: id(m.spaceId), rooms: sanitizeRoomList(m.rooms) }),
  'rename-space': (m) => ({
    type: 'rename-space',
    spaceId: id(m.spaceId),
    newSpaceName: need(clampString(m.newSpaceName, MAX_DISPLAY_NAME_LEN)),
  }),
  'claim-ownership': () => ({ type: 'claim-ownership' }),
  'set-banner': (m) => ({ type: 'set-banner', bannerDataUrl: sanitizeBannerDataUrl(m.bannerDataUrl) }),
  'set-space-ui-accent': (m) => ({ type: 'set-space-ui-accent', uiAccentColor: sanitizeUiAccentColor(m.uiAccentColor) }),
  'kick-user': (m) => ({ type: 'kick-user', userId: need(id(m.userId)), scope: m.scope === 'space' ? 'space' : 'room' }),
  'ban-user': (m) => ({ type: 'ban-user', userId: need(id(m.userId)) }),
  'unban-user': (m) => ({ type: 'unban-user', userId: need(id(m.userId)) }),
  'set-room-lock': (m) => ({ type: 'set-room-lock', room: need(sanitizeSpaceOrRoomId(m.room)), locked: flag(m.locked) }),
  'set-soundboard-mute': (m) => ({ type: 'set-soundboard-mute', userId: need(id(m.userId)), muted: flag(m.muted) }),
  'transfer-ownership': (m) => ({ type: 'transfer-ownership', toUserId: need(id(m.toUserId)) }),
  'set-space-fallbacks': (m) => ({ type: 'set-space-fallbacks', urls: sanitizeSignalingEndpoints(m.urls) }),
  'set-space-switch': (m) => ({ type: 'set-space-switch', name: spaceSwitch(m.name), on: flag(m.on) }),
  'move-space': (m) => ({ type: 'move-space', ...moveLine(m) }),
  'seed-moderation': (m) => ({
    type: 'seed-moderation',
    bannedUsers: sanitizePersonList(m.bannedUsers),
    switches: spaceSwitches(m.switches),
    fallbackUrls: sanitizeSignalingEndpoints(m.fallbackUrls),
    ...spaceName(m.spaceName),
  }),
  'check-space': (m) => ({ type: 'check-space', spaceId: id(m.spaceId), ...secret(m) }),
  // A line needs its mid (it is inside the box's AAD); the server mints a reaction's.
  chat: (m) => (m.reaction === true ? { type: 'chat', ...reaction(m) } : { type: 'chat', mid: need(sanitizeChatId(m.mid)), ...boxLine(m) }),
  whisper: (m) => ({ type: 'whisper', ...whisperLine(m) }),
  roll: (m) => ({ type: 'roll', spec: need(sanitizeDiceSpec(m.spec)), ...rollTarget(m), ...replyTo(m) }),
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
