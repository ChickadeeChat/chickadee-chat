import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChatBody, ChatImageMeta, PersistedSettings } from '@chickadee/shared';
import { arrivalOf, ownMessage, rollArrival, type Arrival, type Scene } from '../lib/chatArrival';
import type { ChatChannel, ChatMessage } from '../lib/chatTypes';
import { reviseBody } from '../lib/chatLog';
import { isPanelShown } from '../lib/panelLayout';
import { readPresence } from '../lib/presence';
import { readSetting, writeSetting } from '../lib/settings';
import * as cipher from '../lib/spaceCipher';
import { threadKey, threadMembers, threadPrefKey, whisperLogKey } from '../lib/whisper';
import type { ChatLogs, WhisperThread } from './useChatLogs';
import type { Signaling } from './useSignaling';

export type { WhisperThread };

export interface Whispers {
  /** Newest activity first. */
  threads: WhisperThread[];
  unread: number;
  /** The thread the Whispers tab shows, or null for its list. */
  openThread: string | null;
  /** `revealId` is a message the thread view scrolls to and flashes on mount; any other change of thread drops it. */
  setOpenThread: (key: string | null, revealId?: string) => void;
  reveal: { thread: string; id: string } | null;
  clearReveal: () => void;
  /** The thread of the last whisper received, for `/r`. */
  lastReceived: string | null;
  /** The Room and Space composers' To row: outlives the panel and its channel, cleared only by hand or another Space. */
  to: string[];
  setTo: (to: string[]) => void;
  send: (members: readonly string[], text: string, replyTo?: string, image?: ChatImageMeta) => void;
  /** Edits one of our own whispers for the thread; null text deletes it for everyone. */
  revise: (msg: ChatMessage, text: string | null) => void;
  /** Deletes the thread's log and its prefs on this device only. */
  deleteThread: (key: string) => void;
  /** Hides the thread from the list, log kept, until its next message or until it is opened. */
  closeThread: (key: string) => void;
  /** The open thread is on screen: whatever it counted is read. */
  markOpenSeen: () => void;
}

interface UseWhispersArgs {
  signaling: Pick<Signaling, 'subscribe' | 'send'>;
  userId: string;
  displayName: string;
  spaceId: string | null;
  enabled: boolean;
  /** Holds every thread's log; this hook owns their arrival, sending and prefs. */
  store: ChatLogs;
  /** The log a whisper previews in right now (`previewLog`), or null. */
  previewKey: string | null;
  /** The channel the panel shows now. */
  screen: () => ChatChannel;
  /** Applies a decided arrival (`useChat`): log, cue, badges, toast, images. */
  land: (key: string, arrival: Arrival) => void;
}

const NO_RECIPIENTS: string[] = [];

/** Mute, name or close a thread on this device; null forgets it. */
export function patchThreadPref(spaceId: string, key: string, patch: PersistedSettings['whisperThreadPrefs'][string] | null): void {
  const prefs = { ...readSetting('whisperThreadPrefs') };
  const id = threadPrefKey(spaceId, key);
  if (patch) prefs[id] = { ...prefs[id], ...patch };
  else delete prefs[id];
  writeSetting('whisperThreadPrefs', prefs);
}

/**
 * Whisper threads for the live Space, held in the log store under their saved
 * keys: the inbound `whisper` (decided by `arrivalOf`, applied through `land`;
 * never read aloud, which would play a secret through the speakers), sending,
 * and per-thread prefs.
 */
export function useWhispers({
  signaling,
  userId,
  displayName,
  spaceId,
  enabled,
  store,
  previewKey,
  screen,
  land,
}: UseWhispersArgs): Whispers {
  const { subscribe, send } = signaling;
  const { append, markRead, drop, revise: reviseLog } = store;
  const [openThread, setOpenThreadState] = useState<string | null>(null);
  const [reveal, setReveal] = useState<{ thread: string; id: string } | null>(null);
  const [lastReceived, setLastReceived] = useState<string | null>(null);
  const [toFor, setToFor] = useState<{ spaceId: string | null; to: string[] }>({ spaceId, to: [] });
  const to = toFor.spaceId === spaceId ? toFor.to : NO_RECIPIENTS;
  const setTo = useCallback((next: string[]): void => setToFor({ spaceId: latest.current.spaceId, to: next }), []);

  const latest = useRef({ userId, displayName, spaceId, enabled, previewKey, screen });
  latest.current = { userId, displayName, spaceId, enabled, previewKey, screen };
  const openRef = useRef(openThread);
  openRef.current = openThread;
  const threadsRef = useRef(store.threads);
  threadsRef.current = store.threads;

  useEffect(() => {
    setOpenThreadState(null);
    setLastReceived(null);
  }, [spaceId, enabled]);

  useEffect(
    () =>
      subscribe((msg) => {
        if (msg.type !== 'whisper' && !(msg.type === 'roll' && msg.to)) return;
        const now = latest.current;
        if (!now.enabled || !now.spaceId) return;
        const key = threadKey([msg.userId, ...msg.to!], now.userId);
        if (threadMembers(key).length === 0) return;
        const spaceId = now.spaceId;
        const sceneOf = (): Scene => ({
          now: Date.now(),
          selfName: latest.current.displayName,
          peers: readPresence().spacePresence.map((p) => p.peer),
          channel: latest.current.screen(),
          chatVisible: isPanelShown('chat'),
          focused: document.hasFocus(),
          inRoom: false,
        });
        const logOf = () => ({
          kind: 'whisper' as const,
          thread: key,
          previewKey: latest.current.previewKey,
          openThread: openRef.current,
          muted: !!readSetting('whisperThreadPrefs')[threadPrefKey(spaceId, key)]?.muted,
        });
        if (msg.type === 'roll') {
          cipher.receiveRoll(msg, 'whisper', (verified) => {
            const arrival = rollArrival(logOf(), msg, sceneOf(), latest.current.userId, verified);
            const unsent = arrival.message.self ? cipher.undelivered(threadMembers(key)) : [];
            land(whisperLogKey(key), unsent.length ? { ...arrival, message: { ...arrival.message, undelivered: unsent } } : arrival);
            if (!arrival.message.self) setLastReceived(key);
          });
          return;
        }
        cipher.receiveWhisper(msg, (body) => {
          if (msg.edit) {
            const names = readPresence().spacePresence.map((p) => p.peer.displayName).filter(Boolean);
            reviseLog(whisperLogKey(key), msg.mid, msg.userId, body, latest.current.displayName, names);
            return;
          }
          land(whisperLogKey(key), arrivalOf(logOf(), msg, body, sceneOf()));
          setLastReceived(key);
        });
      }),
    [subscribe, land, reviseLog],
  );

  const sendWhisper = useCallback(
    (members: readonly string[], text: string, replyTo?: string, image?: ChatImageMeta): void => {
      const trimmed = text.trim();
      if (!trimmed && !image) return;
      const now = latest.current;
      const key = threadKey(members, now.userId);
      const to = threadMembers(key);
      const id = crypto.randomUUID();
      const body: ChatBody = { text: trimmed, ...(replyTo ? { replyTo } : {}), ...(image ? { image } : {}) };
      const undelivered = cipher.sendWhisper(to, id, body, (sealed) => send({ type: 'whisper', to, mid: id, ...sealed }));
      if (!undelivered) return;
      append(
        whisperLogKey(key),
        ownMessage(id, now.userId, now.displayName, body, Date.now(), {
          thread: key,
          ...(now.previewKey ? { shownIn: now.previewKey } : {}),
          ...(undelivered.length ? { undelivered } : {}),
        }),
        false,
      );
    },
    [send, append],
  );

  const revise = useCallback(
    (msg: ChatMessage, text: string | null): void => {
      const body = reviseBody(msg, text);
      if (!body || !msg.thread) return;
      const to = threadMembers(msg.thread);
      const sent = cipher.sendWhisper(to, msg.id, body, (sealed) => send({ type: 'whisper', to, mid: msg.id, ...sealed, edit: true }));
      if (sent) reviseLog(whisperLogKey(msg.thread), msg.id, latest.current.userId, body);
    },
    [send, reviseLog],
  );

  const clearReveal = useCallback((): void => setReveal(null), []);

  const setOpenThread = useCallback((key: string | null, revealId?: string): void => {
    setOpenThreadState(key);
    setReveal(key && revealId ? { thread: key, id: revealId } : null);
    if (!key) return;
    markRead(whisperLogKey(key));
    const { spaceId } = latest.current;
    if (spaceId && readSetting('whisperThreadPrefs')[threadPrefKey(spaceId, key)]?.closedAt) patchThreadPref(spaceId, key, { closedAt: undefined });
  }, [markRead]);

  const closeThread = useCallback((key: string): void => {
    const last = threadsRef.current.find((t) => t.key === key)?.messages.at(-1);
    const { spaceId } = latest.current;
    if (!last || !spaceId) return;
    patchThreadPref(spaceId, key, { closedAt: last.at });
    markRead(whisperLogKey(key));
  }, [markRead]);

  const markOpenSeen = useCallback((): void => {
    const key = openRef.current;
    if (key) markRead(whisperLogKey(key));
  }, [markRead]);

  const deleteThread = useCallback(
    (key: string): void => {
      drop(whisperLogKey(key));
      setOpenThreadState((open) => (open === key ? null : open));
      if (latest.current.spaceId) patchThreadPref(latest.current.spaceId, key, null);
    },
    [drop],
  );

  const { threads } = store;
  const total = useMemo(() => threads.reduce((n, t) => n + t.unread, 0), [threads]);

  return {
    threads,
    unread: total,
    openThread,
    setOpenThread,
    reveal,
    clearReveal,
    lastReceived,
    to,
    setTo,
    send: sendWhisper,
    revise,
    deleteThread,
    closeThread,
    markOpenSeen,
  };
}
