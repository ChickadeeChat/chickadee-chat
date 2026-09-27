import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { sanitizeChatImage, type ChatImageMeta, type ChatImageMime } from '@chickadee/shared';
import { MAX_MESSAGES, type ChatMessage } from '../lib/chatTypes';
import { mentionsSelf } from '../lib/chatText';
import type { FloatParticles } from './useFloatParticles';
import type { MessageListener, Signaling } from './useSignaling';
import { useSetting } from './useSetting';
import { useChatPersistence } from './useChatPersistence';
import { useChatImages, type ChatImages } from './useChatImages';
import { playCue } from '../lib/sfx';
import { store } from '../lib/settings';
import { readPresence } from '../lib/presence';

interface UseRoomChatArgs {
  signaling: Pick<Signaling, 'subscribe' | 'send'>;
  iceServers: RTCIceServer[];
  displayName: string;
  /** Local user's stable identity — the key every message is attributed by. */
  userId: string;
  spaceId: string | null;
  roomId: string | null;
  /**
   * Master chat switch. Off drops inbound messages here rather than at each
   * sink, so the log, the unread badges, the cue, the mention notification and
   * read-aloud all go quiet from one gate. Reactions are deliberately outside
   * it — they share the wire message but are their own feature.
   */
  enabled: boolean;
  /**
   * Spawns a floating particle off a sender's avatar. Owned by
   * `useFloatParticles` (shared with the soundboard), which also handles the
   * minimized-window skip and the room-change clear.
   */
  spawnFloat: FloatParticles['spawn'];
  onNewMessage?: (msg: ChatMessage) => void;
  onSelfMessage?: (msg: ChatMessage) => void;
}

export interface RoomChat {
  messages: ChatMessage[];
  sendChat: (text: string, replyTo?: string, image?: ChatImageMeta) => void;
  react: (emoji: string) => void;
  /** Drop one message from this device's view only (no protocol message exists). */
  deleteLocal: (id: string) => void;
  /** Empty the buffer: the stored log it mirrors was just erased. */
  clear: () => void;
  imageStateFor: ChatImages['stateFor'];
  loadImage: ChatImages['loadImage'];
}

/**
 * Room chat over the signaling relay. Outgoing messages echo optimistically;
 * inbound `chat` events (from `signaling.subscribe`) are appended, and reactions
 * spawn a floating emoji instead of entering the log. The log's saved history
 * (`useChatPersistence`) and its images (`useChatImages`) live here with it.
 *
 * Identity is deliberately NOT resolved here: a message stores the sender's
 * `userId` plus a name snapshot, and the panel resolves the live name/color/
 * avatar at render. That way a rename or accent change applies to old messages
 * too, and a persisted log doesn't carry a copy of every sender's avatar.
 */
export function useRoomChat({
  signaling,
  iceServers,
  displayName,
  userId,
  spaceId,
  roomId,
  enabled,
  spawnFloat,
  onNewMessage,
  onSelfMessage,
}: UseRoomChatArgs): RoomChat {
  const { subscribe, send } = signaling;

  const [messages, setMessages] = useState<ChatMessage[]>([]);

  // Latest values for the stable inbound handler.
  const nameRef = useRef(displayName);
  nameRef.current = displayName;
  const userIdRef = useRef(userId);
  userIdRef.current = userId;
  const onNewMessageRef = useRef(onNewMessage);
  onNewMessageRef.current = onNewMessage;
  const onSelfMessageRef = useRef(onSelfMessage);
  onSelfMessageRef.current = onSelfMessage;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  /**
   * Mint an id for one of our own messages, so the optimistic echo and the wire
   * copy agree on it.
   *
   * A RANDOM id, not a per-session counter: a counter restarts at 0 on every app
   * launch while restored history still holds ids from previous launches, so the
   * first message of a session collided with the first message of an earlier one.
   * That silently pointed replies at the wrong message, duplicated React keys,
   * and made "Delete for me" remove two messages.
   */
  const nextSelfId = (): string =>
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `${userIdRef.current}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

  // Swap the log when the room changes, and empty it when chat is switched off —
  // a log left in memory would come back the moment it's switched on again.
  // Persistence (which restores the room's history via `restore`) layers on top.
  useEffect(() => {
    setMessages([]);
  }, [roomId, enabled]);

  const restore = useCallback((saved: ChatMessage[]) => {
    setMessages((live) => {
      // Drop any duplicate id, keeping the first. Ids are unique by construction
      // now, but a log written before that fix can still hold collisions — and a
      // duplicate id here means duplicate React keys and a reply resolving to the
      // wrong message.
      const seen = new Set<string>();
      return [...saved, ...live].filter((m) => !seen.has(m.id) && seen.add(m.id) !== undefined).slice(-MAX_MESSAGES);
    });
  }, []);

  const clear = useCallback(() => setMessages([]), []);

  const [persist] = useSetting('chatHistoryPersist');
  useChatPersistence({ spaceId, roomId, messages, enabled: persist && enabled, restore });

  /**
   * The only images this device will serve: ones IT posted that are still in the
   * live buffer. Possessing a hash in the cache is not authorization to hand it
   * out — the cache also holds images pulled from other people, in other rooms
   * and other Spaces. Retracts for free on "Delete for me", a room or Space
   * switch, chat being turned off, and the MAX_MESSAGES slice.
   */
  const ownImages = useMemo(() => {
    const out = new Map<string, ChatImageMime>();
    for (const m of messages) if (m.self && m.image) out.set(m.image.hash, m.image.mime);
    return out;
  }, [messages]);
  const [imageMode] = useSetting('chatImageDownload');
  const { queueFromMessage, loadImage, probe, stateFor } = useChatImages({
    send,
    subscribe,
    iceServers,
    enabled,
    mode: imageMode,
    roomId,
    ownImages,
  });

  // Probes every image in the log; `probe` skips hashes it has asked about. This
  // is what resolves a RESTORED message whose bytes are still on disk: restored
  // images are deliberately never auto-pulled, so nothing else would mark them ready.
  useEffect(() => {
    probe(messages.flatMap((m) => (m.image ? [m.image] : [])));
  }, [messages, probe]);

  // Inbound chat / reactions from other peers.
  useEffect(() => {
    const handle: MessageListener = (msg) => {
      if (msg.type !== 'chat') return;

      if (msg.reaction) {
        // Honor the local "disable reactions" setting — drop incoming floats.
        if (store.getReactionsEnabled()) spawnFloat(msg.text, msg.from, 'reaction');
        return;
      }
      // Read through a ref rather than resubscribing: the listener is stable and
      // a re-subscribe mid-room buys nothing.
      if (!enabledRef.current) return;

      const { peers } = readPresence();
      const peerNames = peers.map((p) => p.displayName).filter(Boolean);
      const mentioned = mentionsSelf(msg.text, nameRef.current, peerNames);

      playCue(mentioned ? 'chat-mention' : 'chat');

      // The server stamps `userId` from the (identity-bound) connection, so
      // attribution survives a sender's reconnect or departure — the peer
      // lookup is only for the name snapshot.
      const peer = peers.find((p) => p.id === msg.from);
      // Re-sanitized rather than trusted: a Space may point at ANY signaling
      // server, so "the server validated it" is not an invariant here — and this
      // metadata sizes a layout box and names a cache file.
      const image = sanitizeChatImage(msg.image);
      const message: ChatMessage = {
        id: msg.mid,
        userId: msg.userId,
        senderName: peer?.displayName ?? 'Someone',
        text: msg.text,
        at: Date.now(),
        self: false,
        replyTo: msg.replyTo,
        mentioned,
        // The sender's synced voice preference, so TTS reads them in their voice.
        voicePreference: peer?.voicePreference ?? '',
        ...(image ? { image } : {}),
      };
      setMessages((m) => [...m, message].slice(-MAX_MESSAGES));
      if (image) queueFromMessage(image, message.userId);
      onNewMessageRef.current?.(message);
    };
    return subscribe(handle);
  }, [subscribe, spawnFloat, queueFromMessage]);

  const sendChat = useCallback(
    (text: string, replyTo?: string, image?: ChatImageMeta) => {
      const trimmed = text.trim();
      // An image-only post has no text, so emptiness alone is no longer a drop.
      if (!trimmed && !image) return;
      const message: ChatMessage = {
        id: nextSelfId(),
        userId: userIdRef.current,
        senderName: nameRef.current,
        text: trimmed,
        at: Date.now(),
        self: true,
        replyTo,
        ...(image ? { image } : {}),
      };
      setMessages((m) => [...m, message].slice(-MAX_MESSAGES));
      onSelfMessageRef.current?.(message);
      send({ type: 'chat', text: trimmed, mid: message.id, replyTo, ...(image ? { image } : {}) });
    },
    [send],
  );

  const react = useCallback(
    (emoji: string) => {
      spawnFloat(emoji, 'self', 'reaction');
      send({ type: 'chat', text: emoji, reaction: true });
    },
    [send, spawnFloat],
  );

  const deleteLocal = useCallback((id: string) => {
    setMessages((m) => m.filter((msg) => msg.id !== id));
  }, []);

  return { messages, sendChat, react, deleteLocal, clear, imageStateFor: stateFor, loadImage };
}
