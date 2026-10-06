import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChatBody, ChatImageMeta, Peer } from '@chickadee/shared';
import type { ChatMessage } from '../lib/chatTypes';
import { mentionsSelf } from '../lib/chatText';
import { replayToMessage } from '../lib/chatMerge';
import { lineAad, openInOrder, openLine, publishedWhisperKey, sealLine, spaceLineKey } from '../lib/chatCrypto';
import { readSpace } from '../lib/spaceRecord';
import { showToast } from '../lib/toasts';
import type { FloatParticles } from './useFloatParticles';
import type { MessageListener, Signaling } from './useSignaling';
import { useSetting } from './useSetting';
import { SPACE_CHAT_KEY, useChatLog } from './useChatLog';
import { useChatImages, type ChatImages, type OwnChatImage } from './useChatImages';
import { useWhispers, type Whispers } from './useWhispers';
import { mergeChatMessages } from '../lib/chatMerge';
import { previewLog } from '../lib/whisper';
import { playCue } from '../lib/sfx';
import { notify } from '../lib/notify';
import { speakChat } from '../lib/tts';
import { generateBadgeOverlay } from '../lib/trayIcon';
import { onSettingChange, readSetting } from '../lib/settings';
import { readPresence } from '../lib/presence';

interface UseChatArgs {
  signaling: Pick<Signaling, 'subscribe' | 'send' | 'setMirror'>;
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
  /** The owner's Space chat switch: off, a room shows its own channel alone, and Space unread stops counting. */
  spaceChatOff: boolean;
  /** The room's chat feature is off: its log shows no whisper previews. */
  roomChatOff: boolean;
  /** Focus gain clears the taskbar badge, which counts what arrived while the window was elsewhere. */
  windowFocused: boolean;
  /**
   * Spawns a floating particle off a sender's avatar. Owned by
   * `useFloatParticles` (shared with the soundboard), which also handles the
   * minimized-window skip and the room-change clear.
   */
  spawnFloat: FloatParticles['spawn'];
}

/** What the Space key makes of a wire line: its body, or null for a keyless Space, a different key or a box that was altered. */
function openWire(spaceId: string | null, channel: string | null, line: { mid: string; userId: string; box: string }): Promise<ChatBody | null> {
  const spaceKey = readSpace(spaceId)?.spaceKey;
  if (!spaceId || !channel || !spaceKey) return Promise.resolve(null);
  return spaceLineKey(spaceKey, spaceId).then((key) => openLine(key, lineAad(spaceId, channel, line.mid, line.userId), line.box));
}

export type ChatChannel = 'space' | 'room' | 'whispers';

export interface ChannelLog {
  messages: ChatMessage[];
  /** Missed while this channel was not on screen, plus every mention. */
  unread: number;
}

export interface Chat {
  space: ChannelLog;
  room: ChannelLog;
  whispers: Whispers;
  /** The channel on screen: the Space's whenever there is no room. */
  channel: ChatChannel;
  setChannel: (channel: ChatChannel) => void;
  /** Every channel's unread, whispers included, for the title-bar badge. */
  unread: number;
  /** Sends on the channel on screen. */
  sendChat: (text: string, replyTo?: string, image?: ChatImageMeta) => void;
  react: (emoji: string) => void;
  /** Drop one message from this device's view only (no protocol message exists). */
  deleteLocal: (id: string) => void;
  /** Empty both logs and their badges: the stored logs they mirror were just erased. */
  clearView: () => void;
  /** Erase one room's stored log, and the live one too when it is this room. */
  clearRoom: (roomId: string) => void;
  imageStateFor: ChatImages['stateFor'];
  loadImage: ChatImages['loadImage'];
}

/**
 * Chat over the signaling relay: the Space channel (ambient, usable from the
 * lobby) and the room's. Outgoing messages echo optimistically; inbound `chat`
 * events (from `signaling.subscribe`) are appended to their channel's log, and
 * reactions spawn a floating emoji instead of entering one. The server's
 * catch-up replay in a welcome merges silently into the same logs. Every sink of
 * an arrival lives here with the logs: saved history (`useChatLog`), images
 * (`useChatImages`), the cue, both unread badges, the mention toast and read-aloud.
 *
 * Identity is deliberately NOT resolved here: a message stores the sender's
 * `userId` plus a name snapshot, and the panel resolves the live name/color/
 * avatar at render. That way a rename or accent change applies to old messages
 * too, and a persisted log doesn't carry a copy of every sender's avatar.
 */
export function useChat({
  signaling,
  iceServers,
  displayName,
  userId,
  spaceId,
  roomId,
  enabled,
  spaceChatOff,
  roomChatOff,
  windowFocused,
  spawnFloat,
}: UseChatArgs): Chat {
  const { subscribe, send, setMirror } = signaling;

  const [persist] = useSetting('chatHistoryPersist');
  const spaceLog = useChatLog({ spaceId, logKey: spaceId ? SPACE_CHAT_KEY : null, enabled, persist });
  const roomLog = useChatLog({ spaceId, logKey: roomId, enabled, persist });
  const [taskbarUnread, setTaskbarUnread] = useState(0);

  const [picked, setPicked] = useState<ChatChannel>('room');
  const channel: ChatChannel =
    picked === 'whispers' ? 'whispers' : roomId ? (spaceChatOff ? 'room' : picked) : 'space';
  useEffect(() => {
    if (roomId) setPicked('room');
  }, [roomId]);

  // Latest values for the stable inbound handler.
  const nameRef = useRef(displayName);
  nameRef.current = displayName;
  const userIdRef = useRef(userId);
  userIdRef.current = userId;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const roomIdRef = useRef(roomId);
  roomIdRef.current = roomId;
  const spaceIdRef = useRef(spaceId);
  spaceIdRef.current = spaceId;
  // One toast per Space connection, however many lines fail to open.
  const undecryptableShownRef = useRef(false);
  useEffect(() => {
    undecryptableShownRef.current = false;
  }, [spaceId]);
  const reportUndecryptable = useCallback((): void => {
    if (undecryptableShownRef.current) return;
    undecryptableShownRef.current = true;
    showToast(
      readSpace(spaceIdRef.current)?.spaceKey
        ? "Some messages couldn't be decrypted: they were sent with a different invite code."
        : "This Space's chat is encrypted. Ask the Space owner for a new invite code.",
      { ms: 6000 },
    );
  }, []);
  const channelRef = useRef(channel);
  channelRef.current = channel;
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

  const { append: appendSpace, merge: mergeSpace, deleteLocal: deleteSpace, clearView: clearSpace, setUnread: setSpaceUnread } = spaceLog;
  const { append: appendRoom, merge: mergeRoom, deleteLocal: deleteRoom, clearView: clearRoomView, setUnread: setRoomUnread } = roomLog;

  // Built after useChatImages, which needs the whisper logs' own images first.
  const queueImageRef = useRef<ChatImages['queueFromMessage']>(() => {});
  const previewKey = previewLog({ roomId, roomChatOff, spaceChatOff });
  const whispers = useWhispers({
    signaling,
    userId,
    displayName,
    spaceId,
    enabled,
    persist,
    previewKey,
    previewOnScreen: () => channelRef.current === (roomIdRef.current ? 'room' : 'space'),
    whispersOnScreen: () => channelRef.current === 'whispers',
    bumpTaskbar: () => setTaskbarUnread((c) => c + 1),
    onUndecryptable: reportUndecryptable,
    queueImage: (image, fromUserId) => queueImageRef.current(image, fromUserId),
  });
  const { clear: clearWhispers, markOpenSeen } = whispers;

  // Peers see Chat off, or no key, as "cannot be whispered", in the picker and the To row alike. The key is MAC'd under the Space key, so it waits for it.
  const [spaces] = useSetting('spaces');
  const spaceKey = spaces.find((s) => s.id === spaceId)?.spaceKey;
  useEffect(() => {
    setMirror('whisper-state', { off: !enabled, key: '' });
    if (!enabled || !spaceId || !spaceKey || !userId) return;
    let stale = false;
    void publishedWhisperKey(spaceKey, spaceId, userId).then((key) => {
      if (!stale) setMirror('whisper-state', { off: false, key });
    });
    return () => {
      stale = true;
    };
  }, [setMirror, enabled, spaceId, spaceKey, userId]);

  const clearView = useCallback(() => {
    clearSpace();
    clearRoomView();
    clearWhispers();
  }, [clearSpace, clearRoomView, clearWhispers]);
  useEffect(() => onSettingChange('chatHistoryPersist', (on) => { if (!on) clearView(); }), [clearView]);

  // Opening the panel reads what the badge was counting, whoever opens it. So
  // does moving to a channel while it is open.
  const markSeen = useCallback(
    (shown: ChatChannel) => (shown === 'whispers' ? markOpenSeen() : (shown === 'space' ? setSpaceUnread : setRoomUnread)(0)),
    [markOpenSeen, setSpaceUnread, setRoomUnread],
  );
  useEffect(() => onSettingChange('chatVisible', (open) => { if (open) markSeen(channelRef.current); }), [markSeen]);
  useEffect(() => {
    if (readSetting('chatVisible')) markSeen(channel);
  }, [channel, markSeen]);

  const [badgeOn] = useSetting('badgeNotificationsEnabled');
  useEffect(() => {
    if (windowFocused) setTaskbarUnread(0);
  }, [windowFocused]);
  useEffect(() => {
    if (!window.chickadee?.setBadge) return;
    if (badgeOn && taskbarUnread > 0) {
      void window.chickadee.setBadge(taskbarUnread, generateBadgeOverlay(taskbarUnread));
    } else {
      void window.chickadee.setBadge(0, null);
    }
  }, [taskbarUnread, badgeOn]);

  /**
   * The only images this device will serve: ones IT posted that are still in a
   * live buffer. Possessing a hash in the cache is not authorization to hand it
   * out — the cache also holds images pulled from other people, in other rooms
   * and other Spaces. Retracts for free on "Delete for me", a Space switch, chat
   * being turned off, and the MAX_MESSAGES slice. A whisper's image goes only to
   * its thread, unless the same image was also posted openly.
   */
  const ownImages = useMemo(() => {
    const out = new Map<string, OwnChatImage>();
    for (const t of whispers.threads) {
      for (const m of t.messages) if (m.self && m.image) out.set(m.image.hash, { mime: m.image.mime, members: t.members });
    }
    for (const log of [spaceLog.messages, roomLog.messages]) {
      for (const m of log) if (m.self && m.image) out.set(m.image.hash, { mime: m.image.mime });
    }
    return out;
  }, [spaceLog.messages, roomLog.messages, whispers.threads]);
  const [imageMode] = useSetting('chatImageDownload');
  const { queueFromMessage, loadImage, probe, stateFor } = useChatImages({
    send,
    subscribe,
    iceServers,
    enabled,
    mode: imageMode,
    spaceId,
    ownImages,
  });
  queueImageRef.current = queueFromMessage;

  // Probes every image in the logs; `probe` skips hashes it has asked about. This
  // is what resolves a RESTORED message whose bytes are still on disk: restored
  // images are deliberately never auto-pulled, so nothing else would mark them ready.
  useEffect(() => {
    const all = [spaceLog.messages, roomLog.messages, ...whispers.threads.map((t) => t.messages)].flat();
    probe(all.flatMap((m) => (m.image ? [m.image] : [])));
  }, [spaceLog.messages, roomLog.messages, whispers.threads, probe]);

  // Inbound chat / reactions from other peers, and the catch-up replay in a welcome.
  useEffect(() => {
    // Who can be named in a channel: the room's peers, or everyone live in the Space.
    const peersOf = (space: boolean): Peer[] => {
      const { peers, spacePresence } = readPresence();
      return space ? spacePresence.filter((p) => p.leftAt === undefined).map((p) => p.peer) : peers;
    };

    const handle: MessageListener = (msg) => {
      if (msg.type === 'welcome') {
        if (msg.recentSpaceChat) undecryptableShownRef.current = false;
        if (!enabledRef.current) return;
        // Silent: no cue, speech, toast or badge, since none of it is new.
        const now = Date.now();
        const spaceId = spaceIdRef.current;
        const room = roomIdRef.current;
        for (const [replay, space] of [[msg.recentSpaceChat, true], [msg.recentRoomChat, false]] as const) {
          if (!replay) continue;
          openInOrder(Promise.all(replay.map((r) => openWire(spaceId, space ? SPACE_CHAT_KEY : room, r))), (bodies) => {
            // The Space or room moved on while the lines opened.
            if (spaceIdRef.current !== spaceId || (!space && roomIdRef.current !== room)) return;
            if (bodies.includes(null)) reportUndecryptable();
            const names = peersOf(space).map((p) => p.displayName).filter(Boolean);
            const replayed = replay.flatMap((r, i): ChatMessage[] => {
              const body = bodies[i];
              if (!body) return [];
              const m = replayToMessage(r, body, userIdRef.current, now);
              return [!m.self && mentionsSelf(m.text, nameRef.current, names) ? { ...m, mentioned: true } : m];
            });
            (space ? mergeSpace : mergeRoom)(replayed);
            for (const m of replayed) if (m.image && !m.self) queueFromMessage(m.image, m.userId);
          });
        }
        return;
      }
      if (msg.type !== 'chat') return;

      if ('reaction' in msg) {
        // Honor the local "disable reactions" setting — drop incoming floats.
        if (readSetting('reactionsEnabled')) spawnFloat(msg.text, msg.from, 'reaction');
        return;
      }
      // Read through a ref rather than resubscribing: the listener is stable and
      // a re-subscribe mid-room buys nothing.
      if (!enabledRef.current) return;

      const space = msg.scope === 'space';
      const spaceId = spaceIdRef.current;
      const room = roomIdRef.current;
      openInOrder(openWire(spaceId, space ? SPACE_CHAT_KEY : room, msg), (body) => {
        if (!body) {
          reportUndecryptable();
          return;
        }
        // The Space or room moved on while the line opened.
        if (spaceIdRef.current !== spaceId || (!space && roomIdRef.current !== room)) return;
        const peers = peersOf(space);
        const peerNames = peers.map((p) => p.displayName).filter(Boolean);
        const mentioned = mentionsSelf(body.text, nameRef.current, peerNames);
        const inRoom = roomIdRef.current !== null;

        // In a call a Space message must not talk over it, unless it names you.
        if (!(space && inRoom && !mentioned)) playCue(mentioned ? 'chat-mention' : 'chat');

        // The server stamps `userId` from the (identity-bound) connection, so
        // attribution survives a sender's reconnect or departure — the peer
        // lookup is only for the name snapshot.
        const peer = peers.find((p) => p.id === msg.from);
        const { image } = body;
        const message: ChatMessage = {
          id: msg.mid,
          userId: msg.userId,
          senderName: peer?.displayName ?? 'Someone',
          text: body.text,
          at: Date.now(),
          self: false,
          replyTo: body.replyTo,
          mentioned,
          // The sender's synced voice preference, so TTS reads them in their voice.
          voicePreference: peer?.voicePreference ?? '',
          ...(image ? { image } : {}),
        };
        (space ? appendSpace : appendRoom)(message);
        const focused = document.hasFocus();
        if (!focused) setTaskbarUnread((c) => c + 1);
        // A mention counts even with its channel on screen — that's the point of
        // being pinged. Everything else only counts while the channel is hidden.
        const shown = readSetting('chatVisible') && channelRef.current === (space ? 'space' : 'room');
        if (mentioned || !shown) (space ? setSpaceUnread : setRoomUnread)((c) => c + 1);
        // Chat has no OS notification of its own (it would be far too noisy), but
        // being named directly while you're in another window is exactly the case
        // that warrants one.
        if (mentioned && !focused) notify('mention', `${message.senderName} mentioned you`, message.text);
        if (image) queueFromMessage(image, message.userId);
        if (!(space && inRoom)) speakChat(message);
      });
    };
    return subscribe(handle);
  }, [subscribe, spawnFloat, queueFromMessage, reportUndecryptable, appendSpace, appendRoom, mergeSpace, mergeRoom, setSpaceUnread, setRoomUnread]);

  const sendChat = useCallback(
    (text: string, replyTo?: string, image?: ChatImageMeta) => {
      const trimmed = text.trim();
      // An image-only post has no text, so emptiness alone is no longer a drop.
      // Never from the Whispers tab, whose composer sends with `whispers.send`: this would post it openly.
      if ((!trimmed && !image) || channelRef.current === 'whispers') return;
      const space = channelRef.current === 'space';
      const spaceId = spaceIdRef.current;
      const channel = space ? SPACE_CHAT_KEY : roomIdRef.current;
      const spaceKey = readSpace(spaceId)?.spaceKey;
      // The composer is disabled without a key; nothing else can send a line the Space could read.
      if (!spaceId || !channel || !spaceKey) return;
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
      (space ? appendSpace : appendRoom)(message);
      speakChat(message);
      const body: ChatBody = { text: trimmed, ...(replyTo ? { replyTo } : {}), ...(image ? { image } : {}) };
      // Through the inbound chain, so two quick lines leave in the order they were typed.
      openInOrder(
        spaceLineKey(spaceKey, spaceId).then((key) => sealLine(key, lineAad(spaceId, channel, message.id, userIdRef.current), body)),
        (box) => send({ type: 'chat', mid: message.id, box, ...(space ? { scope: 'space' as const } : {}) }),
      );
    },
    [send, appendSpace, appendRoom],
  );

  const react = useCallback(
    (emoji: string) => {
      spawnFloat(emoji, 'self', 'reaction');
      send({ type: 'chat', text: emoji, reaction: true });
    },
    [send, spawnFloat],
  );

  // A preview's id is its whisper's, so deleting one from a room log deletes the whisper.
  const { deleteMessage: deleteWhisper } = whispers;
  const deleteLocal = useCallback(
    (id: string) => {
      if (!deleteWhisper(id)) (channelRef.current === 'space' ? deleteSpace : deleteRoom)(id);
    },
    [deleteSpace, deleteRoom, deleteWhisper],
  );

  // Each log as shown: its own lines, plus the whispers that previewed in it.
  const withPreviews = (log: ChatMessage[], key: string | null): ChatMessage[] => {
    const previews = key ? whispers.threads.flatMap((t) => t.messages.filter((m) => m.shownIn === key)) : [];
    return previews.length ? mergeChatMessages(log, previews) : log;
  };
  const spaceMessages = useMemo(
    () => withPreviews(spaceLog.messages, SPACE_CHAT_KEY),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [spaceLog.messages, whispers.threads],
  );
  const roomMessages = useMemo(
    () => withPreviews(roomLog.messages, roomId),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [roomLog.messages, whispers.threads, roomId],
  );

  // The live buffer has to go too when it is this room: it is still on screen,
  // and its next save would write the erased messages straight back.
  const clearRoom = (id: string): void => {
    if (!spaceId) return;
    if (id === roomId) clearRoomView();
    void window.chickadee?.chatHistory?.clear(spaceId, id);
  };

  return {
    space: { messages: spaceMessages, unread: spaceLog.unread },
    room: { messages: roomMessages, unread: roomLog.unread },
    whispers,
    channel,
    setChannel: setPicked,
    unread: (spaceChatOff ? 0 : spaceLog.unread) + roomLog.unread + whispers.unread,
    sendChat,
    react,
    deleteLocal,
    clearView,
    clearRoom,
    imageStateFor: stateFor,
    loadImage,
  };
}
