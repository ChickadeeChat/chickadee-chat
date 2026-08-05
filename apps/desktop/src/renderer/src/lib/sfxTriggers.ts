// Pure decision logic for the event-driven SFX cues (useSfxEvents owns the
// refs/effects and plays whatever cue these return). Timestamps come in as
// plain numbers so every suppression window is unit-testable.

// After a local room change the roster arrives async (welcome); suppress peer
// join/leave events until it settles so the populate/swap doesn't fire a second
// cue over your own join/leave. Matches the mute-guard window. Consumed by
// hooks/usePresenceEvents.ts, which owns everything about OTHER people's
// arrivals and departures.
export const ROSTER_SETTLE_MS = 1000;
// Mute/transmit cues are suppressed this long after a local room change so the
// join/leave cue and the (re)asserted gate state don't play over each other.
export const POST_ROOM_CHANGE_SUPPRESS_MS = 1000;

export interface LocalRoomCueInput {
  sfxEnabled: boolean;
  joinEnabled: boolean;
  leaveEnabled: boolean;
  roomId: string | null;
  prevRoomId: string | null;
}

export interface LocalRoomCueDecision {
  cue: 'join' | 'leave' | null;
  /** True on any local room change — caller stamps lastRoomChangeAt. */
  roomChanged: boolean;
}

/**
 * Cue for the LOCAL user's own room join/leave/switch.
 *
 * Peer arrivals/departures deliberately do NOT live here: they need to know who
 * moved (for the name, the voice, the pulse and the reconnect debounce), which a
 * roster count can't tell you. lib/presenceEvents.ts + hooks/usePresenceEvents.ts
 * own that, keyed on the stable userId — don't reintroduce a count diff here or
 * every arrival will fire twice.
 */
export function decideLocalRoomCue(i: LocalRoomCueInput): LocalRoomCueDecision {
  if (!i.sfxEnabled) return { cue: null, roomChanged: false };
  if (i.roomId === i.prevRoomId) return { cue: null, roomChanged: false };

  // A switch counts as a join into the new room.
  const cue = i.roomId
    ? i.joinEnabled
      ? ('join' as const)
      : null
    : i.prevRoomId && i.leaveEnabled
      ? ('leave' as const)
      : null;
  return { cue, roomChanged: true };
}

export interface MuteCueContext {
  inRoom: boolean;
  sfxEnabled: boolean;
  muteEnabled: boolean;
  inputMode: 'voice' | 'ptt';
  msSinceRoomChange: number;
}

/**
 * Mute/unmute cue for a just-flipped micButtonOn (user intent). Excluded in PTT
 * mode, where the PTT key and the mute button look identical at this level.
 */
export function decideMuteCue(micButtonOn: boolean, ctx: MuteCueContext): 'mute' | 'unmute' | null {
  if (!ctx.inRoom || ctx.msSinceRoomChange <= POST_ROOM_CHANGE_SUPPRESS_MS) return null;
  if (!ctx.sfxEnabled || !ctx.muteEnabled || ctx.inputMode === 'ptt') return null;
  return micButtonOn ? 'unmute' : 'mute';
}

export interface TransmitCueContext {
  inRoom: boolean;
  sfxEnabled: boolean;
  transmitEnabled: boolean;
  inputMode: 'voice' | 'ptt';
  micButtonOn: boolean;
  msSinceRoomChange: number;
}

/**
 * Transmission-gate cue for a just-flipped micEnabled (VAD open/close, PTT key).
 * In voice mode, suppressed while manually muted (the gate close came from the
 * mute button, which has its own cue).
 */
export function decideTransmitCue(
  micEnabled: boolean,
  ctx: TransmitCueContext,
): 'transmit-open' | 'transmit-close' | null {
  if (!ctx.sfxEnabled || !ctx.transmitEnabled || !ctx.inRoom) return null;
  if (ctx.inputMode === 'voice' && !ctx.micButtonOn) return null;
  if (ctx.msSinceRoomChange <= POST_ROOM_CHANGE_SUPPRESS_MS) return null;
  return micEnabled ? 'transmit-open' : 'transmit-close';
}

export interface ScreenShareCueInput {
  sfxEnabled: boolean;
  screenShareEnabled: boolean;
  inRoom: boolean;
  /** Comma-joined sorted ids (peers + a self sentinel) currently sharing their screen. */
  sharingIds: string;
  prevSharingIds: string;
  now: number;
  lastRoomChangeAt: number;
}

/**
 * Screen-share start/stop cue (self or any peer in the room), derived from a
 * count change in who's currently sharing. Suppressed during the roster-settle
 * window so joining a room where a share is already live doesn't fire a cue.
 */
export function decideScreenShareCue(i: ScreenShareCueInput): 'screen-share-start' | 'screen-share-stop' | null {
  if (!i.sfxEnabled || !i.screenShareEnabled || !i.inRoom) return null;
  if (i.now - i.lastRoomChangeAt <= ROSTER_SETTLE_MS) return null;
  const prevCount = i.prevSharingIds ? i.prevSharingIds.split(',').filter(Boolean).length : 0;
  const count = i.sharingIds ? i.sharingIds.split(',').filter(Boolean).length : 0;
  if (count === prevCount) return null;
  return count > prevCount ? 'screen-share-start' : 'screen-share-stop';
}

export interface SpotlightCueInput {
  sfxEnabled: boolean;
  spotlightEnabled: boolean;
  prevHolderId: string | null;
  prevKind: 'screen' | 'camera' | null;
  holderId: string | null;
  kind: 'screen' | 'camera' | null;
}

/**
 * Camera-stage spotlight claim/lose cue. Screen-kind stage changes are
 * intentionally silent here — decideScreenShareCue already covers that case
 * (a screen share auto-claims the stage), so this only reacts to the manual
 * camera-spotlight path and takeovers, avoiding a double cue on every share.
 */
export function decideSpotlightCue(i: SpotlightCueInput): 'spotlight-claim' | 'spotlight-lose' | null {
  if (!i.sfxEnabled || !i.spotlightEnabled) return null;
  if (i.holderId === i.prevHolderId && i.kind === i.prevKind) return null;
  if (i.kind === 'camera' && i.holderId !== i.prevHolderId) return 'spotlight-claim';
  if (i.prevKind === 'camera' && i.prevHolderId != null && i.holderId !== i.prevHolderId) return 'spotlight-lose';
  return null;
}
