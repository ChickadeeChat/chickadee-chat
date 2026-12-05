import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { CHAT_MAX_LEN, CHAT_REPLAY_MAX, ROLL_POLICY, WHISPER_LOG_PREFIX, isFreshJoinWelcome, takeToken, type ChatBody, type ChatImageMeta, type DiceSpec, type RateState } from '@chickadee/shared';
import type { SeenPeer } from '../lib/peerBoxes';
import { SPACE_CHAT_KEY, type ChatChannel, type ChatMessage } from '../lib/chatTypes';
import { arrivalOf, chatToastId, chatToastOf, isStaleLine, ownMessage, replayOf, rollArrival, type Arrival, type Scene } from '../lib/chatArrival';
import { receiveLine, receiveReaction, receiveReplay, receiveRoll, resetUndecryptable, sendLine, sendReaction, sendRoll, useWhisperKeyMirror } from '../lib/spaceCipher';
import { spawn } from '../lib/floatParticles';
import type { MessageListener, Signaling } from './useSignaling';
import { useSetting } from './useSetting';
import { useChatLogs } from './useChatLogs';
import { useChatImages, type ChatImages, type OwnChatImage } from './useChatImages';
import { useWhispers, type Whispers } from './useWhispers';
import { EMPTY_LOG, isWhisperKey, mergeChatMessages, reviseBody } from '../lib/chatLog';
import { previewLog, threadMembers, whisperLogKey } from '../lib/whisper';
import { playCue } from '../lib/sfx';
import { notify } from '../lib/notify';
import { speakChat } from '../lib/tts';
import { enqueueVoiced, voiceable } from '../lib/voiceOut';
import { generateBadgeOverlay } from '../lib/trayIcon';
import { onSettingChange, readSetting } from '../lib/settings';
import { isPanelShown, showPanel, subscribePanelLayout } from '../lib/panelLayout';
import { showToast } from '../lib/toasts';
import { usePanelLayout } from './usePanelLayout';
import { readPresence } from '../lib/presence';
import { REACT_COOLDOWN_MS } from '../lib/reactions';
import { useRoomFeatureOff } from '../lib/roomFeatures';
import { publishLiveChat } from '../lib/liveChat';

export interface UseChatArgs {
  signaling: Pick<Signaling, 'subscribe' | 'send' | 'setMirror'>;
  iceServers: RTCIceServer[];
  displayName: string;
  /** Local user's stable identity: the key every message is attributed by. */
  userId: string;
  spaceId: string | null;
  roomId: string | null;
  /**
   * Master chat switch. Off drops inbound messages here rather than at each
   * sink, so the log, the unread badges, the cue, the mention notification and
   * read-aloud all go quiet from one gate. Reactions are deliberately outside
   * it: they share the wire message but are their own feature.
   */
  enabled: boolean;
  /** The owner's Space chat switch: off, a room shows its own channel alone, and Space unread stops counting. */
  spaceChatOff: boolean;
  /** Focus gain clears the taskbar badge, which counts what arrived while the window was elsewhere. */
  windowFocused: boolean;
}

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
  /** Shows a whisper thread on the Whispers tab; `revealId` is a message in it to scroll to. */
  openThread: (key: string, revealId?: string) => void;
  /** A line of the shown log to scroll to and flash: a whisper search hit, or the line a mention toast's click opened. */
  revealId: string | null;
  /** Id of the shown log's first line that arrived since it was last looked at, where the "New" divider sits. */
  newFrom: string | null;
  /** Id of the shown log's line a full replay did not reach back to, where "Earlier messages missed" sits. */
  gapBefore: string | null;
  /** Every channel's unread, whispers included, for the title-bar badge. */
  unread: number;
  /** Sends on the channel on screen. */
  sendChat: (channel: 'space' | 'room', text: string, replyTo?: string, image?: ChatImageMeta) => void;
  react: (emoji: string) => void;
  /** Seals a roll for the server to add its nonce to; false, sending nothing, when the client bucket is empty or the roll cannot be sealed. It comes back as an ordinary message. */
  roll: (spec: DiceSpec, where: { channel: 'space' | 'room' } | { to: string[] }, replyTo?: string) => boolean;
  /** Edit one of our own lines on `channel` for everyone; null text deletes it for everyone. */
  revise: (channel: 'space' | 'room', msg: ChatMessage, text: string | null) => void;
  /** Drop one message from this device's view only. */
  deleteLocal: (id: string) => void;
  /** Empty both logs and their badges: the stored logs they mirror were just erased. */
  clearView: () => void;
  /** Erase one log (Space, room or whisper thread), live and saved. */
  clearLog: (key: string) => void;
  imageStateFor: ChatImages['stateFor'];
  loadImage: ChatImages['loadImage'];
}

/** Who can be named in a channel: the room's peers, or everyone live in the Space. */
function peersOf(space: boolean): SeenPeer[] {
  const { peers, spacePresence } = readPresence();
  return space ? spacePresence.filter((p) => p.leftAt === undefined).map((p) => p.peer) : peers;
}

/**
 * Chat over the signaling relay: the Space channel (ambient, usable from the
 * lobby) and the room's. Outgoing messages echo optimistically; inbound `chat`
 * events (from `signaling.subscribe`) are appended to their channel's log, and
 * reactions spawn a floating emoji instead of entering one. The server's
 * catch-up replay in a welcome merges silently into the same logs. `arrivalOf`
 * (lib/chatArrival.ts) decides an arrival's message, cue, unread, taskbar bump,
 * toast and read-aloud; `land` here only applies it to the logs (`useChatLogs`),
 * images (`useChatImages`) and those sinks.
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
  windowFocused,
}: UseChatArgs): Chat {
  const { subscribe, send, setMirror } = signaling;
  const roomChatOff = useRoomFeatureOff('chat');

  const [persist] = useSetting('chatHistoryPersist');
  const [persistWhispers] = useSetting('whisperHistoryPersist');
  const store = useChatLogs({ spaceId, roomId, enabled, persist, persistWhispers });
  const spaceLog = store.logs[SPACE_CHAT_KEY] ?? EMPTY_LOG;
  const roomLog = roomId ? (store.logs[roomId] ?? EMPTY_LOG) : EMPTY_LOG;
  const [taskbarUnread, setTaskbarUnread] = useState(0);
  const [whispersOn] = useSetting('whispersEnabled');
  const [previewsOn] = useSetting('whisperPreviews');
  const whispersEnabled = enabled && whispersOn;
  const showPreviews = whispersEnabled && previewsOn;

  const [picked, setPicked] = useState<ChatChannel>('room');
  const channel: ChatChannel =
    picked === 'whispers' && whispersEnabled
      ? 'whispers'
      : roomId
        ? spaceChatOff || picked === 'whispers' ? 'room' : picked
        : 'space';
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
  const channelRef = useRef(channel);
  channelRef.current = channel;

  const { append, merge, revise: reviseLog, markRead, deleteMessage, clear, enterSeen, leaveSeen } = store;

  const previewKey = showPreviews ? previewLog({ roomId, roomChatOff, spaceChatOff }) : null;
  /**
   * The only images this device will serve: ones IT posted that are still in a
   * live buffer. Possessing a hash in the cache is not authorization to hand it
   * out: the cache also holds images pulled from other people, in other rooms
   * and other Spaces. Retracts for free on "Delete for me", a Space switch, chat
   * being turned off, and the MAX_MESSAGES slice. A whisper's image goes only to
   * its thread, unless the same image was also posted openly.
   */
  const ownImages = useMemo(() => {
    const out = new Map<string, OwnChatImage>();
    for (const t of store.threads) {
      for (const m of t.messages) if (m.self && m.image) out.set(m.image.hash, { mime: m.image.mime, members: t.members });
    }
    for (const log of [spaceLog.messages, roomLog.messages]) {
      for (const m of log) if (m.self && m.image) out.set(m.image.hash, { mime: m.image.mime });
    }
    return out;
  }, [spaceLog.messages, roomLog.messages, store.threads]);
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

  // The one place a decided arrival (`arrivalOf`) takes effect.
  const land = useCallback(
    (key: string, a: Arrival): void => {
      append(key, a.message, a.countUnread);
      if (a.cue) playCue(a.cue);
      if (a.taskbar) setTaskbarUnread((c) => c + 1);
      if (a.notify) {
        const { kind, title, body } = a.notify;
        const space = spaceIdRef.current ?? '';
        notify(kind, title, body, kind === 'whisper' ? { id: chatToastId(space, key), reply: 'Reply' } : { id: chatToastId(space, key, a.message.id) });
      }
      if (a.message.image) queueFromMessage(a.message.image, a.message.userId);
      if (a.speak) speakChat(a.message, a.mentioned);
    },
    [append, queueFromMessage],
  );
  const sceneOf = useCallback(
    (space: boolean): Scene => ({
      now: Date.now(),
      selfName: nameRef.current,
      peers: peersOf(space),
      channel: channelRef.current,
      chatVisible: isPanelShown('chat'),
      focused: document.hasFocus(),
      inRoom: roomIdRef.current !== null,
      spaceCueInCall: readSetting('spaceChatInCall') === 'all',
      taskbarPingsOnly: readSetting('taskbarBadge') === 'pings',
    }),
    [],
  );
  const whispers = useWhispers({
    signaling,
    userId,
    displayName,
    spaceId,
    enabled: whispersEnabled,
    store,
    previewKey,
    scene: () => sceneOf(true),
    land,
  });
  const { markOpenSeen, setOpenThread, send: sendWhisper } = whispers;

  // A log is seen while it is on screen and the window is focused (a whisper home with no thread open shows none), which withdraws a thread's toast.
  const chatShown = usePanelLayout(() => isPanelShown('chat'));
  const shownKey = channel === 'space' ? SPACE_CHAT_KEY : channel === 'room' ? roomId : whispers.openThread ? whisperLogKey(whispers.openThread) : null;
  const seenKey = chatShown && windowFocused ? shownKey : null;
  const seenKeyRef = useRef<string | null>(null);
  // spaceId: the Space log's key survives a Space switch, whose reset forgets the stamp.
  useEffect(() => {
    if (seenKeyRef.current) leaveSeen(seenKeyRef.current);
    seenKeyRef.current = seenKey;
    if (seenKey) enterSeen(seenKey);
    if (seenKey && spaceId && isWhisperKey(seenKey)) window.chickadee?.notifications.close(chatToastId(spaceId, seenKey));
  }, [seenKey, spaceId, enterSeen, leaveSeen]);
  const [reveal, setReveal] = useState<{ key: string; id: string } | null>(null);
  // Leaving the log drops its reveal, so a return does not replay it.
  useEffect(() => {
    setReveal((r) => (r && r.key !== shownKey ? null : r));
  }, [shownKey]);
  const openThread = useCallback(
    (key: string, revealId?: string): void => {
      setPicked('whispers');
      setOpenThread(key);
      setReveal(revealId ? { key: whisperLogKey(key), id: revealId } : null);
    },
    [setOpenThread],
  );
  // A chat toast acts only while its Space is open: a click opens its log (a mention's line flashes), a reply answers its thread.
  useEffect(
    () =>
      window.chickadee?.notifications.onAction((id, action) => {
        const toast = chatToastOf(id);
        if (!toast || typeof action === 'number') return;
        if (toast.spaceId !== spaceIdRef.current) {
          if (action !== 'click') showToast("Reply not sent: that Space isn't open.");
          return;
        }
        const { logKey, mid } = toast;
        if (isWhisperKey(logKey)) {
          const thread = logKey.slice(WHISPER_LOG_PREFIX.length);
          if (action === 'click') {
            showPanel('chat');
            openThread(thread);
          } else {
            sendWhisper(threadMembers(thread), action.reply.slice(0, CHAT_MAX_LEN));
            markRead(logKey);
          }
          return;
        }
        if (action !== 'click' || !mid || (logKey !== SPACE_CHAT_KEY && logKey !== roomIdRef.current)) return;
        showPanel('chat');
        setPicked(logKey === SPACE_CHAT_KEY ? 'space' : 'room');
        setReveal({ key: logKey, id: mid });
      }),
    [openThread, sendWhisper, markRead],
  );

  useWhisperKeyMirror(setMirror, whispersEnabled);

  const clearView = useCallback(() => clear(), [clear]);
  useEffect(() => onSettingChange('chatHistoryPersist', (on) => { if (!on) clearView(); }), [clearView]);
  useEffect(() => onSettingChange('whisperHistoryPersist', (on) => { if (!on) clear(isWhisperKey); }), [clear]);

  // Opening the panel reads what the badge was counting, whoever opens it. So
  // does moving to a channel while it is open.
  const markSeen = useCallback(
    (shown: ChatChannel) => {
      if (shown === 'whispers') return markOpenSeen();
      const key = shown === 'space' ? SPACE_CHAT_KEY : roomIdRef.current;
      if (key) markRead(key);
    },
    [markOpenSeen, markRead],
  );
  useEffect(() => {
    // Listeners fire on every drag frame, so only the false-to-true edge acts.
    let was = isPanelShown('chat');
    return subscribePanelLayout(() => {
      const now = isPanelShown('chat');
      if (now && !was) markSeen(channelRef.current);
      was = now;
    });
  }, [markSeen]);
  useEffect(() => {
    if (isPanelShown('chat')) markSeen(channel);
  }, [channel, markSeen]);

  const badgeOn = useSetting('taskbarBadge')[0] !== 'off';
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

  // Probes every image in the logs; `probe` skips hashes it has asked about. This
  // is what resolves a RESTORED message whose bytes are still on disk: restored
  // images are deliberately never auto-pulled, so nothing else would mark them ready.
  useEffect(() => {
    const all = [spaceLog.messages, roomLog.messages, ...store.threads.map((t) => t.messages)].flat();
    probe(all.flatMap((m) => (m.image ? [m.image] : [])));
  }, [spaceLog.messages, roomLog.messages, store.threads, probe]);

  // Inbound chat / reactions from other peers, and the catch-up replay in a welcome.
  useEffect(() => {
    const handle: MessageListener = (msg) => {
      if (msg.type === 'welcome') {
        if (isFreshJoinWelcome(msg)) resetUndecryptable();
        if (!enabledRef.current) return;
        // Silent: no cue, speech, toast or badge, since none of it is new.
        const now = Date.now();
        for (const [entries, space] of [[msg.recentSpaceChat, true], [msg.recentRoomChat, false]] as const) {
          if (!entries) continue;
          receiveReplay(entries, space ? 'space' : 'room', (bodies, names) => {
            const replayed = entries.flatMap((r, i): ChatMessage[] => {
              const body = bodies[i];
              return body && !isStaleLine(body, now - r.ago) ? [replayOf(r, body, names[i]!, userIdRef.current, now)] : [];
            });
            const key = space ? SPACE_CHAT_KEY : roomIdRef.current;
            if (key) merge(key, replayed, entries.length >= CHAT_REPLAY_MAX);
            for (const m of replayed) if (m.image && !m.self) queueFromMessage(m.image, m.userId);
          });
        }
        return;
      }
      if (msg.type === 'roll' && !msg.to) {
        if (!enabledRef.current) return;
        const space = msg.scope === 'space';
        receiveRoll(msg, space ? 'space' : 'room', (opened) => {
          const key = space ? SPACE_CHAT_KEY : roomIdRef.current;
          if (!key) return;
          land(key, rollArrival({ kind: space ? 'space' : 'room' }, msg, opened, sceneOf(space), userIdRef.current));
        });
        return;
      }
      if (msg.type !== 'chat') return;

      if ('reaction' in msg) {
        // Honor the local "disable reactions" setting: drop incoming floats.
        if (readSetting('reactionsEnabled')) receiveReaction(msg, (text) => spawn(text, msg.from, 'reaction'));
        return;
      }
      // Read through a ref rather than resubscribing: the listener is stable and
      // a re-subscribe mid-room buys nothing.
      if (!enabledRef.current) return;

      const space = msg.scope === 'space';
      receiveLine(msg, space ? 'space' : 'room', (body) => {
        const key = space ? SPACE_CHAT_KEY : roomIdRef.current;
        if (!key) return;
        // The server stamps `userId` from the (identity-bound) connection, so
        // attribution survives a sender's reconnect or departure; the peer
        // lookup is only for the name snapshot.
        if (msg.edit) {
          reviseLog(key, msg.mid, msg.userId, body);
          return;
        }
        const a = arrivalOf({ kind: space ? 'space' : 'room' }, msg, body, sceneOf(space));
        if (a) land(key, a);
      });
    };
    return subscribe(handle);
  }, [subscribe, queueFromMessage, land, merge, reviseLog]);

  const sendChat = useCallback(
    (channel: 'space' | 'room', text: string, replyTo?: string, image?: ChatImageMeta) => {
      const trimmed = text.trim();
      // An image-only post has no text, so emptiness alone is no longer a drop.
      if (!trimmed && !image) return;
      const space = channel === 'space';
      // Only a room line is voiced: speak for me sends it into the call, which a Space line is not in.
      const voiced = !space && voiceable(trimmed);
      const body: ChatBody = {
        text: trimmed,
        ...(replyTo ? { replyTo } : {}),
        ...(image ? { image } : {}),
        ...(voiced ? { voiced: true } : {}),
      };
      const message = ownMessage(crypto.randomUUID(), userIdRef.current, nameRef.current, body, Date.now());
      // The composer is disabled without a key; nothing else can send a line the Space could read.
      const sealing = sendLine(space ? 'space' : 'room', message.id, body, (box) =>
        send({ type: 'chat', mid: message.id, box, ...(space ? { scope: 'space' as const } : {}) }),
      );
      if (!sealing) return;
      const key = space ? SPACE_CHAT_KEY : roomIdRef.current;
      if (!key) return;
      append(key, message, false);
      // Our own voiced line is heard through speak for me's monitor, not read aloud a second time.
      if (voiced) enqueueVoiced(trimmed);
      else speakChat(message);
    },
    [send, append],
  );

  const revise = useCallback(
    (channel: 'space' | 'room', msg: ChatMessage, text: string | null): void => {
      const body = reviseBody(msg, text);
      if (!body) return;
      const space = channel === 'space';
      const key = space ? SPACE_CHAT_KEY : roomIdRef.current;
      if (!key) return;
      const sealing = sendLine(channel, msg.id, body, (box) =>
        send({ type: 'chat', mid: msg.id, box, edit: true, ...(space ? { scope: 'space' as const } : {}) }),
      );
      if (sealing) reviseLog(key, msg.id, userIdRef.current, body);
    },
    [send, reviseLog],
  );

  // Here rather than in a picker, so every way of reacting shares the limit.
  const lastReactAt = useRef(-Infinity);
  const react = useCallback(
    (emoji: string) => {
      const now = Date.now();
      if (now - lastReactAt.current < REACT_COOLDOWN_MS) return;
      const mid = crypto.randomUUID();
      if (!sendReaction(mid, emoji, (box) => send({ type: 'chat', reaction: true, mid, box }))) return;
      lastReactAt.current = now;
      spawn(emoji, 'self', 'reaction');
    },
    [send],
  );

  const rollBucket = useRef<RateState | undefined>(undefined);
  const roll = useCallback(
    (spec: DiceSpec, where: { channel: 'space' | 'room' } | { to: string[] }, replyTo?: string): boolean => {
      const taken = takeToken(rollBucket.current, Date.now(), ROLL_POLICY);
      if (!taken.ok) return false;
      rollBucket.current = taken.state;
      return sendRoll(spec, where, replyTo, send);
    },
    [send],
  );

  // A preview's id is its whisper's, so deleting one from a room log deletes the whisper.
  const deleteLocal = useCallback((id: string) => void deleteMessage(id), [deleteMessage]);

  // Each log as shown: its own lines, plus the whispers that previewed in it.
  const withPreviews = (log: ChatMessage[], key: string | null): ChatMessage[] => {
    const previews = key && showPreviews ? store.threads.flatMap((t) => t.messages.filter((m) => m.shownIn === key)) : [];
    return previews.length ? mergeChatMessages(log, previews) : log;
  };
  const spaceMessages = useMemo(
    () => withPreviews(spaceLog.messages, SPACE_CHAT_KEY).filter((m) => !m.deleted),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [spaceLog.messages, store.threads, showPreviews],
  );
  const roomMessages = useMemo(
    () => withPreviews(roomLog.messages, roomId).filter((m) => !m.deleted),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [roomLog.messages, store.threads, roomId, showPreviews],
  );

  // The live buffer has to go too (a no-op for a key not live): it is still on
  // screen, and its next save would write the erased messages straight back.
  const clearLog = (key: string): void => {
    if (!spaceId) return;
    clear(key);
    void window.chickadee?.chatHistory?.clear({ spaceId, roomId: key });
  };

  return {
    space: { messages: spaceMessages, unread: spaceLog.unread.length },
    room: { messages: roomMessages, unread: roomLog.unread.length },
    whispers,
    channel,
    setChannel: setPicked,
    openThread,
    revealId: reveal && reveal.key === shownKey ? reveal.id : null,
    newFrom: (shownKey && store.logs[shownKey]?.newFrom) || null,
    gapBefore: (shownKey && store.logs[shownKey]?.gapBefore) || null,
    unread: (spaceChatOff ? 0 : spaceLog.unread.length) + roomLog.unread.length + (whispersEnabled ? whispers.unread : 0),
    sendChat,
    revise,
    react,
    roll,
    deleteLocal,
    clearView,
    clearLog,
    imageStateFor: stateFor,
    loadImage,
  };
}

/**
 * Runs the chat in a leaf that renders nothing, so its state re-renders only `useLiveChat` readers, never App.
 * Memoized because each render publishes a fresh chat, and App re-renders for much else.
 */
export const ChatEngine = memo(function ChatEngine(args: UseChatArgs): null {
  const chat = useChat(args);
  // Layout, not passive: readers re-render before paint, so no frame shows the previous chat.
  useLayoutEffect(() => publishLiveChat(chat), [chat]);
  return null;
});
