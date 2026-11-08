// Pure decision logic for room presence events (someone arriving in / leaving
// your room). hooks/usePresenceEvents.ts owns the refs, timers and the fan-out
// to the cue / pulse / speech / notification sinks; everything here takes plain
// values so each window and every phrasing case is unit-testable.
//
// Membership is keyed on the stable `userId`, NEVER on `Peer.id`: the server
// mints a fresh session id on every socket, so a reconnect (and the server's
// same-tick ghost cleanup, which emits peer-left + peer-joined together) would
// otherwise read as a whole roster leaving and rejoining.

import type { VoicePreference } from '@chickadee/shared';

/**
 * How long a departure is held before it's announced. A member reappearing
 * inside this window is a reconnect flap, not a real leave/join pair.
 * Covers the common backoff reconnects (BASE_RECONNECT_MS 1000 + equal jitter,
 * attempts 1–3); a half-open socket takes 10–20s for the server heartbeat to
 * notice, and that genuinely WAS an absence worth reporting.
 */
export const PRESENCE_LEAVE_GRACE_MS = 4000;
/**
 * Aggregation window for a burst of events. Does double duty: it coalesces a
 * pile-in into one announcement, AND it is the gap that keeps speech from
 * landing on top of the ~530 ms join cue (which fires on the leading edge).
 */
export const PRESENCE_BURST_WINDOW_MS = 700;
/** Min spacing between presence cues so two near-simultaneous ones don't distort. */
export const PRESENCE_CUE_GAP_MS = 300;
/** How long an arriving user's row/tile stays highlighted. */
export const PRESENCE_PULSE_MS = 1600;
/** Names spoken/shown in full before collapsing the rest into "and N others". */
export const PRESENCE_MAX_NAMES = 2;

export interface PresenceMember {
  /** Stable per-user id: the key everything here is diffed on. */
  userId: string;
  displayName: string;
  /** The member's synced TTS voice category, captured for the announcement. */
  voicePreference: VoicePreference;
}

export interface PresenceEvent {
  kind: 'join' | 'leave';
  member: PresenceMember;
}

export interface MemberDiff {
  /** userIds present now but not before. */
  joined: string[];
  /** userIds present before but not now. */
  left: string[];
}

export function diffMembers(prev: Set<string>, next: Set<string>): MemberDiff {
  const joined: string[] = [];
  const left: string[] = [];
  for (const id of next) if (!prev.has(id)) joined.push(id);
  for (const id of prev) if (!next.has(id)) left.push(id);
  return { joined, left };
}

/**
 * "Alice", "Alice and Bob", "Alice, Bob and 2 others": the shared phrasing for
 * both the spoken announcement and the notification body.
 */
export function formatNameList(names: string[]): string {
  if (names.length === 0) return '';
  if (names.length === 1) return names[0];
  if (names.length <= PRESENCE_MAX_NAMES) {
    return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  }
  const shown = names.slice(0, PRESENCE_MAX_NAMES);
  const rest = names.length - PRESENCE_MAX_NAMES;
  return `${shown.join(', ')} and ${rest} other${rest === 1 ? '' : 's'}`;
}

export interface PresenceBurstSummary {
  /** The full sentence(s) to read aloud; '' when there's nothing to say. */
  speech: string;
  /** Notification body for the arrivals only: null when nobody joined. */
  notice: string | null;
  /**
   * Voice group of the first member in the burst, so an announcement is read
   * in the voice of the person it's mostly about.
   */
  voicePreference: VoicePreference;
}

/**
 * Collapse a burst into one announcement. Joins and leaves can share a burst
 * (someone swaps rooms as another arrives), in which case both clauses are
 * spoken, joins first: arrivals are the part worth hearing.
 */
export function summarizePresenceBurst(events: PresenceEvent[]): PresenceBurstSummary {
  const joined = events.filter((e) => e.kind === 'join').map((e) => e.member);
  const left = events.filter((e) => e.kind === 'leave').map((e) => e.member);

  const clauses: string[] = [];
  if (joined.length > 0) {
    clauses.push(`${formatNameList(joined.map((m) => m.displayName))} joined the room.`);
  }
  if (left.length > 0) {
    clauses.push(`${formatNameList(left.map((m) => m.displayName))} left the room.`);
  }

  return {
    speech: clauses.join(' '),
    // Departures deliberately never raise an OS notification: an arrival is
    // something to act on, a departure is just noise on the desktop.
    notice: joined.length > 0 ? `${formatNameList(joined.map((m) => m.displayName))} joined` : null,
    voicePreference: (joined[0] ?? left[0])?.voicePreference ?? '',
  };
}
