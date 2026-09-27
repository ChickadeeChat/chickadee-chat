import { PEER_MIRRORS, type MirrorPayload, type PeerMirrorType } from './peerMirrors';
import type { ClientMessage, Peer, ServerMessage, SpacePresence } from './protocol';
import {
  CHAT_MAX_LEN,
  MAX_CHAT_IMAGE_FETCH_HASHES,
  MAX_DISPLAY_NAME_LEN,
  MAX_FILE_REASON_LEN,
  MAX_ID_LEN,
  MAX_VOICE_PREF_LEN,
  clampString,
  sanitizeAccentColor,
  sanitizeAvatarDataUrl,
  sanitizeBannedUsers,
  sanitizeBannerDataUrl,
  sanitizeChatId,
  sanitizeChatImage,
  sanitizeContentHashes,
  sanitizeCustomStatus,
  sanitizeFileOfferFiles,
  sanitizeFileOfferMeta,
  sanitizeRoomList,
  sanitizeSignalingEndpoints,
  sanitizeSoundboardClips,
  sanitizeSoundboardTriggerSource,
  sanitizeStatus,
  sanitizeUiAccentColor,
} from './sanitize';
import { sanitizeSharedFolderFiles, sanitizeSharedFolderRev } from './sharedFolder';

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
    displayName: clampString(p.displayName, MAX_DISPLAY_NAME_LEN) || 'Anonymous',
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

/** The pull families' shared shape: a request's own id, addressed from its sender. */
const addressed = (m: Raw) => ({ from: need(id(m.from)), requestId: need(id(m.requestId)) });

/** A signal carries an sdp or a candidate; one that fails is left off, as the server relays it verbatim. */
function signal(m: Raw) {
  const sdp = attempt(() => description(m.sdp));
  const ice = attempt(() => candidate(m.candidate));
  return { ...addressed(m), ...(sdp ? { sdp } : {}), ...(ice ? { candidate: ice } : {}) };
}

const cancel = (m: Raw) => ({ ...addressed(m), ...reason(m) });

const hashes = (value: unknown, max?: number): string[] => {
  const out = sanitizeContentHashes(value, max);
  return need(out.length ? out : null);
};

const MIRRORS = Object.fromEntries(
  (Object.keys(PEER_MIRRORS) as PeerMirrorType[]).map((type) => [
    type,
    (m: Raw) => ({ ...mirrorWire(type, m), type, from: need(id(m.from)) }),
  ]),
) as unknown as Wire<Extract<ServerMessage, { type: PeerMirrorType }>>;

/**
 * One row per server message type: the message rebuilt as a fresh literal with
 * the rules the server applies to the same fields.
 */
const SERVER_WIRE: Wire<ServerMessage> = {
  ...MIRRORS,
  'space-peer-status': (m) => ({ type: 'space-peer-status', userId: need(id(m.userId)), ...mirrorWire('status-state', m) }),
  'space-peer-soundboard': (m) => ({ type: 'space-peer-soundboard', userId: need(id(m.userId)), ...mirrorWire('soundboard-manifest-state', m) }),
  'space-peer-shared-folder': (m) => ({ type: 'space-peer-shared-folder', userId: need(id(m.userId)), ...mirrorWire('shared-folder-state', m) }),
  welcome: (m) => {
    // Kept only when non-empty, so a server cannot blank the name this client holds.
    const spaceName = clampString(m.spaceName, MAX_DISPLAY_NAME_LEN);
    return {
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
      ...optional(m, 'spaceLocked', flag),
      ...optional(m, 'bannedUsers', sanitizeBannedUsers),
      ...optional(m, 'fallbackSignalingUrls', sanitizeSignalingEndpoints),
      ...(spaceName ? { spaceName } : {}),
      ...optional(m, 'sharedFoldersOff', flag),
    };
  },
  'peer-joined': (m) => ({ type: 'peer-joined', peer: peer(m.peer) }),
  'peer-left': (m) => ({ type: 'peer-left', peerId: need(id(m.peerId)) }),
  'space-presence': (m) => ({ type: 'space-presence', presence: list(m.presence, spacePresence) }),
  'space-peer-update': (m) => ({ type: 'space-peer-update', presence: spacePresence(m.presence) }),
  'space-peer-remove': (m) => ({ type: 'space-peer-remove', userId: need(id(m.userId)) }),
  'space-status': (m) => ({ type: 'space-status', spaceId: id(m.spaceId), exists: flag(m.exists) }),
  offer: (m) => ({ type: 'offer', from: need(id(m.from)), sdp: description(m.sdp) }),
  answer: (m) => ({ type: 'answer', from: need(id(m.from)), sdp: description(m.sdp) }),
  'ice-candidate': (m) => ({ type: 'ice-candidate', from: need(id(m.from)), candidate: candidate(m.candidate) }),
  relink: (m) => ({ type: 'relink', from: need(id(m.from)) }),
  'file-offer': (m) => ({
    type: 'file-offer',
    from: need(id(m.from)),
    transferId: need(id(m.transferId)),
    ...need(sanitizeFileOfferMeta(m.name, m.size)),
    // One bad entry drops the whole offer rather than shrinking it, as the server does.
    ...(m.files === undefined ? {} : { files: need(sanitizeFileOfferFiles(m.files)) }),
  }),
  'file-cancel': (m) => ({ type: 'file-cancel', from: need(id(m.from)), transferId: need(id(m.transferId)), ...reason(m) }),
  'file-fetch-request': (m) => ({ type: 'file-fetch-request', ...addressed(m), transferId: need(id(m.transferId)) }),
  'file-fetch-signal': (m) => ({ type: 'file-fetch-signal', ...signal(m) }),
  'file-fetch-cancel': (m) => ({ type: 'file-fetch-cancel', ...cancel(m) }),
  'soundboard-trigger': (m) => ({
    type: 'soundboard-trigger',
    from: need(id(m.from)),
    source: need(sanitizeSoundboardTriggerSource(m.source)),
    clipId: need(id(m.clipId)),
  }),
  'soundboard-fetch-request': (m) => ({ type: 'soundboard-fetch-request', ...addressed(m), hashes: hashes(m.hashes) }),
  'soundboard-fetch-signal': (m) => ({ type: 'soundboard-fetch-signal', ...signal(m) }),
  'soundboard-fetch-cancel': (m) => ({ type: 'soundboard-fetch-cancel', ...cancel(m) }),
  'chat-image-fetch-request': (m) => ({
    type: 'chat-image-fetch-request',
    ...addressed(m),
    hashes: hashes(m.hashes, MAX_CHAT_IMAGE_FETCH_HASHES),
  }),
  'chat-image-fetch-signal': (m) => ({ type: 'chat-image-fetch-signal', ...signal(m) }),
  'chat-image-fetch-cancel': (m) => ({ type: 'chat-image-fetch-cancel', ...cancel(m) }),
  // `files` asks for a download and `rev` conditions a catalog request, never both.
  'shared-folder-fetch-request': (m) => {
    if (m.files !== undefined) {
      return { type: 'shared-folder-fetch-request', ...addressed(m), files: need(sanitizeSharedFolderFiles(m.files)) };
    }
    const rev = sanitizeSharedFolderRev(m.rev);
    return { type: 'shared-folder-fetch-request', ...addressed(m), ...(rev ? { rev } : {}) };
  },
  'shared-folder-fetch-signal': (m) => ({ type: 'shared-folder-fetch-signal', ...signal(m) }),
  'shared-folder-fetch-cancel': (m) => ({ type: 'shared-folder-fetch-cancel', ...cancel(m) }),
  'shared-folder-notice': (m) => ({ type: 'shared-folder-notice', from: need(id(m.from)), shared: flag(m.shared) }),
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
  'space-lock-state': (m) => ({ type: 'space-lock-state', spaceId: need(id(m.spaceId)), locked: flag(m.locked) }),
  'space-shared-folders-state': (m) => ({ type: 'space-shared-folders-state', spaceId: need(id(m.spaceId)), off: flag(m.off) }),
  'soundboard-mute-state': (m) => ({
    type: 'soundboard-mute-state',
    room: need(id(m.room)),
    userId: need(id(m.userId)),
    muted: flag(m.muted),
  }),
  'ban-state': (m) => ({ type: 'ban-state', spaceId: need(id(m.spaceId)), bannedUsers: sanitizeBannedUsers(m.bannedUsers) }),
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
    reason: need(oneOf(m.reason, ['banned', 'space-locked', 'identity-conflict', 'space-full'] as const)),
  }),
  // handleChat's rules: a reaction carries no reply or image, and a line with neither text nor image is dropped.
  chat: (m) => {
    const reaction = m.reaction === true;
    const text = clampString(m.text, CHAT_MAX_LEN);
    const image = reaction ? null : sanitizeChatImage(m.image);
    const replyTo = reaction ? undefined : sanitizeChatId(m.replyTo);
    if (!text && !image) throw UNUSABLE;
    return {
      type: 'chat',
      from: need(id(m.from)),
      userId: need(id(m.userId)),
      text,
      ...(reaction ? { reaction } : {}),
      mid: need(sanitizeChatId(m.mid)),
      ...(replyTo ? { replyTo } : {}),
      ...(image ? { image } : {}),
    };
  },
  pong: () => ({ type: 'pong' }),
};

function parseTyped(data: string): Raw | null {
  try {
    const parsed: unknown = JSON.parse(data);
    return parsed && typeof parsed === 'object' && typeof (parsed as Raw).type === 'string' ? (parsed as Raw) : null;
  } catch {
    return null;
  }
}

/** Checks only `type`: each server handler clamps the fields it stores or forwards. */
export function parseClientMessage(data: string): ClientMessage | null {
  return parseTyped(data) as ClientMessage | null;
}

/**
 * Every message rebuilt by its row, because a Space may point at ANY signaling
 * server. Never throws: an unknown type, or a message its row cannot build, is null.
 */
export function parseServerMessage(data: string): ServerMessage | null {
  const raw = parseTyped(data);
  if (!raw || !Object.hasOwn(SERVER_WIRE, raw.type as string)) return null;
  const build = SERVER_WIRE[raw.type as ServerMessage['type']] as (m: Raw) => ServerMessage;
  return attempt(() => build(raw)) ?? null;
}
