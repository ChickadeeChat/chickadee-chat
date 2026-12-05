/** Space and room input bounds + sanitizers, run on both sides of the wire. All pure. */
import { clampRoomUserLimit } from './capacity';
// protocol.ts imports only TYPES from here, so this cycle has no runtime half.
import { ROOM_FEATURES, type Room, type RoomFeature } from './protocol';
import { MAX_ID_LEN, MAX_PERSON_LIST, SEALED_ROOM_MAX_LEN, SEALED_TEXT_MAX_LEN, clampString, clampUnits, sanitizeSealedBox, sanitizeSpaceOrRoomId, wireCap } from './sanitize';
import { MAX_SIGNALING_URL_LEN, normalizeEndpoint } from './signalingEndpoints';

/** Sessions one Space move wraps its key for: above the server's default 100-member Space cap. */
export const MAX_SPACE_MOVE_SESSIONS = 200;

/** The ban list's rule: like `sanitizePersonList`, but each entry carries the member's sealed name. */
export function sanitizeBanList(value: unknown): { userId: string; nameBox: string }[] {
  if (!Array.isArray(value)) return [];
  const out: { userId: string; nameBox: string }[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (out.length >= MAX_PERSON_LIST) break;
    if (!entry || typeof entry !== 'object') continue;
    const userId = clampString((entry as { userId?: unknown }).userId, MAX_ID_LEN);
    if (!userId || seen.has(userId)) continue;
    seen.add(userId);
    out.push({ userId, nameBox: sanitizeSealedBox((entry as { nameBox?: unknown }).nameBox, wireCap(SEALED_TEXT_MAX_LEN)) ?? '' });
  }
  return out;
}

/** Always in `ROOM_FEATURES` order, so two lists meaning the same thing compare equal. */
export function sanitizeRoomFeatures(value: unknown): RoomFeature[] {
  return Array.isArray(value) ? ROOM_FEATURES.filter((f) => value.includes(f)) : [];
}

/** A room's `featuresOff` after one switch: canonical order, and undefined once nothing is off, as a saved room holds it. */
export function withRoomFeature(off: readonly RoomFeature[] | undefined, feature: RoomFeature, enabled: boolean): RoomFeature[] | undefined {
  const next = ROOM_FEATURES.filter((f) => (f === feature ? !enabled : off?.includes(f)));
  return next.length ? next : undefined;
}

/** An anti-nonsense bound for an 8-person hangout app. */
export const MAX_ROOMS = 64;

/** `createdBy` is clamped but otherwise passed through: `evaluateRoomsUpdate` decides whether to trust it. */
export function sanitizeRoomList(value: unknown): Room[] {
  if (!Array.isArray(value)) return [];
  const out: Room[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (out.length >= MAX_ROOMS) break;
    if (!entry || typeof entry !== 'object') continue;
    const e = entry as Partial<Room>;
    const id = sanitizeSpaceOrRoomId(e.id);
    // A room says nothing without its box, so one without is no room at all.
    const box = sanitizeSealedBox(e.box, wireCap(SEALED_ROOM_MAX_LEN));
    if (!id || !box || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, box, ...sanitizeRoomPolicy(e) });
  }
  return out;
}

/** A room's governed fields, by one rule on the wire and in a backup alike. */
export function sanitizeRoomPolicy(e: Partial<Room>): Pick<Room, 'createdBy' | 'userLimit' | 'featuresOff'> {
  const createdBy = clampString(e.createdBy, MAX_ID_LEN);
  const userLimit = clampRoomUserLimit(e.userLimit);
  const featuresOff = sanitizeRoomFeatures(e.featuresOff);
  return { ...(createdBy ? { createdBy } : {}), ...(userLimit ? { userLimit } : {}), ...(featuresOff.length ? { featuresOff } : {}) };
}

/**
 * Four hosts of three addresses each (typed or public IPv4, IPv6, one LAN), frozen with v1.0 parsers. Not more, because
 * a v1.0 client walks the flat list and each dead entry can cost a 15 s connect deadline.
 */
export const MAX_SPACE_FALLBACKS = 12;

/**
 * Every entry is re-normalized through `normalizeEndpoint`, whose ws:/wss:
 * scheme allowlist is the load-bearing check: these URLs are broadcast to every
 * member and handed straight to a WebSocket constructor, so an unvalidated entry
 * would be an owner (or anyone spoofing one) choosing what every member's client
 * connects to.
 */
export function sanitizeSignalingEndpoints(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (out.length >= MAX_SPACE_FALLBACKS) break;
    if (typeof entry !== 'string' || entry.length > MAX_SIGNALING_URL_LEN) continue;
    const normalized = normalizeEndpoint(entry);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    out.push(normalized);
  }
  return out;
}

/** Code units of a Space's pinned note. */
export const MAX_SPACE_NOTE_LEN = 500;

/** Plain text that keeps its line breaks: other controls and bidi overrides go, blank runs shrink to one empty line. */
export function sanitizeSpaceNote(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value
    .slice(0, MAX_SPACE_NOTE_LEN * 4)
    .replace(/\r\n?/g, '\n')
    .replace(/[^\P{Cc}\n]/gu, ' ')
    .replace(/\p{Bidi_Control}/gu, '')
    .replace(/[^\S\n]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return clampUnits(text, MAX_SPACE_NOTE_LEN) || null;
}
