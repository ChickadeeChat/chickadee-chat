import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChatBody, ChatImageMeta, PersistedSettings, ServerMessage } from '@chickadee/shared';
import { MAX_MESSAGES, type ChatMessage } from '../lib/chatTypes';
import { mergeChatMessages } from '../lib/chatMerge';
import { openInOrder, openWhisper, sealWhisper, verifiedWhisperKey, whisperAad, type WhisperPeer } from '../lib/chatCrypto';
import { notify } from '../lib/notify';
import { readPresence } from '../lib/presence';
import { readSetting, writeSetting } from '../lib/settings';
import { playCue } from '../lib/sfx';
import { readSpace } from '../lib/spaceRecord';
import { threadKey, threadMembers, threadPrefKey, undeliveredTo, whisperLogKey } from '../lib/whisper';
import { SAVE_WINDOW_MS, toStored } from './useChatPersistence';
import type { Signaling } from './useSignaling';

export interface WhisperThread {
  key: string;
  members: string[];
  messages: ChatMessage[];
  unread: number;
}

export interface Whispers {
  /** Newest activity first. */
  threads: WhisperThread[];
  unread: number;
  /** The thread the Whispers tab shows, or null for its list. */
  openThread: string | null;
  setOpenThread: (key: string | null) => void;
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
  /** Drops one whisper on this device; false when no thread holds it. */
  deleteMessage: (id: string) => boolean;
  /** The open thread is on screen: whatever it counted is read. */
  markOpenSeen: () => void;
  clear: () => void;
}

interface UseWhispersArgs {
  signaling: Pick<Signaling, 'subscribe' | 'send'>;
  userId: string;
  displayName: string;
  spaceId: string | null;
  enabled: boolean;
  persist: boolean;
  /** The log a whisper previews in right now (`previewLog`), or null. */
  previewKey: string | null;
  /** Whether that preview log is the channel on screen in an open panel. */
  previewOnScreen: () => boolean;
  /** Whether the Whispers tab is on screen in an open panel. */
  whispersOnScreen: () => boolean;
  bumpTaskbar: () => void;
  /** A whisper arrived that this device cannot open. */
  onUndecryptable: () => void;
  queueImage: (image: ChatImageMeta, fromUserId: string) => void;
}

type Whisper = Extract<ServerMessage, { type: 'whisper' }>;

const NO_RECIPIENTS: string[] = [];

/** The body of a whisper: null unless the sender's published key verifies and a key was wrapped for this session. */
async function openIncoming(msg: Whisper, spaceId: string): Promise<ChatBody | null> {
  const spaceKey = readSpace(spaceId)?.spaceKey;
  const { spacePresence, selfId } = readPresence();
  const published = spacePresence.find((p) => p.peer.id === msg.from)?.peer.whisperKey;
  if (!spaceKey || !published || !selfId) return null;
  const key = await verifiedWhisperKey(spaceKey, spaceId, msg.userId, published);
  return key && openWhisper(spaceId, msg.mid, whisperAad(spaceId, msg.mid, msg.userId, msg.to), msg.box, msg.keys, selfId, { key, published });
}

/** Mute, name or close a thread on this device; null forgets it. */
export function patchThreadPref(spaceId: string, key: string, patch: PersistedSettings['whisperThreadPrefs'][string] | null): void {
  const prefs = { ...readSetting('whisperThreadPrefs') };
  const id = threadPrefKey(spaceId, key);
  if (patch) prefs[id] = { ...prefs[id], ...patch };
  else delete prefs[id];
  writeSetting('whisperThreadPrefs', prefs);
}

/**
 * Whisper threads for the live Space: one log per set of people, each saved to
 * chat history under its own key, and the inbound `whisper` with every sink chat
 * has but read-aloud, which would play a secret through the speakers.
 */
export function useWhispers({
  signaling,
  userId,
  displayName,
  spaceId,
  enabled,
  persist,
  previewKey,
  previewOnScreen,
  whispersOnScreen,
  bumpTaskbar,
  onUndecryptable,
  queueImage,
}: UseWhispersArgs): Whispers {
  const { subscribe, send } = signaling;
  const [logs, setLogs] = useState<Record<string, ChatMessage[]>>({});
  const [unread, setUnread] = useState<Record<string, number>>({});
  const [openThread, setOpenThreadState] = useState<string | null>(null);
  const [lastReceived, setLastReceived] = useState<string | null>(null);
  const [toFor, setToFor] = useState<{ spaceId: string | null; to: string[] }>({ spaceId, to: [] });
  const to = toFor.spaceId === spaceId ? toFor.to : NO_RECIPIENTS;
  const setTo = useCallback((next: string[]): void => setToFor({ spaceId: latest.current.spaceId, to: next }), []);

  const latest = useRef({ userId, displayName, spaceId, enabled, persist, previewKey, previewOnScreen, whispersOnScreen, bumpTaskbar, onUndecryptable, queueImage });
  latest.current = { userId, displayName, spaceId, enabled, persist, previewKey, previewOnScreen, whispersOnScreen, bumpTaskbar, onUndecryptable, queueImage };
  const openRef = useRef(openThread);
  openRef.current = openThread;
  const logsRef = useRef(logs);
  logsRef.current = logs;

  // A save REPLACES a thread's log, so nothing is written until the Space's saved threads are back.
  const loadedRef = useRef<string | null>(null);
  const dirtyRef = useRef(new Set<string>());
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flush = useCallback((): void => {
    if (timerRef.current !== null) clearTimeout(timerRef.current);
    timerRef.current = null;
    const space = loadedRef.current;
    const dirty = [...dirtyRef.current];
    dirtyRef.current.clear();
    if (!space || !latest.current.persist || !latest.current.enabled) return;
    for (const key of dirty) {
      window.chickadee?.chatHistory?.save(space, whisperLogKey(key), (logsRef.current[key] ?? []).map(toStored));
    }
  }, []);

  const scheduleSave = useCallback(
    (key: string): void => {
      dirtyRef.current.add(key);
      if (loadedRef.current) timerRef.current ??= setTimeout(flush, SAVE_WINDOW_MS);
    },
    [flush],
  );

  const append = useCallback(
    (key: string, message: ChatMessage): void => {
      setLogs((all) => ({ ...all, [key]: [...(all[key] ?? []), message].slice(-MAX_MESSAGES) }));
      scheduleSave(key);
    },
    [scheduleSave],
  );

  useEffect(() => {
    setLogs({});
    setUnread({});
    setOpenThreadState(null);
    setLastReceived(null);
    dirtyRef.current.clear();
    loadedRef.current = null;
    if (!enabled || !persist || !spaceId) return;
    let cancelled = false;
    void window.chickadee?.chatHistory
      ?.loadWhispers(spaceId)
      .then((saved) => {
        if (cancelled) return;
        setLogs((live) => {
          const out = { ...live };
          for (const [key, messages] of Object.entries(saved)) out[key] = mergeChatMessages(out[key] ?? [], messages);
          return out;
        });
        loadedRef.current = spaceId;
        if (dirtyRef.current.size > 0) timerRef.current ??= setTimeout(flush, SAVE_WINDOW_MS);
      })
      .catch(() => {
        // No restore means no saving either: never write over a log that could not be read.
      });
    return () => {
      cancelled = true;
      flush();
    };
  }, [spaceId, enabled, persist, flush]);

  useEffect(
    () =>
      subscribe((msg) => {
        if (msg.type !== 'whisper') return;
        const now = latest.current;
        if (!now.enabled || !now.spaceId) return;
        const key = threadKey([msg.userId, ...msg.to], now.userId);
        if (threadMembers(key).length === 0) return;
        const spaceId = now.spaceId;
        openInOrder(openIncoming(msg, spaceId), (body) => {
          const now = latest.current;
          if (!body) {
            now.onUndecryptable();
            return;
          }
          // The Space moved on while it opened.
          if (now.spaceId !== spaceId) return;
          const sender = readPresence().spacePresence.find((p) => p.peer.id === msg.from)?.peer;
          const name = sender?.displayName ?? 'Someone';
          append(key, {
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
          });
          setLastReceived(key);
          const seen =
            readSetting('chatVisible') &&
            ((now.whispersOnScreen() && openRef.current === key) || (!!now.previewKey && now.previewOnScreen()));
          if (!seen) setUnread((u) => ({ ...u, [key]: (u[key] ?? 0) + 1 }));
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
      const { spacePresence } = readPresence();
      const undelivered = undeliveredTo(to, spacePresence);
      const spaceId = now.spaceId;
      const spaceKey = readSpace(spaceId)?.spaceKey;
      if (to.length === 0 || undelivered.length === to.length || !spaceId || !spaceKey) return;
      const id = crypto.randomUUID();
      append(key, {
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
      });
      // Every member, reachable or not: `to` is how each receiver knows the thread. A key that
      // does not verify is skipped, which only a server swapping it could cause.
      const body: ChatBody = { text: trimmed, ...(replyTo ? { replyTo } : {}), ...(image ? { image } : {}) };
      const reachable = spacePresence.filter((p) => p.leftAt === undefined && !p.peer.whispersOff && to.includes(p.peer.userId));
      openInOrder(
        (async () => {
          const recipients: (WhisperPeer & { sessionId: string })[] = [];
          for (const { peer } of reachable) {
            const verified = await verifiedWhisperKey(spaceKey, spaceId, peer.userId, peer.whisperKey);
            if (verified) recipients.push({ sessionId: peer.id, key: verified, published: peer.whisperKey });
          }
          return recipients.length ? sealWhisper(spaceId, id, whisperAad(spaceId, id, now.userId, to), body, recipients) : null;
        })(),
        (sealed) => {
          if (sealed) send({ type: 'whisper', to, mid: id, ...sealed });
        },
      );
    },
    [send, append],
  );

  const setOpenThread = useCallback((key: string | null): void => {
    setOpenThreadState(key);
    if (!key) return;
    setUnread((u) => (u[key] ? { ...u, [key]: 0 } : u));
    const { spaceId } = latest.current;
    if (spaceId && readSetting('whisperThreadPrefs')[threadPrefKey(spaceId, key)]?.closedAt) patchThreadPref(spaceId, key, { closedAt: undefined });
  }, []);

  const closeThread = useCallback((key: string): void => {
    const last = logsRef.current[key]?.at(-1);
    const { spaceId } = latest.current;
    if (!last || !spaceId) return;
    patchThreadPref(spaceId, key, { closedAt: last.at });
    setUnread((u) => (u[key] ? { ...u, [key]: 0 } : u));
  }, []);

  const markOpenSeen = useCallback((): void => {
    const key = openRef.current;
    if (key) setUnread((u) => (u[key] ? { ...u, [key]: 0 } : u));
  }, []);

  const deleteThread = useCallback(
    (key: string): void => {
      setLogs((all) => {
        const { [key]: _gone, ...rest } = all;
        return rest;
      });
      setUnread((u) => ({ ...u, [key]: 0 }));
      setOpenThreadState((open) => (open === key ? null : open));
      scheduleSave(key);
      if (latest.current.spaceId) patchThreadPref(latest.current.spaceId, key, null);
    },
    [scheduleSave],
  );

  const deleteMessage = useCallback(
    (id: string): boolean => {
      const key = Object.keys(logsRef.current).find((k) => logsRef.current[k]!.some((m) => m.id === id));
      if (!key) return false;
      setLogs((all) => ({ ...all, [key]: (all[key] ?? []).filter((m) => m.id !== id) }));
      scheduleSave(key);
      return true;
    },
    [scheduleSave],
  );

  const clear = useCallback((): void => {
    setLogs({});
    setUnread({});
    dirtyRef.current.clear();
  }, []);

  const threads = useMemo(
    () =>
      Object.entries(logs)
        .filter(([, messages]) => messages.length > 0)
        .map(([key, messages]) => ({ key, members: threadMembers(key), messages, unread: unread[key] ?? 0 }))
        .sort((a, b) => b.messages.at(-1)!.at - a.messages.at(-1)!.at),
    [logs, unread],
  );
  const total = useMemo(() => Object.values(unread).reduce((n, c) => n + c, 0), [unread]);

  return {
    threads,
    unread: total,
    openThread,
    setOpenThread,
    lastReceived,
    to,
    setTo,
    send: sendWhisper,
    deleteThread,
    closeThread,
    deleteMessage,
    markOpenSeen,
    clear,
  };
}
