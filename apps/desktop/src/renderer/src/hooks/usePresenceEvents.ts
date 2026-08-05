import { useCallback, useEffect, useRef, useState } from 'react';
import type { Peer } from '@chickadee/shared';
import { playSfx } from '../lib/sfx';
import { notify } from '../lib/notify';
import { speakChatMessage } from '../lib/tts';
import { ROSTER_SETTLE_MS } from '../lib/sfxTriggers';
import {
  PRESENCE_BURST_WINDOW_MS,
  PRESENCE_CUE_GAP_MS,
  PRESENCE_LEAVE_GRACE_MS,
  PRESENCE_PULSE_MS,
  diffMembers,
  summarizePresenceBurst,
  type PresenceEvent,
  type PresenceMember,
} from '../lib/presenceEvents';

export interface UsePresenceEventsOpts {
  /** The current room's peers (self excluded). Read through a ref — see below. */
  peers: Peer[];
  /**
   * Sorted, comma-joined userIds of the room — the effect's ONLY membership
   * trigger. It must not depend on `peers` identity: applyPresenceUpdate
   * rebuilds that array on every speaking-state message, so a VAD edge from
   * anyone would re-run this (the same trap documented for useSoundboardSync's
   * advertisedManifestKey).
   */
  membersSignature: string;
  currentRoomId: string | null;
  /** Room display name, for the notification body. */
  currentRoomName: string;
  connected: boolean;
  /** False while minimized — no point spawning a highlight nobody can see. */
  windowVisible: boolean;
  windowFocused: boolean;
  sfxEnabled: boolean;
  sfxVolume: number;
  sfxJoinEnabled: boolean;
  sfxLeaveEnabled: boolean;
  presenceTtsEnabled: boolean;
  presencePulseEnabled: boolean;
  presenceNotifyEnabled: boolean;
}

export interface PresenceEventsState {
  /** Stable userIds currently highlighted as just-arrived (drives the pulse). */
  arrivedUserIds: Set<string>;
}

const EMPTY_IDS: Set<string> = new Set();

/**
 * Turns room membership changes into the presence cue, the arrival pulse, the
 * spoken announcement and the desktop notification.
 *
 * Membership is diffed on the stable `userId`, never on `Peer.id`: the server
 * mints a new session id on every socket, so a reconnect — including the
 * server's same-tick ghost cleanup, which emits peer-left + peer-joined
 * together — would otherwise read as the whole room leaving and rejoining.
 * A slower reconnect (half-open socket, then backoff) is caught by holding
 * every departure for PRESENCE_LEAVE_GRACE_MS and cancelling it if the same
 * userId reappears.
 *
 * The three sinks deliberately run at different latencies: the cue fires on the
 * leading edge (sound has to be immediate), the pulse is per-user and immediate,
 * and speech + notification wait for the burst window to close — which both
 * coalesces a pile-in into one announcement and keeps the speech off the top of
 * the ~530 ms join cue.
 */
export function usePresenceEvents(opts: UsePresenceEventsOpts): PresenceEventsState {
  // Everything is read through this ref so the effect's deps stay down to the
  // three values that actually describe "membership may have changed".
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const { membersSignature, currentRoomId, connected } = opts;

  const [arrivedUserIds, setArrivedUserIds] = useState<Set<string>>(EMPTY_IDS);

  const prevMembersRef = useRef<Map<string, PresenceMember>>(new Map());
  const prevRoomIdRef = useRef<string | null>(null);
  const lastRoomChangeAtRef = useRef(0);
  const lastCueAtRef = useRef(0);
  /** Departures waiting out the flap grace, by userId. */
  const leaveTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const pulseTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const burstRef = useRef<{ events: PresenceEvent[]; timer: ReturnType<typeof setTimeout> | null }>({
    events: [],
    timer: null,
  });

  const flushBurst = useCallback((): void => {
    const { events } = burstRef.current;
    burstRef.current = { events: [], timer: null };
    if (events.length === 0) return;

    const o = optsRef.current;
    const summary = summarizePresenceBurst(events);
    if (o.presenceTtsEnabled && summary.speech) {
      // speakName: false makes the first argument unused — we pass the whole
      // sentence as the body, read in the arriving peer's own synced voice.
      speakChatMessage('', summary.speech, summary.voicePreference, false);
    }
    // Only worth interrupting the desktop for someone who showed up, and only
    // when the in-app pulse can't be seen anyway.
    if (o.presenceNotifyEnabled && !o.windowFocused && summary.notice) {
      notify(summary.notice, o.currentRoomName);
    }
  }, []);

  const pushBurst = useCallback(
    (event: PresenceEvent): void => {
      burstRef.current.events.push(event);
      if (!burstRef.current.timer) {
        burstRef.current.timer = setTimeout(flushBurst, PRESENCE_BURST_WINDOW_MS);
      }
    },
    [flushBurst],
  );

  const playPresenceCue = useCallback((kind: 'join' | 'leave'): void => {
    const o = optsRef.current;
    if (!o.sfxEnabled) return;
    if (kind === 'join' ? !o.sfxJoinEnabled : !o.sfxLeaveEnabled) return;
    // Coalesce near-simultaneous events so two cues can't overlap and distort.
    const now = Date.now();
    if (now - lastCueAtRef.current <= PRESENCE_CUE_GAP_MS) return;
    lastCueAtRef.current = now;
    playSfx(kind, o.sfxVolume);
  }, []);

  const pulse = useCallback((userId: string): void => {
    const o = optsRef.current;
    if (!o.presencePulseEnabled || !o.windowVisible) return;
    const existing = pulseTimersRef.current.get(userId);
    if (existing) clearTimeout(existing);
    pulseTimersRef.current.set(
      userId,
      setTimeout(() => {
        pulseTimersRef.current.delete(userId);
        setArrivedUserIds((prev) => {
          if (!prev.has(userId)) return prev;
          const next = new Set(prev);
          next.delete(userId);
          return next;
        });
      }, PRESENCE_PULSE_MS),
    );
    setArrivedUserIds((prev) => (prev.has(userId) ? prev : new Set(prev).add(userId)));
  }, []);

  /** Drop everything in flight — nothing pending survives a room change or a drop. */
  const resetPending = useCallback((): void => {
    for (const timer of leaveTimersRef.current.values()) clearTimeout(timer);
    leaveTimersRef.current.clear();
    for (const timer of pulseTimersRef.current.values()) clearTimeout(timer);
    pulseTimersRef.current.clear();
    if (burstRef.current.timer) clearTimeout(burstRef.current.timer);
    burstRef.current = { events: [], timer: null };
    setArrivedUserIds((prev) => (prev.size === 0 ? prev : EMPTY_IDS));
  }, []);

  useEffect(() => {
    const members = new Map<string, PresenceMember>();
    for (const p of optsRef.current.peers) {
      members.set(p.userId, {
        userId: p.userId,
        displayName: p.displayName,
        voicePreference: p.voicePreference,
      });
    }

    // Not connected: the roster is either stale (a reconnect keeps the old one
    // in place) or wiped (exhausted retries reset to INITIAL). Neither is a real
    // membership change, so resync the baseline silently.
    if (!connected) {
      resetPending();
      prevMembersRef.current = members;
      return;
    }

    // Our own room join/leave/switch — that has its own cue in useSfxEvents, and
    // the roster we're about to receive is not a crowd of arrivals.
    if (currentRoomId !== prevRoomIdRef.current) {
      prevRoomIdRef.current = currentRoomId;
      lastRoomChangeAtRef.current = Date.now();
      resetPending();
      prevMembersRef.current = members;
      return;
    }

    // Presence is a room concept — there are no arrivals to announce while
    // sitting in the lobby, whatever roster the connection happens to carry.
    if (currentRoomId === null) {
      prevMembersRef.current = members;
      return;
    }

    // The roster lands asynchronously after a room change (welcome); wait for it
    // to settle so the initial populate doesn't read as everyone arriving at once.
    if (Date.now() - lastRoomChangeAtRef.current <= ROSTER_SETTLE_MS) {
      prevMembersRef.current = members;
      return;
    }

    const { joined, left } = diffMembers(
      new Set(prevMembersRef.current.keys()),
      new Set(members.keys()),
    );

    for (const userId of joined) {
      const member = members.get(userId);
      if (!member) continue;
      // Mid-grace means they dropped and came back: a reconnect, not an arrival.
      const pendingLeave = leaveTimersRef.current.get(userId);
      if (pendingLeave) {
        clearTimeout(pendingLeave);
        leaveTimersRef.current.delete(userId);
        continue;
      }
      playPresenceCue('join');
      pushBurst({ kind: 'join', member });
      pulse(userId);
    }

    for (const userId of left) {
      // Snapshot from the PREVIOUS roster — they're already gone from `members`,
      // and the announcement still needs their name and voice.
      const member = prevMembersRef.current.get(userId);
      if (!member) continue;
      const existing = leaveTimersRef.current.get(userId);
      if (existing) clearTimeout(existing);
      leaveTimersRef.current.set(
        userId,
        setTimeout(() => {
          leaveTimersRef.current.delete(userId);
          playPresenceCue('leave');
          pushBurst({ kind: 'leave', member });
        }, PRESENCE_LEAVE_GRACE_MS),
      );
    }

    prevMembersRef.current = members;
  }, [membersSignature, currentRoomId, connected, resetPending, playPresenceCue, pushBurst, pulse]);

  useEffect(() => resetPending, [resetPending]);

  return { arrivedUserIds };
}
