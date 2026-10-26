import { MAX_SINK_SUBSCRIPTIONS } from './capacity';
import type { ClientMessage, Peer, SpaceDeltaMessage, SpaceDeltaType } from './protocol';
import {
  MAX_DISPLAY_NAME_LEN,
  MAX_ID_LEN,
  MAX_VOICE_PREF_LEN,
  clampString,
  sanitizeAccentColor,
  sanitizeAvatarDataUrl,
  sanitizeCustomStatus,
  sanitizeSoundboardClips,
  sanitizeStatus,
  sanitizeWhisperKey,
} from './sanitize';

/**
 * How far a mirror fans out. `space-full` ships the whole `SpacePresence`;
 * `space-delta` ships only the changed fields, which is what keeps an idle-timer
 * status flip, or a soundboard clip rename, from re-sending every member's
 * avatar across the Space.
 */
export type MirrorScope = 'room' | 'space-full' | 'space-delta';

export type PeerMirrorType =
  | 'mic-state'
  | 'speaking-state'
  | 'cam-state'
  | 'screen-state'
  | 'deafen-state'
  | 'status-state'
  | 'avatar-state'
  | 'voice-state'
  | 'accent-state'
  | 'name-state'
  | 'soundboard-manifest-state'
  | 'shared-folder-state'
  | 'whisper-state'
  | 'sink-state';

/** What travels: the message minus its discriminant, which the relay re-stamps. */
export type MirrorPayload<T extends PeerMirrorType> = Omit<Extract<ClientMessage, { type: T }>, 'type'>;

/** Fields of the join message, which a row's `join` fills in for its mirror. */
export type JoinMirrorFields = Partial<Omit<Extract<ClientMessage, { type: 'join' }>, 'type'>>;

/** Every client message but a peer mirror: a client's own mirrors go through its Local Peer alone. */
export type NonMirrorMessage = Exclude<ClientMessage, { type: PeerMirrorType }>;

interface PeerMirror<P> {
  readonly scope: MirrorScope;
  /**
   * Clamps the inbound payload into a FRESH literal, in both parses: the
   * server's of the client's message, the client's of the relay. Building a new
   * object rather than spreading the raw message is what stops a client
   * smuggling extra properties into a room-wide (or space-wide) fan-out.
   */
  readonly wire: (msg: P) => P;
  /** Payload → Peer fields. The one statement of the mapping, used by both sides. */
  readonly patch: (payload: P) => Partial<Peer>;
  /**
   * The message type a `space-delta` row fans out Space-wide, on exactly the
   * delta rows (the table's test asserts it both ways). Named per row rather
   * than shared: a second row switched to 'space-delta' would otherwise have
   * broadcast the FIRST one's message, typechecked, and passed every test.
   */
  readonly delta?: SpaceDeltaType;
  /**
   * Client-only: the join fields that carry this mirror, so the Peer a fresh
   * socket's join builds already holds it. Absent, the client's Local Peer sends
   * the mirror right after the join instead. room.test.ts checks every mirror
   * declared here lands on the Peer the server builds from the join.
   */
  readonly join?: (payload: P) => JoinMirrorFields;
}

type PeerMirrorTable = { [T in PeerMirrorType]: PeerMirror<MirrorPayload<T>> };

/**
 * The single description of every per-peer mirror: what it puts on the wire, which
 * Peer field it writes, and how far it fans out. The signaling server's dispatch
 * and the renderer's presence reducer both read it, so a new mirror cannot arrive
 * on one side and silently not the other.
 *
 * Typed against `ClientMessage`: the server union differs only by the `from`
 * stamp, and is structurally assignable, so one entry serves both directions.
 *
 * The server's `join` row still reads the join itself rather than being driven
 * from here: the `join` column is the client's statement of which mirrors ride
 * the join, and a server test holds the two in step.
 */
export const PEER_MIRRORS: PeerMirrorTable = {
  'mic-state': {
    scope: 'room',
    wire: (m) => ({ muted: Boolean(m.muted) }),
    patch: (p) => ({ muted: p.muted }),
  },
  'speaking-state': {
    scope: 'room',
    wire: (m) => ({ speaking: Boolean(m.speaking) }),
    patch: (p) => ({ speaking: p.speaking }),
  },
  'cam-state': {
    scope: 'room',
    wire: (m) => ({ on: Boolean(m.on) }),
    patch: (p) => ({ cameraOn: p.on }),
  },
  'screen-state': {
    scope: 'room',
    wire: (m) => ({ streamId: m.streamId === null ? null : clampString(String(m.streamId), MAX_ID_LEN) }),
    patch: (p) => ({ screenStreamId: p.streamId }),
  },
  'deafen-state': {
    scope: 'room',
    wire: (m) => ({ deafened: Boolean(m.deafened) }),
    patch: (p) => ({ deafened: p.deafened }),
  },
  'status-state': {
    scope: 'space-delta',
    wire: (m) => ({ status: sanitizeStatus(m.status), customStatus: sanitizeCustomStatus(m.customStatus) }),
    // An absent customStatus means "none", not "unchanged": the two halves ride
    // one message precisely so they can never be applied out of order.
    patch: (p) => ({ status: p.status, customStatus: p.customStatus ?? null }),
    delta: 'space-peer-status',
    join: (p) => ({ status: p.status, customStatus: p.customStatus }),
  },
  'avatar-state': {
    scope: 'space-full',
    // Clamped before storing or relaying: this one fans out space-wide, so it is
    // the primary amplification-DoS guard.
    wire: (m) => ({ avatarDataUrl: sanitizeAvatarDataUrl(m.avatarDataUrl) }),
    patch: (p) => ({ avatarDataUrl: p.avatarDataUrl }),
    join: (p) => ({ avatarDataUrl: p.avatarDataUrl }),
  },
  'voice-state': {
    scope: 'room',
    wire: (m) => ({ voicePreference: clampString(m.voicePreference, MAX_VOICE_PREF_LEN) }),
    patch: (p) => ({ voicePreference: p.voicePreference }),
    join: (p) => ({ voicePreference: p.voicePreference }),
  },
  'accent-state': {
    scope: 'space-full',
    wire: (m) => ({ accentColor: sanitizeAccentColor(m.accentColor) }),
    patch: (p) => ({ accentColor: p.accentColor }),
    join: (p) => ({ accentColor: p.accentColor }),
  },
  'name-state': {
    // Space-full like the avatar: a rename is rare and made by hand, and it
    // reaches every Space member's list without a new socket.
    scope: 'space-full',
    wire: (m) => ({ displayName: clampString(m.displayName, MAX_DISPLAY_NAME_LEN) || 'Anonymous' }),
    patch: (p) => ({ displayName: p.displayName }),
    join: (p) => ({ displayName: p.displayName }),
  },
  'soundboard-manifest-state': {
    // A delta like status, and for the same reason: this fires on every library
    // edit, and a full presence fan-out would re-send the sender's avatar to
    // every member of the Space for a clip rename.
    scope: 'space-delta',
    wire: (m) => ({ clips: sanitizeSoundboardClips(m.clips) }),
    patch: (p) => ({ soundboardClips: p.clips }),
    delta: 'space-peer-soundboard',
    join: (p) => ({ soundboardClips: p.clips }),
  },
  'shared-folder-state': {
    // A delta for the same reason: an audience change must not re-fan the avatar.
    scope: 'space-delta',
    wire: (m) => ({ shared: Boolean(m.shared) }),
    patch: (p) => ({ sharedFolder: p.shared }),
    delta: 'space-peer-shared-folder',
    join: (p) => ({ sharedFolder: p.shared }),
  },
  'whisper-state': {
    scope: 'space-delta',
    // The key rides with the flag: both say whether this client can be whispered, and are set by one effect.
    wire: (m) => ({ off: Boolean(m.off), key: sanitizeWhisperKey(m.key) }),
    patch: (p) => ({ whispersOff: p.off, whisperKey: p.key }),
    delta: 'space-peer-whispers',
    join: (p) => ({ whispersOff: p.off, whisperKey: p.key }),
  },
  'sink-state': {
    scope: 'room',
    // `subscriptions` is typed string[] but arrives off the wire, so the array
    // itself is re-checked, not just its entries.
    wire: (m) => ({
      wantsVideo: Boolean(m.wantsVideo),
      subscriptions: Array.isArray(m.subscriptions)
        ? m.subscriptions
            .filter((s): s is string => typeof s === 'string')
            .slice(0, MAX_SINK_SUBSCRIPTIONS)
            .map((s) => clampString(s, MAX_ID_LEN))
            .filter((s) => s.length > 0)
        : [],
    }),
    patch: (p) => ({ wantsVideo: p.wantsVideo, videoSubscriptions: p.subscriptions }),
  },
};

/** Narrows a message from either union: the two differ only by the `from` stamp. */
export function isPeerMirror<M extends { type: string }>(
  msg: M,
): msg is M & { type: PeerMirrorType } {
  // Never `in`: the type comes off the wire, and an inherited key such as `toString` passes `in`.
  return Object.hasOwn(PEER_MIRRORS, msg.type);
}

/** The mirror row each delta message type belongs to. */
export const DELTA_MIRROR = Object.fromEntries(
  (Object.keys(PEER_MIRRORS) as PeerMirrorType[]).flatMap((type) => {
    const { delta } = PEER_MIRRORS[type];
    return delta ? [[delta, type]] : [];
  }),
) as Record<SpaceDeltaType, PeerMirrorType>;

/** Narrows a server message to a Space delta, whose reducer arm applies its row's `patch`. */
export function isSpaceDelta<M extends { type: string }>(msg: M): msg is M & { type: SpaceDeltaType } {
  return Object.hasOwn(DELTA_MIRROR, msg.type);
}

/** The Space-wide message for a parsed mirror: its payload plus the sender's `userId`; null for a row that does not fan out as a delta. */
export function spaceDelta(msg: Extract<ClientMessage, { type: PeerMirrorType }>, userId: string): SpaceDeltaMessage | null {
  const type = PEER_MIRRORS[msg.type].delta;
  return type ? ({ ...msg, type, userId } as SpaceDeltaMessage) : null;
}
