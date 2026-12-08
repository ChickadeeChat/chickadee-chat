import type { MovedMark, OwnerLink } from './identity';
import type { SpaceLedger } from './ledger';
import type { SoundboardIconName } from './soundboardIcons';
import type { ChatImageMeta } from './chatSanitize';
import type { CustomStatus, Playing, PresenceStatus } from './statusSanitize';
import type { SpaceSwitch, SpaceSwitches } from './spaceSwitches';

export type RoomId = string;
export type PeerId = string;

/** A build that keeps a live link across a signaling host change. */
export const REHOME_CAP = 'rehome';
/** A build that carries a dropped member's live link while its socket reconnects, and keeps its own links on coming back. */
export const CARRY_CAP = 'carry';

export interface Peer {
  id: PeerId;
  /** Stable across reconnects, unlike `id`: client-minted and persisted. */
  userId: string;
  /** The display name sealed under the Space key (`peerAad('name')`), as are the other `*Box` fields; '' = none. The server never reads one. */
  nameBox: string;
  muted: boolean;
  speaking: boolean;
  cameraOn: boolean;
  /** null = not sharing. Receivers match incoming stream ids against this to tell screen from camera. */
  screenStreamId: string | null;
  deafened: boolean;
  /** The StatusBody. */
  statusBox: string;
  /** The avatar image's bytes (128×128 WebP/JPEG). */
  avatarBox: string;
  /** The read-aloud voice id (e.g. 'female'). */
  voiceBox: string;
  /** The '#rrggbb' accent. */
  accentBox: string;
  /** false = docked/compact: senders pause this peer's subscribed VIDEO but keep its audio flowing. */
  wantsVideo: boolean;
  /** Stable userIds this peer has opted into watching; empty = nobody (the opt-in default). */
  videoSubscriptions: string[];
  /** The custom-clip manifest (presets are bundled identically in every build and need no sync). */
  soundboardBox: string;
  /** Shares a folder with everyone in this Space. A share for Trusted Folder Viewers never shows here (see shared-folder-notice). */
  sharedFolder: boolean;
  /** Chat is off on that client, so nobody can whisper them. */
  whispersOff: boolean;
  /** The X25519 key whispers to them are wrapped to, MAC'd under the Space key (`publishedWhisperKey`); '' = none, so they cannot be whispered. */
  whisperKey: string;
  /** What this peer's build supports that others may depend on (`sanitizeCaps`). Fixed per build, so it rides the join and is no mirror. */
  caps: string[];
  /** The certificate fingerprint of this member's in-app server while they offer to back up the Space; '' = no offer. */
  hostFp: string;
}

/** A room as the wire carries it: its label and icon only sealed in `box` (`spaceAad('room')`), which the server never reads. */
export interface Room {
  id: string;
  box: string;
  /**
   * Stable userId of the creator; drives the one-room-per-member quota. Stamped
   * server-side on create. undefined = an unstamped room (DEFAULT_ROOMS, or one
   * seeded before the quota existed): owner-managed, counting against nobody.
   */
  createdBy?: string;
  /**
   * Fewer people than the mesh cap, 2..7 (`roomCapacity` reads it). Room policy,
   * so it is governed like the label and icon (the box), and binds the owner too.
   */
  userLimit?: number;
  /**
   * Switched off for everyone inside, the room's managers included. Saved and
   * governed like the user limit, so it holds for an empty room too.
   */
  featuresOff?: RoomFeature[];
}

export type RoomFeature = 'soundboard' | 'chat' | 'reactions';
export const ROOM_FEATURES: readonly RoomFeature[] = ['soundboard', 'chat', 'reactions'];

export interface SpacePresence {
  peer: Peer;
  roomId: RoomId | null;
  leftAt?: number;
}

/**
 * Keyed on the client-asserted userId: an honor-system deterrent, not a
 * security boundary. The banned member's sealed `nameBox` is captured at ban
 * time so the unban UI stays readable after their presence record is gone.
 */
export interface BannedUser {
  userId: string;
  nameBox: string;
}

export interface ScreenSource {
  id: string;
  name: string;
  thumbnail: string;
  /** Windows only; null for screens. */
  appIcon: string | null;
}

/**
 * Organization and ORDER only: sharing is per-clip. Group position decides
 * which block of trigger positions its clips occupy (see `activeClips`), and the
 * sounds manager's group switch is a bulk write over those clips, not
 * a gate above them. UNGROUPED_GROUP_ID is reserved as the landing spot
 * for a clip with no group of its own, but it is deletable like any other
 * row: `deleteGroup` cascades a deleted group's clips onto the first
 * survivor (or drops them when asked to), and deleting the last one drops the clips with it. Zero groups
 * is a legal state, which the user leaves by adding one.
 */
export interface SoundboardGroup {
  id: string;
  name: string;
}

export interface SoundboardTrimRange {
  /** Integer ms into the untrimmed clip. */
  startMs: number;
  endMs: number;
}

/**
 * Never advertised: peers only ever see the cut. Every trim is cut from
 * `original`, which stays in the cache, so repeated edits cost one MP3 re-encode
 * rather than one per edit, and a trim can be undone.
 */
export interface SoundboardClipTrim extends SoundboardTrimRange {
  original: Pick<SoundboardLibraryClip, 'hash' | 'durationMs' | 'sizeBytes'>;
}

/**
 * Deliberately separate from the wire-shaped `SoundboardClipMeta`: an
 * owned-library entry the user manages vs. what is advertised to peers.
 */
export interface SoundboardLibraryClip {
  /** SHA-256 hex of the transcoded clip, also its cache filename. */
  hash: string;
  name: string;
  durationMs: number;
  sizeBytes: number;
  /** Always a real group id (Ungrouped by default), never null. */
  groupId: string;
  /**
   * The SOLE authority on whether this clip is advertised, synced and playable.
   * A group contributes order, not permission, so moving a clip can never
   * change the active total, which is what leaves exactly one cap gate.
   */
  shared: boolean;
  /** Local only, never advertised: the group whose switch-off parked this clip and will restore it. Set only while inactive. */
  parkedIn?: string;
  /** A bad icon must be STRIPPED, never a reason to reject the entry: that would delete the clip. */
  icon?: SoundboardIconName;
  /** #rrggbb. Advertised to peers like `icon`, so a clip looks the same on every screen. */
  color?: string;
  trim?: SoundboardClipTrim;
}

/**
 * The wire shape. `group` is always non-empty, but is no longer RENDERED:
 * the panel groups a peer's clips by owner, and the label only survives as a
 * search term (SoundboardTile.group).
 */
export interface SoundboardClipMeta {
  hash: string;
  name: string;
  durationMs: number;
  sizeBytes: number;
  group: string;
  /** Absent when the clip has none; an unrecognized name is STRIPPED, never a reason to drop the clip. */
  icon?: SoundboardIconName;
  /** #rrggbb, absent when the clip has none; a malformed value is STRIPPED, never a reason to drop the clip. */
  color?: string;
}

/**
 * What this build speaks, sent in every `join`. Raised only when servers must
 * refuse older builds (a wire break, or retiring a build that harms other peers);
 * an additive server feature is a welcome flag like `sealedRolls` instead.
 */
export const PROTOCOL_VERSION = 4;
/** The lowest `protocol` a server admits; a join without one reads as 0. */
export const MIN_PROTOCOL_VERSION = 4;

export type ClientMessage =
  // `userId` is an identity public key and `proof` its signature over `joinProofMessage` for this socket's
  // `challenge`, so a join cannot be replayed to another socket or host. Parse fills every Peer field by its rule.
  | { type: 'join'; spaceId: string; room: RoomId | null; nameBox: string; userId: string; rooms: Room[]; statusBox: string; avatarBox: string; voiceBox: string; accentBox: string; secret?: string; proof: string; ownerId?: string | null; ownerChain?: OwnerLink[]; bannerBox?: string | null; uiAccentBox?: string | null; soundboardBox: string; sharedFolder: boolean; whispersOff: boolean; whisperKey: string; protocol: number; movedFrom?: MovedMark[]; caps?: string[]; hostFp?: string }
  | { type: 'join-room'; room: RoomId | null }
  | { type: 'offer'; to: PeerId; box: string }
  | { type: 'answer'; to: PeerId; box: string }
  | { type: 'ice-candidate'; to: PeerId; box: string }
  // "Drop your media-mesh link to me; the pair is rebuilt." A recreated
  // RTCPeerConnection mints a new DTLS certificate that the remote's OLD pc can
  // never accept, so both sides drop it, and the pair's impolite end builds the new one.
  | { type: 'relink'; to: PeerId }
  // Relayed SPACE-wide, unlike the room-scoped offer/answer above, so a push can
  // cross rooms. The offer is a `box` sealing its FileOffer, so the server sees no file name or size.
  // Either end cancels an offer nobody has pulled yet: the sender taking it back, or the receiver declining.
  | { type: 'file-offer'; to: PeerId; transferId: string; box: string }
  | { type: 'file-cancel'; to: PeerId; transferId: string; reason?: string }
  // A push's pull: the receiver accepts an offer by requesting the transferId it
  // names, and the sender serves it from the files it holds. Like the pulls
  // below, there is no answer, and `requestId` names the request itself.
  | { type: 'file-fetch-request'; to: PeerId; requestId: string; transferId: string }
  | { type: 'file-fetch-signal'; to: PeerId; requestId: string; box: string }
  | { type: 'file-fetch-cancel'; to: PeerId; requestId: string; reason?: string }
  // Broadcast to the whole room (no `to`); server relays with `from` stamped.
  | { type: 'mic-state'; muted: boolean }
  | { type: 'speaking-state'; speaking: boolean }
  | { type: 'cam-state'; on: boolean }
  | { type: 'screen-state'; streamId: string | null }
  | { type: 'deafen-state'; deafened: boolean }
  // Both halves ride one message and are set from one editor, so they can never
  // arrive out of order. The client's Local Peer holds them as one entry for that reason.
  | { type: 'status-state'; box: string }
  | { type: 'avatar-state'; box: string }
  | { type: 'voice-state'; box: string }
  | { type: 'accent-state'; box: string }
  | { type: 'name-state'; box: string }
  // Space-wide (like avatar/accent): a library is identity-level, not room-level.
  | { type: 'soundboard-manifest-state'; box: string }
  // ROOM-only, unlike the manifest: playback should only reach the current room.
  | { type: 'soundboard-trigger'; source: 'preset' | 'custom'; clipId: string }
  // Room-only: silences every clip playing in the room, whoever fired it.
  | { type: 'soundboard-stop' }
  // Deliberately NOT the file-* types: useFileTransfers pattern-matches on those
  // and must never mistake this silent background pull for a user-facing
  // transfer. A whole request is ONE connection carrying its clips in the order
  // the hashes were sent, so `requestId` always names the request itself. There
  // is no "answer": the possessor opens one send link for what it has, or -cancels.
  | { type: 'soundboard-fetch-request'; to: PeerId; requestId: string; hashes: string[] }
  | { type: 'soundboard-fetch-signal'; to: PeerId; requestId: string; box: string }
  | { type: 'soundboard-fetch-cancel'; to: PeerId; requestId: string; reason?: string }
  // The same silent content-addressed pull as soundboard-fetch-*, over its own
  // family for the same reason that one isn't file-*: a chat image is neither a
  // user-facing transfer nor part of a soundboard manifest, and each consumer
  // pattern-matches on exact type strings. Same shape throughout: one
  // connection per request, and no "answer".
  | { type: 'chat-image-fetch-request'; to: PeerId; requestId: string; hashes: string[] }
  | { type: 'chat-image-fetch-signal'; to: PeerId; requestId: string; box: string }
  | { type: 'chat-image-fetch-cancel'; to: PeerId; requestId: string; reason?: string }
  // The shared folder's pull, host = sender = offerer, on its own family for the
  // reason the two above have theirs. The request is a `box` sealing its
  // SharedFolderRequest under the pair's handshake key. No "answer" here either.
  | { type: 'shared-folder-fetch-request'; to: PeerId; requestId: string; box: string }
  | { type: 'shared-folder-fetch-signal'; to: PeerId; requestId: string; box: string }
  | { type: 'shared-folder-fetch-cancel'; to: PeerId; requestId: string; reason?: string }
  // A Trusted Folder Viewer's private "you may browse" and its withdrawal: directed, so the
  // rest of the Space never learns the folder exists.
  | { type: 'shared-folder-notice'; to: PeerId; shared: boolean }
  // Everyone mode, space-wide like the manifest.
  | { type: 'shared-folder-state'; shared: boolean }
  | { type: 'whisper-state'; off: boolean; key: string }
  | { type: 'host-state'; fp: string }
  | { type: 'sink-state'; subscriptions: string[]; wantsVideo: boolean }
  // `force` takes the stage over from the current holder (after a confirm).
  | { type: 'claim-spotlight'; kind: 'screen' | 'camera'; force?: boolean }
  | { type: 'release-spotlight' }
  // `rev` is the list revision this list was built on (the last `rooms-updated` or welcome); a stale one is refused.
  | { type: 'update-rooms'; spaceId: string; rooms: Room[]; rev: number }
  // A rename keeps the Space id (invite code); the name is sticky server-side so
  // members offline at the rename still get it from their next `welcome`.
  | { type: 'rename-space'; spaceId: string; box: string }
  // First-claim-wins; no force/take-over.
  | { type: 'claim-ownership' }
  | { type: 'set-banner'; box: string | null }
  | { type: 'set-space-ui-accent'; box: string | null }
  | { type: 'set-space-note'; box: string | null }
  // Moderation commands are server-authorized: a denied one is a silent no-op.
  // Room kick = owner, or the room's own moderator; space kick = owner only.
  | { type: 'kick-user'; userId: string; scope: 'room' | 'space' }
  // Owner any room; moderator their own. `room` is the bare id (the server
  // composes the spaceId itself).
  | { type: 'set-room-lock'; room: RoomId; locked: boolean }
  // Room-scoped and ephemeral, like set-room-lock: it dies with the room session.
  // Unlike every other moderation command it is NOT silent on the target: see
  // soundboard-mute-state.
  | { type: 'set-soundboard-mute'; userId: string; muted: boolean }
  // `sig` is the owner's over `ownerStatement` for the next generation, which every member checks before following it.
  | { type: 'transfer-ownership'; toUserId: string; sig: string }
  // Space-scoped rather than a per-user preference: failover only works if EVERY
  // member walks the same list in the same order.
  | { type: 'set-space-fallbacks'; urls: string[] }
  // Owner only, once per Space. `box` seals the new Space's id, key and name and `keys` wraps its key per
  // session, as on a whisper; `keys` may be empty. `sig` is the owner's over `moveStatement`. The server relays,
  // then refuses every later join here that names this owner.
  | { type: 'move-space'; mid: string; box: string; keys: Record<string, string>; sig: string }
  // Post-restart restore from the owner's persisted copy. The server adopts each
  // part only if it has no record, so duplicate/late seeds are no-ops. `spaceName`
  // is absent when the seeder has no local record to restore from.
  | { type: 'seed-moderation'; fallbackUrls: string[]; spaceNameBox?: string; noteBox?: string }
  // The owner's own ledger write, and any member carrying the owner's ledger to a server that holds an older one (or none).
  | { type: 'set-ledger'; ledger: SpaceLedger }
  // Before moving the room's call back to a higher-ranked host, so the room keeps this member's link and follows (relayed as `rehome`).
  | { type: 'rehome' }
  | { type: 'seed-ledger'; ledger: SpaceLedger }
  // A Space "exists" only while >=1 member is connected (the server is in-memory).
  | { type: 'check-space'; spaceId: string; secret?: string }
  // A granted host's own addresses, signed by it and sent before any join: it is rarely live in a Space it backs up.
  | { type: 'host-addresses'; spaceId: string; userId: string; fp: string; seq: number; urls: string[]; sig: string }
  // A line is sealed on the sender's client: `box` is the opaque ciphertext of
  // its ChatBody, which the server relays and buffers without reading (see
  // ChatReplay), and each client persists its own log. `mid` is chosen by the
  // sender because it is inside the box's AAD. A reaction is a floating particle
  // rather than a log entry, sealed the same way under its own AAD (the server
  // reads only `reaction`, for the room switch) and always room-scoped. `scope`
  // absent is room chat. `edit` re-sends an earlier line's `mid` with a newer
  // revision (ChatBody.rev).
  | { type: 'chat'; reaction: true; mid: string; box: string }
  | { type: 'chat'; mid: string; box: string; scope?: 'space'; edit?: true }
  // `to` names userIds anywhere in the Space; the server delivers to those members alone and buffers nothing.
  // `box` is the body sealed under a one-off key, and `keys` wraps that key for each recipient SESSION (session id -> wrapped key).
  | { type: 'whisper'; to: string[]; mid: string; box: string; keys: Record<string, string>; edit?: true }
  // The client seals the seed and dice (a RollBody) in `box` under a `mid` it chose, since the mid is inside the AAD, and the
  // server adds a nonce, so neither the roller nor the server chooses the result and the server never reads it. `to` makes it a
  // whisper roll, delivered like a whisper (`keys` present iff `to`); without it, `scope` picks Space or room chat as on a line.
  | { type: 'roll'; mid: string; box: string; scope?: 'space'; to?: string[]; keys?: Record<string, string> }
  | { type: 'ping' };

// Delta-only counterparts to space-peer-update, which carries the whole Peer:
// their trigger is frequent and touches one field, so the full presence would
// re-fan every member's avatar across the Space for it (status flips on an idle
// timer, a manifest is re-broadcast on every library edit). Each is its
// mirror's payload plus `userId`, built by `spaceDelta` and named by its row's `delta`.
export type SpaceDeltaMessage =
  | { type: 'space-peer-status'; userId: string; box: string }
  | { type: 'space-peer-soundboard'; userId: string; box: string }
  | { type: 'space-peer-shared-folder'; userId: string; shared: boolean }
  | { type: 'space-peer-whispers'; userId: string; off: boolean; key: string }
  | { type: 'space-peer-host'; userId: string; fp: string };

export type SpaceDeltaType = SpaceDeltaMessage['type'];

export type ServerMessage =
  // The first message on every socket: the nonce a join's `proof` signs.
  | { type: 'challenge'; nonce: string }
  | { type: 'space-presence'; presence: SpacePresence[] }
  | { type: 'space-peer-update'; presence: SpacePresence }
  | { type: 'space-peer-remove'; userId: string }
  // A room hop or a leave, without the Peer and its avatar that space-peer-update would re-fan Space-wide.
  | ({ type: 'space-peer-room'; userId: string } & Omit<SpacePresence, 'peer'>)
  | SpaceDeltaMessage
  // The Space-scoped fields (ownerId/bannerDataUrl/lockedRooms/bannedUsers/
  // fallbackSignalingUrls/spaceName/spaceSwitches/recentSpaceChat/sealedRolls/spaceMove/rehome/carry/sourceUrl) are populated only on a fresh Space join:
  // absence on a same-space room switch means "no update", not "cleared".
  // `moderatorId`, `mutedSoundboards` and `recentRoomChat` are room-scoped, like the spotlight fields.
  // `ownerChain` (absent when empty) is the hand-overs that lead to `ownerId`, as everywhere an owner is named.
  | { type: 'welcome'; selfId: PeerId; peers: Peer[]; rooms: Room[]; roomsRev?: number; spotlightHolderId?: PeerId | null; spotlightKind?: 'screen' | 'camera' | null; ownerId?: string | null; ownerChain?: OwnerLink[]; bannerBox?: string | null; uiAccentBox?: string | null; noteBox?: string | null; moderatorId?: PeerId | null; mutedSoundboards?: string[]; lockedRooms?: string[]; bannedUsers?: BannedUser[]; fallbackSignalingUrls?: string[]; spaceNameBox?: string; spaceSwitches?: SpaceSwitches; ledger?: SpaceLedger | null; recentSpaceChat?: ChatReplay[]; recentRoomChat?: ChatReplay[]; sealedRolls?: true; spaceMove?: true; rehome?: true; carry?: true; sourceUrl?: string }
  | { type: 'peer-joined'; peer: Peer }
  // `dropped`: the socket died unclosed or a reconnect replaced it, so the member may be back; never set for a kick or ban.
  | { type: 'peer-left'; peerId: PeerId; dropped?: true }
  // `exists`: the server remembers the Space (saved state, not only a member online). `reason` comes with a false one; older servers send none.
  | { type: 'space-status'; spaceId: string; exists: boolean; reason?: 'not-found' | 'wrong-secret' }
  // Whether this server kept a host's published addresses; a host tries the next one when not.
  | { type: 'host-addresses-ack'; spaceId: string; accepted: boolean }
  // Relayed WebRTC signaling, with `from` stamped by the server.
  | { type: 'offer'; from: PeerId; box: string }
  | { type: 'answer'; from: PeerId; box: string }
  | { type: 'ice-candidate'; from: PeerId; box: string }
  | { type: 'relink'; from: PeerId }
  // Relayed file-transfer handshake (space-wide, directed), `from` stamped.
  | { type: 'file-offer'; from: PeerId; transferId: string; box: string }
  | { type: 'file-cancel'; from: PeerId; transferId: string; reason?: string }
  | { type: 'file-fetch-request'; from: PeerId; requestId: string; transferId: string }
  | { type: 'file-fetch-signal'; from: PeerId; requestId: string; box: string }
  | { type: 'file-fetch-cancel'; from: PeerId; requestId: string; reason?: string }
  | { type: 'mic-state'; from: PeerId; muted: boolean }
  | { type: 'speaking-state'; from: PeerId; speaking: boolean }
  | { type: 'cam-state'; from: PeerId; on: boolean }
  // streamId null = stopped sharing.
  | { type: 'screen-state'; from: PeerId; streamId: string | null }
  | { type: 'deafen-state'; from: PeerId; deafened: boolean }
  | { type: 'status-state'; from: PeerId; box: string }
  // Space-wide.
  | { type: 'avatar-state'; from: PeerId; box: string }
  | { type: 'voice-state'; from: PeerId; box: string }
  // Space-wide.
  | { type: 'accent-state'; from: PeerId; box: string }
  | { type: 'name-state'; from: PeerId; box: string }
  // Space-wide.
  | { type: 'soundboard-manifest-state'; from: PeerId; box: string }
  // Room-only.
  | { type: 'soundboard-trigger'; from: PeerId; source: 'preset' | 'custom'; clipId: string }
  | { type: 'soundboard-stop'; from: PeerId }
  | { type: 'soundboard-fetch-request'; from: PeerId; requestId: string; hashes: string[] }
  | { type: 'soundboard-fetch-signal'; from: PeerId; requestId: string; box: string }
  | { type: 'soundboard-fetch-cancel'; from: PeerId; requestId: string; reason?: string }
  | { type: 'chat-image-fetch-request'; from: PeerId; requestId: string; hashes: string[] }
  | { type: 'chat-image-fetch-signal'; from: PeerId; requestId: string; box: string }
  | { type: 'chat-image-fetch-cancel'; from: PeerId; requestId: string; reason?: string }
  | { type: 'shared-folder-fetch-request'; from: PeerId; requestId: string; box: string }
  | { type: 'shared-folder-fetch-signal'; from: PeerId; requestId: string; box: string }
  | { type: 'shared-folder-fetch-cancel'; from: PeerId; requestId: string; reason?: string }
  | { type: 'shared-folder-notice'; from: PeerId; shared: boolean }
  // Space-wide.
  | { type: 'shared-folder-state'; from: PeerId; shared: boolean }
  | { type: 'whisper-state'; from: PeerId; off: boolean; key: string }
  | { type: 'host-state'; from: PeerId; fp: string }
  // Room-scoped, like the mesh it drives.
  | { type: 'sink-state'; from: PeerId; subscriptions: string[]; wantsVideo: boolean }
  // holderId null = stage free.
  | { type: 'spotlight-state'; holderId: PeerId | null; kind: 'screen' | 'camera' | null }
  // Lost to the current holder (no `force`): drives the take-over prompt.
  | { type: 'spotlight-busy'; holderId: PeerId }
  | { type: 'rooms-updated'; spaceId: string; rooms: Room[]; rev: number }
  | { type: 'space-renamed'; spaceId: string; box: string }
  | { type: 'owner-state'; spaceId: string; ownerId: string | null; ownerChain?: OwnerLink[] }
  | { type: 'banner-state'; spaceId: string; box: string | null; updatedBy: string }
  | { type: 'space-ui-accent-state'; spaceId: string; box: string | null; updatedBy: string }
  | { type: 'space-note-state'; spaceId: string; box: string | null; updatedBy: string }
  // null only transiently: a room that empties is deleted.
  | { type: 'moderator-state'; holderId: PeerId | null }
  // Space-wide: sidebar lock icons must reach members outside the room.
  | { type: 'room-lock-state'; spaceId: string; room: RoomId; locked: boolean }
  | { type: 'space-switch-state'; spaceId: string; name: SpaceSwitch; on: boolean }
  // Room-scoped, unlike room-lock-state: nothing outside the room renders it,
  // and a soundboard only ever reaches the room. Broadcast rather than enforced
  // silently because the target plays its own clips optimistically: dropped at
  // the relay alone, they would hear themselves and reach nobody, indistinguishable
  // from a network fault.
  | { type: 'soundboard-mute-state'; room: RoomId; userId: string; muted: boolean }
  // Full list, space-wide: every member persists it so a future owner can
  // re-seed after a server restart.
  | { type: 'ban-state'; spaceId: string; bannedUsers: BannedUser[] }
  // Space-wide on every ledger the server adopts, so every member can carry the newest to the next server.
  | { type: 'ledger-state'; spaceId: string; ledger: SpaceLedger }
  // Room-wide: `from` is moving the call to a higher-ranked host.
  | { type: 'rehome'; from: PeerId }
  // Persisted by EVERY member for the same reason as ban-state, plus one of its
  // own: this list cannot be delivered through the server it exists to replace.
  | { type: 'space-fallbacks-state'; spaceId: string; urls: string[] }
  // scope 'room' = returned to the lobby, connection survives: a kick, the room
  // being deleted, or a refused entry, which is why a full or locked room never
  // ends the Space session. scope 'space' = the socket closes right after
  // (terminal client-side, no auto-reconnect), and the client removes the Space
  // it names from its list.
  | { type: 'kicked'; scope: 'room'; room?: RoomId; reason: 'kicked' | 'room-deleted' | 'room-full' | 'room-locked' }
  | { type: 'kicked'; scope: 'space'; spaceId: string; reason: 'kicked' | 'banned' }
  // Every reason here refuses the Space itself. A ban names the owner the server records, and a move the owner whose
  // mark refused it with their `sig` over `moveStatement`, so a client can tell its owner's word from any server's.
  | { type: 'join-denied'; spaceId: string; reason: 'banned' | 'space-locked' | 'identity-conflict' | 'space-full' | 'space-moved'; ownerId?: string; ownerChain?: OwnerLink[]; sig?: string }
  // `userId` is SERVER-stamped from the identity-bound connection, never taken
  // from the client. It is what makes a message attributable at all: `from` is a
  // session id reminted on every reconnect, so resolving the sender through the
  // peer list yields "Someone" for anyone who blipped or has left.
  //
  // A line's or reaction's `mid` is the sender's, since it is inside the box's AAD. A room line names its room (the slug), so a
  // receiver that has moved on drops it instead of opening it under the room it is in now.
  | { type: 'chat'; from: PeerId; userId: string; reaction: true; mid: string; box: string }
  | { type: 'chat'; from: PeerId; userId: string; mid: string; box: string; scope?: 'space'; room?: string; edit?: true }
  // `userId` and `mid` as on chat. `to` is every named recipient, so a receiver's thread is the sender plus `to`.
  | { type: 'whisper'; from: PeerId; userId: string; to: string[]; mid: string; box: string; keys: Record<string, string>; edit?: true }
  // Stamped like chat; `keys` holds the receiver's own session alone, as on a whisper.
  | { type: 'space-moved'; from: PeerId; userId: string; mid: string; box: string; keys: Record<string, string>; sig: string }
  // The sealed roll plus the server's `nonce`, which every receiver rolls the dice from; it reaches its sender too, since
  // nothing echoes it locally. Stamped like chat; `keys` as on a whisper (the sender's own copy holds none).
  | { type: 'roll'; from: PeerId; userId: string; mid: string; box: string; nonce: string; scope?: 'space'; room?: string; to?: string[]; keys?: Record<string, string> }
  | { type: 'pong' };

/**
 * A server close in 4000-4999 is final: the client stops reconnecting and shows
 * why, the server's own reason for a code it does not know, so a new refusal
 * needs no client update.
 */
export const SERVER_CLOSE_CODES = { moderated: 4000, outdated: 4001, joinSecret: 4002, replaced: 4003 } as const;

export function isFinalClose(code: number): boolean {
  return code >= 4000 && code <= 4999;
}

/** Only a fresh Space join's welcome carries the Space-scoped fields, and it always holds `ownerId` (null when none is recorded). */
export function isFreshJoinWelcome(msg: Extract<ServerMessage, { type: 'welcome' }>): boolean {
  return msg.ownerId !== undefined;
}

/**
 * One buffered chat line, replayed in `welcome` to whoever arrives after it.
 * `nameBox` is the sender's sealed name when the server relayed it, since the
 * replay lands before the joiner's presence does. `ago` is ms since the server relayed it
 * rather than a timestamp, so a receiver's log stays on its own clock.
 */
interface ReplayHead {
  userId: string;
  mid: string;
  /** On a room line, as on its live relay. */
  room?: string;
  nameBox: string;
  ago: number;
}

export interface LineReplay extends ReplayHead {
  box: string;
}

/** A sealed roll: told from a line by its `nonce`. */
export type RollReplay = ReplayHead & { box: string; nonce: string };

export type ChatReplay = LineReplay | RollReplay;

/** What a push offers: `files` present = a batch (2..MAX_BATCH_FILES), pulled over ONE link in that order, so the batch goes by one id. */
export type FileOffer = {
  name: string;
  size: number;
  files?: { name: string; size: number }[];
};

/** What a chat line's box seals: everything a reader sees of it. */
export interface ChatBody {
  text: string;
  replyTo?: string;
  image?: ChatImageMeta;
  /** The sender's edit count; a receiver applies only a higher one than it holds. */
  rev?: number;
  /** Deleted by its sender: text empty, no reply or image, and no revision follows. */
  deleted?: true;
  /** Spoken into the call in its sender's own voice ("speak for me"), so a listener's read-aloud skips it. */
  voiced?: true;
  /** The sender's clock when it sent the line (ms), sealed so a server cannot pass an old box off as new. */
  at?: number;
}

/**
 * What a status box seals: the presence dot and the line under the name, one
 * entry so the two are never applied apart. Expiry is deliberately NOT in it:
 * a local timestamp only the setting client can act on.
 */
export interface StatusBody {
  status: PresenceStatus;
  customStatus: CustomStatus | null;
  /** Absent from a body sealed before Playing status, which opens to null. */
  playing: Playing | null;
}

export type SignalMessage = ClientMessage | ServerMessage;
