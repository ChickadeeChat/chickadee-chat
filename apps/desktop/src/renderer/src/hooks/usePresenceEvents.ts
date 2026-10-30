import { useCallback, useEffect, useRef, useState } from 'react';
import { readPresence } from '../lib/presence';
import { readSetting } from '../lib/settings';
import { usePresence } from './usePresence';
import { playCue } from '../lib/sfx';
import { notify } from '../lib/notify';
import { speakPresence } from '../lib/tts';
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
  currentRoomId: string | null;
  currentRoomName: string;
  /** False while minimized: no point spawning a highlight nobody can see. */
  windowVisible: boolean;
  windowFocused: boolean;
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
 * mints a new session id on every socket, so a reconnect: including the
 * server's same-tick ghost cleanup, which emits peer-left + peer-joined
 * together: would otherwise read as the whole room leaving and rejoining.
 * A slower reconnect (half-open socket, then backoff) is caught by holding
 * every departure for PRESENCE_LEAVE_GRACE_MS and cancelling it if the same
 * userId reappears.
 *
 * The three sinks deliberately run at different latencies: the cue fires on the
 * leading edge (sound has to be immediate), the pulse is per-user and immediate,
 * and speech + notification wait for the burst window to close, which both
 * coalesces a pile-in into one announcement and keeps the speech off the top of
 * the ~530 ms join cue.
 */
export function usePresenceEvents(opts: UsePresenceEventsOpts): PresenceEventsState {
  // Everything is read through this ref so the effect's deps stay down to the
  // three values that actually describe "membership may have changed".
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const { currentRoomId } = opts;
  // The sorted userIds, so a speaking edge or a reconnect's new session id is no change.
  const membersSignature = usePresence((s) => s.peers.map((p) => p.userId).sort().join(','));
  const connected = usePresence((s) => s.status === 'connected');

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
    // Named now, not at the roster change: a newcomer's sealed name opens just after they arrive, and a
    // leaver's entry in the Space keeps the name it last opened to.
    const { peers, spacePresence } = readPresence();
    const named = events.map((e) => {
      const p = peers.find((q) => q.userId === e.member.userId) ?? spacePresence.find((q) => q.peer.userId === e.member.userId)?.peer;
      return p ? { ...e, member: { ...e.member, displayName: p.displayName, voicePreference: p.voicePreference } } : e;
    });
    const summary = summarizePresenceBurst(named);
    if (summary.speech) speakPresence(summary.speech, summary.voicePreference);
    // Only worth interrupting the desktop for someone who showed up, and only
    // when the in-app pulse can't be seen anyway; the setting is notify()'s.
    if (!o.windowFocused && summary.notice) {
      notify('presence', summary.notice, o.currentRoomName);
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
    // Coalesce near-simultaneous events so two cues can't overlap and distort.
    // The window is consumed only by a cue that was actually heard, so a
    // switched-off arrival can't silence the departure behind it.
    const now = Date.now();
    if (now - lastCueAtRef.current <= PRESENCE_CUE_GAP_MS) return;
    if (playCue(kind)) lastCueAtRef.current = now;
  }, []);

  const pulse = useCallback((userId: string): void => {
    if (!readSetting('presencePulseEnabled') || !optsRef.current.windowVisible) return;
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

  /** Drop everything in flight: nothing pending survives a room change or a drop. */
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
    for (const p of readPresence().peers) {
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

    // Our own room join/leave/switch: that has its own cue in useSfxEvents, and
    // the roster we're about to receive is not a crowd of arrivals.
    if (currentRoomId !== prevRoomIdRef.current) {
      prevRoomIdRef.current = currentRoomId;
      lastRoomChangeAtRef.current = Date.now();
      resetPending();
      prevMembersRef.current = members;
      return;
    }

    // Presence is a room concept: there are no arrivals to announce while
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
      // Snapshot from the PREVIOUS roster: they're already gone from `members`,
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
