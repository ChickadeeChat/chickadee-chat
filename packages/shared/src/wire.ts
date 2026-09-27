import { PEER_MIRRORS, type MirrorPayload, type PeerMirrorType } from './peerMirrors';
import type { ClientMessage, Peer, ServerMessage, SpacePresence } from './protocol';
import {
  MAX_DISPLAY_NAME_LEN,
  MAX_ID_LEN,
  MAX_VOICE_PREF_LEN,
  clampString,
  sanitizeAccentColor,
  sanitizeAvatarDataUrl,
  sanitizeBannedUsers,
  sanitizeBannerDataUrl,
  sanitizeCustomStatus,
  sanitizeRoomList,
  sanitizeSignalingEndpoints,
  sanitizeSoundboardClips,
  sanitizeStatus,
  sanitizeUiAccentColor,
} from './sanitize';

type Raw = Record<string, unknown>;
type Wire<U extends { type: string }> = { [T in U['type']]: (m: Raw) => Extract<U, { type: T }> };

const UNUSABLE = new Error('unusable message');

/** A required field that is empty gives up on the whole message; parse returns null for it. */
function need<T>(value: T | null | undefined): T {
  if (!value) throw UNUSABLE;
  return value;
}

const id = (value: unknown): string => clampString(value, MAX_ID_LEN);
const idOrNull = (value: unknown): string | null => id(value) || null;
const flag = (value: unknown): boolean => value === true;
const ids = (value: unknown): string[] => (Array.isArray(value) ? value.map(id).filter(Boolean) : []);
const record = (value: unknown): Raw => need(typeof value === 'object' ? (value as Raw | null) : null);

/** An entry it cannot build is dropped and the rest kept. */
function list<T>(value: unknown, build: (entry: unknown) => T): T[] {
  if (!Array.isArray(value)) return [];
  const out: T[] = [];
  for (const entry of value) {
    try {
      out.push(build(entry));
    } catch {
      continue;
    }
  }
  return out;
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
const SERVER_WIRE: Partial<Wire<ServerMessage>> = {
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
      ...optional(m, 'spotlightKind', (v) => (v === 'screen' || v === 'camera' ? v : null)),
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
  'ban-state': (m) => ({ type: 'ban-state', spaceId: need(id(m.spaceId)), bannedUsers: sanitizeBannedUsers(m.bannedUsers) }),
  'space-fallbacks-state': (m) => ({ type: 'space-fallbacks-state', spaceId: need(id(m.spaceId)), urls: sanitizeSignalingEndpoints(m.urls) }),
  'space-lock-state': (m) => ({ type: 'space-lock-state', spaceId: need(id(m.spaceId)), locked: flag(m.locked) }),
  'space-shared-folders-state': (m) => ({ type: 'space-shared-folders-state', spaceId: need(id(m.spaceId)), off: flag(m.off) }),
  'room-lock-state': (m) => ({ type: 'room-lock-state', spaceId: need(id(m.spaceId)), room: need(id(m.room)), locked: flag(m.locked) }),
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
 * server. Never throws: a message its row cannot build is null.
 */
export function parseServerMessage(data: string): ServerMessage | null {
  const raw = parseTyped(data);
  if (!raw) return null;
  const type = raw.type as ServerMessage['type'];
  const build = Object.hasOwn(SERVER_WIRE, type) ? (SERVER_WIRE[type] as (m: Raw) => ServerMessage) : undefined;
  if (!build) return raw as unknown as ServerMessage;
  try {
    return build(raw);
  } catch {
    return null;
  }
}
