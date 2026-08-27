import { randomUUID } from 'node:crypto';
import {
  CHAT_MAX_LEN,
  MAX_ID_LEN,
  MAX_SINK_SUBSCRIPTIONS,
  MAX_VOICE_PREF_LEN,
  clampString,
  sanitizeAccentColor,
  sanitizeAvatarDataUrl,
  sanitizeChatId,
  sanitizeCustomStatus,
  sanitizeStatus,
  sanitizeTilePattern,
} from '@chickadee/shared';
import { broadcast, broadcastSpace, spacePresence, type Connection } from '../state';

// The per-peer "mirror pattern" broadcasts: record the new state on conn.peer
// and tell everyone else in the room. Avatar/accent/status additionally fan out
// space-wide.

export function handleMicState(conn: Connection, muted: boolean): void {
  conn.peer.muted = muted;
  broadcast(conn.room, { type: 'mic-state', from: conn.peer.id, muted }, conn.peer.id);
}

export function handleSpeakingState(conn: Connection, speaking: boolean): void {
  conn.peer.speaking = speaking;
  broadcast(conn.room, { type: 'speaking-state', from: conn.peer.id, speaking }, conn.peer.id);
}

export function handleCamState(conn: Connection, on: boolean): void {
  conn.peer.cameraOn = on;
  broadcast(conn.room, { type: 'cam-state', from: conn.peer.id, on }, conn.peer.id);
}

export function handleScreenState(conn: Connection, streamId: string | null): void {
  conn.peer.screenStreamId = streamId;
  broadcast(conn.room, { type: 'screen-state', from: conn.peer.id, streamId }, conn.peer.id);
}

export function handleDeafenState(conn: Connection, deafened: boolean): void {
  conn.peer.deafened = deafened;
  broadcast(conn.room, { type: 'deafen-state', from: conn.peer.id, deafened }, conn.peer.id);
}

export function handleAvatarState(conn: Connection, avatarDataUrl: string | null): void {
  // Sanitizing before storing or relaying is the primary amplification-DoS
  // guard, since the avatar fans out space-wide.
  const safe = sanitizeAvatarDataUrl(avatarDataUrl);
  conn.peer.avatarDataUrl = safe;
  broadcast(conn.room, { type: 'avatar-state', from: conn.peer.id, avatarDataUrl: safe }, conn.peer.id);
  // The room broadcast above only reaches this room; space members elsewhere
  // need the updated Peer too.
  const pMap = spacePresence.get(conn.space);
  if (pMap) {
    const p = pMap.get(conn.peer.userId);
    if (p) broadcastSpace(conn.space, { type: 'space-peer-update', presence: p }, conn);
  }
}

export function handleAccentState(conn: Connection, accentColor: string): void {
  const safe = sanitizeAccentColor(accentColor);
  conn.peer.accentColor = safe;
  broadcast(conn.room, { type: 'accent-state', from: conn.peer.id, accentColor: safe }, conn.peer.id);
  const pMap = spacePresence.get(conn.space);
  if (pMap) {
    const p = pMap.get(conn.peer.userId);
    if (p) broadcastSpace(conn.space, { type: 'space-peer-update', presence: p }, conn);
  }
}

/**
 * ROOM-only, unlike accent — the pattern is read solely by `ParticipantTile`, off
 * room `peers`. `conn.peer` is the same object `spacePresence` holds, so a later
 * room join still gets the current value via `peer-joined`; adding the space
 * fan-out would re-send every member's avatar for a field nobody reads there.
 */
export function handleTilePatternState(conn: Connection, tilePattern: unknown): void {
  const safe = sanitizeTilePattern(tilePattern);
  conn.peer.tilePattern = safe;
  broadcast(conn.room, { type: 'tile-pattern-state', from: conn.peer.id, tilePattern: safe }, conn.peer.id);
}

/** Room-only — chat and TTS are room-scoped. */
export function handleVoiceState(conn: Connection, voicePreference: string): void {
  conn.peer.voicePreference = clampString(voicePreference, MAX_VOICE_PREF_LEN);
  broadcast(conn.room, { type: 'voice-state', from: conn.peer.id, voicePreference: conn.peer.voicePreference }, conn.peer.id);
}

/** Room-only — media is room-scoped. Subscriptions are clamped userIds, capped at the room size. */
export function handleSinkState(conn: Connection, subscriptions: unknown, wantsVideo: unknown): void {
  const safeSubs = Array.isArray(subscriptions)
    ? subscriptions
        .filter((s): s is string => typeof s === 'string')
        .slice(0, MAX_SINK_SUBSCRIPTIONS)
        .map((s) => clampString(s, MAX_ID_LEN))
        .filter((s) => s.length > 0)
    : [];
  conn.peer.videoSubscriptions = safeSubs;
  conn.peer.wantsVideo = Boolean(wantsVideo);
  broadcast(
    conn.room,
    { type: 'sink-state', from: conn.peer.id, subscriptions: safeSubs, wantsVideo: conn.peer.wantsVideo },
    conn.peer.id,
  );
}

/**
 * Deliberately NOT space-peer-update like avatar/accent: those carry a changed
 * Peer, whereas this is one enum word plus a short line — and unlike them the
 * enum flips automatically on an idle timer, several times an hour per member
 * with no user action. Fanning the full presence out for it re-sent every
 * member's avatar across the whole Space on a timer, which in a 30-member Space
 * dwarfed everything else the server does.
 *
 * The two halves ride ONE message so they can never arrive out of order. An
 * absent `customStatus` therefore means "none", not "unchanged".
 */
export function handleStatusState(
  conn: Connection,
  status: 'online' | 'idle' | 'dnd',
  customStatus: unknown,
): void {
  const safe = sanitizeStatus(status);
  const safeCustom = sanitizeCustomStatus(customStatus);
  conn.peer.status = safe;
  conn.peer.customStatus = safeCustom;
  broadcast(
    conn.room,
    { type: 'status-state', from: conn.peer.id, status: safe, customStatus: safeCustom },
    conn.peer.id,
  );

  // conn.peer is the presence record, so the roster stays authoritative for
  // later full syncs even though this broadcast is a delta.
  const pMap = spacePresence.get(conn.space);
  if (pMap && pMap.has(conn.peer.userId)) {
    broadcastSpace(conn.space, {
      type: 'space-peer-status',
      userId: conn.peer.userId,
      status: safe,
      customStatus: safeCustom,
    });
  }
}

/**
 * `userId` is stamped from the connection, never read off the wire — the same
 * rule as `from`, and the only trustworthy way for a receiver to attribute a
 * message, since session ids are reminted on every reconnect.
 *
 * An absent or unusable `mid` is MINTED rather than dropped, so a pre-update
 * client still produces messages the room can reply to. A reaction is a floating
 * particle, not a log entry, so it never carries a reply target however the
 * sender asked.
 */
export function handleChat(
  conn: Connection,
  text: string,
  reaction: boolean | undefined,
  mid: unknown,
  replyTo: unknown,
): void {
  const trimmed = clampString(text, CHAT_MAX_LEN);
  if (!trimmed) return;
  broadcast(
    conn.room,
    {
      type: 'chat',
      from: conn.peer.id,
      userId: conn.peer.userId,
      text: trimmed,
      reaction,
      mid: sanitizeChatId(mid) ?? randomUUID(),
      replyTo: reaction ? undefined : sanitizeChatId(replyTo),
    },
    conn.peer.id,
  );
}
