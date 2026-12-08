import {
  MAX_DISPLAY_NAME_LEN,
  MAX_ID_LEN,
  NOTE_BOX_BYTES,
  ROOM_BOX_BYTES,
  SETTING_OPTIONS,
  TEXT_BOX_BYTES,
  clampName,
  clampString,
  sanitizeAccentColor,
  sanitizeAvatarDataUrl,
  sanitizeBannerDataUrl,
  sanitizeSoundboardClips,
  sanitizeSpaceNote,
  sanitizeStatusBody,
  sanitizeUiAccentColor,
  type CustomStatus,
  type Playing,
  type Peer,
  type PeerMirrorType,
  type PresenceStatus,
  type SoundboardClipMeta,
  type SpaceOwnerField,
  type SpacePresence,
  type SpaceRoom,
  type StatusBody,
  type VoicePreference,
} from '@chickadee/shared';

/**
 * A member's and a Space's sealed fields: what each box holds, how it is encoded, and what it opens
 * to. Pure, so the presence reducer can carry a member's opened values across updates.
 */

/** The name of a member whose name box has not opened. */
export const SOMEONE = 'Someone';

/** What a member's boxes opened to, written onto their object in presence. */
export interface Opened {
  displayName: string;
  avatarDataUrl: string | null;
  accentColor: string;
  voicePreference: VoicePreference;
  status: PresenceStatus;
  customStatus: CustomStatus | null;
  playing: Playing | null;
  /** Their shared custom clips. */
  soundboardClips: SoundboardClipMeta[];
}

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

/** Zero-padded to one length, so a box says nothing of its text; null for '' (box ''). Callers keep it to 32 code units, at most 96 bytes. */
function padText(text: string, size = TEXT_BOX_BYTES): Uint8Array<ArrayBuffer> | null {
  const bytes = encoder.encode(text);
  if (bytes.length === 0) return null;
  const out = new Uint8Array(size);
  out.set(bytes.subarray(0, size));
  return out;
}

function unpadText(bytes: Uint8Array): string {
  let end = bytes.length;
  while (end > 0 && bytes[end - 1] === 0) end--;
  return decoder.decode(bytes.subarray(0, end));
}

/** Indexed by the image box's first byte. */
const IMAGE_MIMES = ['image/webp', 'image/png', 'image/jpeg', 'image/jpg'];
const BASE64_MARK = ';base64,';

/** A mime byte and the image's own bytes, so the box is no larger than the data URL. */
function imageBytes(dataUrl: string | null): Uint8Array<ArrayBuffer> | null {
  if (!dataUrl?.startsWith('data:')) return null;
  const mark = dataUrl.indexOf(BASE64_MARK);
  const mime = IMAGE_MIMES.indexOf(dataUrl.slice(5, mark));
  if (mark < 0 || mime < 0) return null;
  let raw: Uint8Array;
  try {
    raw = Uint8Array.fromBase64(dataUrl.slice(mark + BASE64_MARK.length));
  } catch {
    // Stricter than the data-URL check: a stored avatar with bad padding seals as none.
    return null;
  }
  const out = new Uint8Array(raw.length + 1);
  out[0] = mime;
  out.set(raw, 1);
  return out;
}

const imageDataUrl = (bytes: Uint8Array, sanitize = sanitizeAvatarDataUrl): string | null =>
  IMAGE_MIMES[bytes[0]!] ? sanitize(`data:${IMAGE_MIMES[bytes[0]!]}${BASE64_MARK}${bytes.subarray(1).toBase64()}`) : null;

export interface PeerBox<V> {
  /** The Peer field that carries the box. */
  field: 'nameBox' | 'avatarBox' | 'accentBox' | 'voiceBox' | 'statusBox' | 'soundboardBox';
  mirror: Extract<PeerMirrorType, 'name-state' | 'avatar-state' | 'accent-state' | 'voice-state' | 'status-state' | 'soundboard-manifest-state'>;
  /** What the box seals; null seals nothing (box ''). */
  encode: (value: V) => Uint8Array<ArrayBuffer> | null;
  /** Still peer input: null, or a throw, for a body that is not one. */
  decode: (bytes: Uint8Array) => Partial<Opened> | null;
  /** What shows while it has not opened, and when it does not. */
  unopened: Partial<Opened>;
}

const peerBox = <V>(box: PeerBox<V>): PeerBox<V> => box;

export const PEER_BOXES = {
  name: peerBox<string>({
    field: 'nameBox',
    mirror: 'name-state',
    encode: (name) => padText(clampName(name, MAX_DISPLAY_NAME_LEN)),
    decode: (bytes) => {
      const displayName = clampName(unpadText(bytes), MAX_DISPLAY_NAME_LEN);
      return displayName ? { displayName } : null;
    },
    unopened: { displayName: SOMEONE },
  }),
  avatar: peerBox<string | null>({
    field: 'avatarBox',
    mirror: 'avatar-state',
    encode: imageBytes,
    decode: (bytes) => {
      const avatarDataUrl = imageDataUrl(bytes);
      return avatarDataUrl ? { avatarDataUrl } : null;
    },
    unopened: { avatarDataUrl: null },
  }),
  accent: peerBox<string>({
    field: 'accentBox',
    mirror: 'accent-state',
    encode: (accent) => padText(sanitizeAccentColor(accent)),
    decode: (bytes) => {
      const accentColor = sanitizeAccentColor(unpadText(bytes));
      return accentColor ? { accentColor } : null;
    },
    unopened: { accentColor: '' },
  }),
  voice: peerBox<VoicePreference>({
    field: 'voiceBox',
    mirror: 'voice-state',
    encode: padText,
    decode: (bytes) => {
      const voicePreference = unpadText(bytes);
      // Only a voice group: a peer naming a voice pack voice would load our speech engine.
      return Object.hasOwn(SETTING_OPTIONS.voicePreference, voicePreference) ? { voicePreference: voicePreference as VoicePreference } : null;
    },
    unopened: { voicePreference: '' },
  }),
  status: peerBox<StatusBody>({
    field: 'statusBox',
    mirror: 'status-state',
    encode: (body) => encoder.encode(JSON.stringify(body)),
    decode: (bytes) => sanitizeStatusBody(JSON.parse(decoder.decode(bytes))),
    unopened: { status: 'online', customStatus: null, playing: null },
  }),
  soundboard: peerBox<SoundboardClipMeta[]>({
    field: 'soundboardBox',
    mirror: 'soundboard-manifest-state',
    encode: (clips) => (clips.length ? encoder.encode(JSON.stringify(clips)) : null),
    decode: (bytes) => ({ soundboardClips: sanitizeSoundboardClips(JSON.parse(decoder.decode(bytes))) }),
    unopened: { soundboardClips: [] },
  }),
};

export type PeerBoxKind = keyof typeof PEER_BOXES;
export type PeerBoxValue<K extends PeerBoxKind> = Parameters<(typeof PEER_BOXES)[K]['encode']>[0];
export const PEER_BOX_KINDS = Object.keys(PEER_BOXES) as PeerBoxKind[];

/** The mirrors whose patch replaces a box, so the reducer re-checks what has opened. */
export const BOX_MIRRORS: ReadonlySet<PeerMirrorType> = new Set(PEER_BOX_KINDS.map((kind) => PEER_BOXES[kind].mirror));

/** A member as presence holds them: the wire Peer, what its boxes opened to, and which of them did. */
export type SeenPeer = Peer & Opened & { readonly opened: Readonly<Partial<Record<PeerBoxKind, true>>> };
export type SeenSpacePresence = Omit<SpacePresence, 'peer'> & { peer: SeenPeer };

const UNOPENED: Opened = PEER_BOX_KINDS.reduce((all, kind) => ({ ...all, ...PEER_BOXES[kind].unopened }), {} as Opened);
const NONE_OPENED: SeenPeer['opened'] = {};

/**
 * `next` as presence holds it. Each value stays what `prev` showed until the new box opens, so a
 * rename or a status change never flashes the placeholder; a kind counts as opened only while its
 * box is the one that opened, and an emptied box shows the placeholder at once.
 */
export function see(next: Peer, prev?: SeenPeer): SeenPeer {
  if (!prev) return { ...UNOPENED, ...next, opened: NONE_OPENED };
  const seen: SeenPeer = { ...prev, ...next, opened: NONE_OPENED };
  const opened: Partial<Record<PeerBoxKind, true>> = {};
  for (const kind of PEER_BOX_KINDS) {
    const { field, unopened } = PEER_BOXES[kind];
    if (!next[field]) Object.assign(seen, unopened);
    else if (prev.opened[kind] && prev[field] === next[field]) opened[kind] = true;
  }
  return { ...seen, opened };
}

/** The members presence already holds, by userId, so a fresh copy from the server keeps what has opened. */
export function knownPeers(peers: readonly SeenPeer[], spacePresence: readonly SeenSpacePresence[]): Map<string, SeenPeer> {
  const known = new Map<string, SeenPeer>();
  for (const p of spacePresence) known.set(p.peer.userId, p.peer);
  for (const p of peers) known.set(p.userId, p);
  return known;
}

export type SpaceBoxKind = 'space-name' | 'space-banner' | 'space-accent' | 'space-note';

/** What each owner field of a Space seals, under `spaceAad(kind)`. */
export const SPACE_BOXES: Record<
  SpaceOwnerField,
  { kind: SpaceBoxKind; encode: (value: string | null) => Uint8Array<ArrayBuffer> | null; decode: (bytes: Uint8Array) => string | null }
> = {
  name: {
    kind: 'space-name',
    encode: (name) => padText(clampName(name, MAX_DISPLAY_NAME_LEN)),
    decode: (bytes) => clampName(unpadText(bytes), MAX_DISPLAY_NAME_LEN) || null,
  },
  bannerDataUrl: { kind: 'space-banner', encode: imageBytes, decode: (bytes) => imageDataUrl(bytes, sanitizeBannerDataUrl) },
  uiAccentColor: { kind: 'space-accent', encode: (accent) => padText(sanitizeAccentColor(accent)), decode: (bytes) => sanitizeUiAccentColor(unpadText(bytes)) },
  note: { kind: 'space-note', encode: (note) => padText(sanitizeSpaceNote(note) ?? '', NOTE_BOX_BYTES), decode: (bytes) => sanitizeSpaceNote(unpadText(bytes)) },
};

/** What an owner field shows while its box has not opened. */
export const SPACE_UNOPENED: Record<SpaceOwnerField, string | null> = { name: 'Space', bannerDataUrl: null, uiAccentColor: null, note: null };

/** A room's label and icon, zero-padded to one length so a box says nothing of either. */
export function roomBytes(room: Pick<SpaceRoom, 'label' | 'icon'>): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(ROOM_BOX_BYTES);
  const json = JSON.stringify({ label: clampName(room.label, MAX_DISPLAY_NAME_LEN), icon: clampString(room.icon, MAX_ID_LEN) });
  out.set(encoder.encode(json).subarray(0, ROOM_BOX_BYTES));
  return out;
}

/** Still peer input: null, or a throw, for a body that is not a room's. */
export function openedRoom(bytes: Uint8Array): Pick<SpaceRoom, 'label' | 'icon'> | null {
  const room = JSON.parse(unpadText(bytes)) as { label?: unknown; icon?: unknown };
  const label = clampName(room.label, MAX_DISPLAY_NAME_LEN);
  return label ? { label, icon: clampString(room.icon, MAX_ID_LEN) } : null;
}
