import { useCallback, useMemo } from 'react';
import type { SpaceRoom } from '@chickadee/shared';
import { useCurrentRoom } from '../hooks/useCurrentRoom';
import { useSetting } from '../hooks/useSetting';
import type { Chat } from '../hooks/useChat';
import { useLiveChat } from '../lib/liveChat';
import { useSpacePresence } from '../hooks/useSpacePresence';
import { usePresence } from '../hooks/usePresence';
import { useSelfUser } from '../hooks/useProfileSync';
import { roleOf, selectModeratorUserId, useRole } from '../lib/roles';
import { useRoomFeatureOff } from '../lib/roomFeatures';
import { useWhisperCandidates } from '../hooks/useWhisperCandidates';
import { SPACE_CHAT_KEY, type ChatIdentity, type ChatMessage } from '../lib/chatTypes';
import { chatTarget, type ComposerSoundboard } from '../lib/chatTarget';
import { composerState } from '../lib/composerState';
import { SOMEONE } from '../lib/peerBoxes';
import { store } from '../lib/settings';
import { whisperReach } from '../lib/spaceCipher';
import { threadMembers } from '../lib/whisper';
import { ChatPanel } from './ChatPanel';
import type { Soundboard } from '../hooks/useSoundboard';
import { readChatClips, type ChatClip } from '../lib/soundboardChatClips';
import { WhispersHome, WhisperThreadHeader, memberFace } from './chat/WhispersHome';
import { SpaceNoteBar } from './chat/SpaceNote';

const NO_MESSAGES: ChatMessage[] = [];
const NO_ROOMS: SpaceRoom[] = [];

interface ChatPanelHostProps {
  chat: Chat;
  soundboard: Soundboard;
  embedded: boolean;
  onStartDrag: (e: React.PointerEvent) => void;
  toasts?: React.ReactNode;
}

/** The chat side panel, composed from the chat hook and the active Space and room. */
export function ChatPanelHost({
  chat,
  soundboard,
  embedded,
  onStartDrag,
  toasts,
}: ChatPanelHostProps): React.JSX.Element | null {
  const [displayName] = useSetting('displayName');
  const [spaces] = useSetting('spaces');
  const [spaceId] = useSetting('activeSpaceId');
  const currentRoomId = useCurrentRoom();
  const [soundboardEnabled] = useSetting('soundboardEnabled');
  const [reactionsEnabled] = useSetting('reactionsEnabled');
  const [whispersEnabled] = useSetting('whispersEnabled');
  const status = usePresence((s) => s.status);
  const sealedRolls = usePresence((s) => s.sealedRolls && s.status === 'connected');
  const userId = store.getUserId();
  const whisperCandidates = useWhisperCandidates(currentRoomId, userId);
  const space = spaces.find((s) => s.id === spaceId);
  const room = space?.rooms.find((r) => r.id === currentRoomId) ?? null;
  const roomChatOff = useRoomFeatureOff('chat');
  const roomReactionsOff = useRoomFeatureOff('reactions');
  const ownerUserId = space?.ownerId ?? null;
  const moderatorUserId = usePresence((s) => selectModeratorUserId(s, userId));
  const selfRole = useRole(userId);
  const self = useSelfUser();
  // Every Space member, who is online for @-mentions and whose identity messages show.
  const rawUsers = useSpacePresence(space?.rooms ?? NO_ROOMS);

  // Live name/color/avatar per userId, so a rename applies to old messages
  // rather than them keeping a receive-time snapshot forever.
  //
  // Over every Space member (a Space message can come from the lobby or another
  // room), keyed on a SIGNATURE of what the rows show, so a speaking edge or a
  // status flip leaves every memoized message row alone. The avatar contributes
  // only its LENGTH: joining a 256 KB data URL on every presence write would
  // cost more than the re-renders it saves, and a collision is cosmetic.
  const chatIdentityKey = useMemo(
    () => rawUsers.map((u) => `${u.id}|${u.name}|${u.color}|${u.avatarUrl?.length ?? 0}`).join('\0'),
    [rawUsers],
  );
  const chatIdentities = useMemo(() => {
    const map = new Map<string, ChatIdentity>();
    for (const u of rawUsers) {
      map.set(u.id, { name: u.name, color: u.color, avatarUrl: u.avatarUrl ?? null, role: roleOf(u.id, ownerUserId, moderatorUserId) });
    }
    // Self is never in `peers`, but owns messages in the log.
    map.set(userId, { name: self.name, color: self.color, avatarUrl: self.avatarUrl, role: selfRole });
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatIdentityKey, userId, self.name, self.color, self.avatarUrl, ownerUserId, moderatorUserId, selfRole]);

  // Names for @-mention autocomplete: who is online on the channel shown. Self is
  // excluded: you can't ping yourself. A string key, so the array keeps its
  // identity until the names change.
  const chatMemberNamesKey = useMemo(
    () =>
      rawUsers
        .filter((u) => u.status !== 'offline' && u.id !== userId && u.name !== SOMEONE && (chat.channel === 'space' || u.roomId === currentRoomId))
        .map((u) => u.name)
        .join('\0'),
    [rawUsers, userId, chat.channel, currentRoomId],
  );
  const chatMemberNames = useMemo(() => (chatMemberNamesKey ? chatMemberNamesKey.split('\0') : []), [chatMemberNamesKey]);

  const openThread = chat.channel === 'whispers' ? chat.whispers.openThread : null;
  const threadMessages = useMemo(
    () => chat.whispers.threads.find((t) => t.key === openThread)?.messages ?? NO_MESSAGES,
    [chat.whispers.threads, openThread],
  );
  const lastWhisperKey = chat.whispers.lastReceived;
  const lastWhisperMembers = useMemo(() => (lastWhisperKey ? threadMembers(lastWhisperKey) : []), [lastWhisperKey]);
  const { openThread: openChatThread } = chat;
  const openWhisper = useCallback(
    (msg: ChatMessage) => {
      if (msg.thread) openChatThread(msg.thread, msg.id);
    },
    [openChatThread],
  );

  const { availability, triggerClip, subscribeRests, block } = soundboard;
  const canPlay = chat.channel === 'room' && !!currentRoomId && soundboardEnabled && block === null;
  const composerSoundboard = useMemo<ComposerSoundboard | undefined>(
    () =>
      canPlay
        ? {
            clips: () => readChatClips(availability.of),
            play: (c: ChatClip) => triggerClip(c.source, c.clipId),
            subscribeRests,
          }
        : undefined,
    [canPlay, availability, triggerClip, subscribeRests],
  );

  const canReact = chat.channel === 'room' && !!room && reactionsEnabled && !roomReactionsOff;

  if (!space) return null;

  const threadMemberIds = openThread ? threadMembers(openThread) : [];
  const composer = composerState({
    channel: chat.channel,
    inThread: !!openThread,
    hasKey: !!space.spaceKey,
    spaceChatOff: !!space.spaceChatOff,
    roomChatOff,
    // whisperCandidates changes with the reach version, so this re-renders when a verdict lands.
    thread: threadMemberIds.map((id) => {
      const reach = whisperReach(id);
      return { name: memberFace(id, threadMessages, chatIdentities).name, reason: reach.reachable ? undefined : reach.reason };
    }),
    status,
  });

  const target = chatTarget({
    spaceId: space.id,
    channel: chat.channel,
    openThread,
    roomId: currentRoomId,
    sendChat: chat.sendChat,
    sendWhisper: chat.whispers.send,
    roll: sealedRolls ? chat.roll : undefined,
    whisper: whispersEnabled
      ? { to: chat.whispers.to, setTo: chat.whispers.setTo, candidates: whisperCandidates, lastMembers: lastWhisperMembers }
      : undefined,
    soundboard: composerSoundboard,
    react: canReact ? chat.react : undefined,
    reviseLine: chat.revise,
    reviseWhisper: chat.whispers.revise,
    clearLog: chat.clearLog,
    memberNames: chatMemberNames,
  });

  return (
    <ChatPanel
      // A fresh panel per Space, room and thread: its mount time decides which lines animate in, and search, menus and the viewer belong to one place.
      key={`${space.id}:${chat.channel === 'whispers' ? `whispers:${openThread}` : chat.channel === 'room' ? `room:${currentRoomId}` : chat.channel}`}
      embedded={embedded}
      onStartDrag={onStartDrag}
      toasts={toasts}
      messages={chat.channel === 'whispers' ? threadMessages : chat[chat.channel].messages}
      target={target}
      composer={composer}
      header={
        openThread ? (
          <WhisperThreadHeader
            thread={openThread}
            spaceId={space.id}
            messages={threadMessages}
            identities={chatIdentities}
            onBack={() => chat.whispers.setOpenThread(null)}
          />
        ) : chat.channel === 'space' ? (
          <SpaceNoteBar space={space} isOwner={ownerUserId === userId} />
        ) : undefined
      }
      body={
        chat.channel === 'whispers' && !openThread
          ? (query) => (
              <WhispersHome
                whispers={chat.whispers}
                openThread={openChatThread}
                spaceId={space.id}
                selfUserId={userId}
                identities={chatIdentities}
                candidates={whisperCandidates}
                query={query}
              />
            )
          : undefined
      }
      newFrom={chat.newFrom}
      gapBefore={chat.gapBefore}
      revealId={chat.revealId ?? undefined}
      onOpenWhisper={openWhisper}
      onDeleteLocal={chat.deleteLocal}
      imageStateFor={chat.imageStateFor}
      onLoadImage={chat.loadImage}
      identities={chatIdentities}
      selfName={displayName}
      roomId={chat.channel === 'space' ? SPACE_CHAT_KEY : currentRoomId}
      ownerUserId={ownerUserId}
      tabs={[
        ...(!room || !space.spaceChatOff
          ? [{ value: 'space' as const, label: space.name, unread: chat.space.unread > 0 }]
          : []),
        ...(room
          ? [{ value: 'room' as const, label: room.label, unread: chat.room.unread > 0 }]
          : []),
        ...(whispersEnabled
          ? [{ value: 'whispers' as const, label: 'Whispers', unread: false, count: chat.whispers.unread }]
          : []),
      ]}
      channel={chat.channel}
      onChannel={chat.setChannel}
    />
  );
}

/** The chat panel as App renders it: reads the live chat, so a message re-renders this panel and not its parent. */
export function LiveChatPanelHost(props: Omit<ChatPanelHostProps, 'chat'>): React.JSX.Element | null {
  const chat = useLiveChat((c) => c);
  return chat && <ChatPanelHost chat={chat} {...props} />;
}
