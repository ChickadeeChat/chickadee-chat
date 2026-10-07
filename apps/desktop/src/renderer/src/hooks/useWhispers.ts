import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChatBody, ChatImageMeta, PersistedSettings } from '@chickadee/shared';
import { notify } from '../lib/notify';
import { readPresence } from '../lib/presence';
import { readSetting, writeSetting } from '../lib/settings';
import { playCue } from '../lib/sfx';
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
  /** Whether that preview log is the channel on screen in an open panel. */
  previewOnScreen: () => boolean;
  /** Whether the Whispers tab is on screen in an open panel. */
  whispersOnScreen: () => boolean;
  bumpTaskbar: () => void;
  queueImage: (image: ChatImageMeta, fromUserId: string) => void;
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
 * keys: the inbound `whisper` with every sink chat has but read-aloud, which
 * would play a secret through the speakers, sending, and per-thread prefs.
 */
export function useWhispers({
  signaling,
  userId,
  displayName,
  spaceId,
  enabled,
  store,
  previewKey,
  previewOnScreen,
  whispersOnScreen,
  bumpTaskbar,
  queueImage,
}: UseWhispersArgs): Whispers {
  const { subscribe, send } = signaling;
  const { append, markRead, drop } = store;
  const [openThread, setOpenThreadState] = useState<string | null>(null);
  const [reveal, setReveal] = useState<{ thread: string; id: string } | null>(null);
  const [lastReceived, setLastReceived] = useState<string | null>(null);
  const [toFor, setToFor] = useState<{ spaceId: string | null; to: string[] }>({ spaceId, to: [] });
  const to = toFor.spaceId === spaceId ? toFor.to : NO_RECIPIENTS;
  const setTo = useCallback((next: string[]): void => setToFor({ spaceId: latest.current.spaceId, to: next }), []);

  const latest = useRef({ userId, displayName, spaceId, enabled, previewKey, previewOnScreen, whispersOnScreen, bumpTaskbar, queueImage });
  latest.current = { userId, displayName, spaceId, enabled, previewKey, previewOnScreen, whispersOnScreen, bumpTaskbar, queueImage };
  const openRef = useRef(openThread);
  openRef.current = openThread;
  const logsRef = useRef(store.logs);
  logsRef.current = store.logs;

  useEffect(() => {
    setOpenThreadState(null);
    setLastReceived(null);
  }, [spaceId, enabled]);

  useEffect(
    () =>
      subscribe((msg) => {
        if (msg.type !== 'whisper') return;
        const now = latest.current;
        if (!now.enabled || !now.spaceId) return;
        const key = threadKey([msg.userId, ...msg.to], now.userId);
        if (threadMembers(key).length === 0) return;
        const spaceId = now.spaceId;
        cipher.receiveWhisper(msg, (body) => {
          const now = latest.current;
          const sender = readPresence().spacePresence.find((p) => p.peer.id === msg.from)?.peer;
          const name = sender?.displayName ?? 'Someone';
          const seen =
            readSetting('chatVisible') &&
            ((now.whispersOnScreen() && openRef.current === key) || (!!now.previewKey && now.previewOnScreen()));
          append(whisperLogKey(key), {
            id: msg.mid,
            userId: msg.userId,
            senderName: name,
            text: body.text,
            at: Date.now(),
            self: false,
            voicePreference: sender?.voicePreference ?? '',
            thread: key,
            ...(body.replyTo ? { replyTo: body.replyTo } : {}),
            ...(body.image ? { image: body.image } : {}),
            ...(now.previewKey ? { shownIn: now.previewKey } : {}),
          }, !seen);
          setLastReceived(key);
          if (body.image) now.queueImage(body.image, msg.userId);
          // Muted keeps the badge and the dot; only what interrupts goes quiet.
          if (readSetting('whisperThreadPrefs')[threadPrefKey(spaceId, key)]?.muted) return;
          playCue('chat-mention');
          if (!document.hasFocus()) {
            now.bumpTaskbar();
            notify('whisper', `${name} whispered you`, body.text || 'Photo');
          }
        });
      }),
    [subscribe, append],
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
      append(whisperLogKey(key), {
        id,
        userId: now.userId,
        senderName: now.displayName,
        text: trimmed,
        at: Date.now(),
        self: true,
        thread: key,
        ...(replyTo ? { replyTo } : {}),
        ...(image ? { image } : {}),
        ...(now.previewKey ? { shownIn: now.previewKey } : {}),
        ...(undelivered.length ? { undelivered } : {}),
      }, false);
    },
    [send, append],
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
    const last = logsRef.current[whisperLogKey(key)]?.messages.at(-1);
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
    deleteThread,
    closeThread,
    markOpenSeen,
  };
}
