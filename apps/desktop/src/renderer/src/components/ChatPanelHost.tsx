import { useCallback, useMemo } from 'react';
import { Galaxy, Mouth } from 'lucide-react';
import { useCurrentRoom } from '../hooks/useCurrentRoom';
import { useSetting } from '../hooks/useSetting';
import type { Chat } from '../hooks/useChat';
import type { SpaceUser } from '../hooks/useSpacePresence';
import type { WhisperCandidate } from '../hooks/useWhisperCandidates';
import { SPACE_CHAT_KEY, type ChatIdentity, type ChatMessage } from '../lib/chatTypes';
import { composerState } from '../lib/composerState';
import { store } from '../lib/settings';
import { threadMembers, whisperLogKey } from '../lib/whisper';
import { ChatPanel } from './ChatPanel';
import { RoomIcon } from './RoomIcon';
import type { ComposerSoundboard } from './chat/ChatComposer';
import type { Soundboard } from '../hooks/useSoundboard';
import { readChatClips, type ChatClip } from '../lib/soundboardChatClips';
import { WhispersHome, WhisperThreadHeader, memberFace } from './chat/WhispersHome';

const NO_MESSAGES: ChatMessage[] = [];

interface ChatPanelHostProps {
  chat: Chat;
  chatIdentities: Map<string, ChatIdentity>;
  whisperCandidates: WhisperCandidate[];
  /** Who is online, for @-mention names. */
  rawUsers: SpaceUser[];
  ownerUserId: string | null;
  soundboard: Soundboard;
  embedded: boolean;
  onStartDrag: (e: React.PointerEvent) => void;
  onOpenSettings: () => void;
}

/** The chat side panel, composed from the chat hook and the active Space and room. */
export function ChatPanelHost({
  chat,
  chatIdentities,
  whisperCandidates,
  rawUsers,
  ownerUserId,
  soundboard,
  embedded,
  onStartDrag,
  onOpenSettings,
}: ChatPanelHostProps): React.JSX.Element | null {
  const [displayName] = useSetting('displayName');
  const [spaces] = useSetting('spaces');
  const [spaceId] = useSetting('activeSpaceId');
  const currentRoomId = useCurrentRoom();
  const [soundboardEnabled] = useSetting('soundboardEnabled');
  const [reactionsEnabled] = useSetting('reactionsEnabled');
  const userId = store.getUserId();
  const space = spaces.find((s) => s.id === spaceId);
  const room = space?.rooms.find((r) => r.id === currentRoomId) ?? null;
  const roomChatOff = room?.featuresOff?.includes('chat') ?? false;

  // Names for @-mention autocomplete: who is online on the channel shown. Self is
  // excluded — you can't ping yourself. A string key, so the array keeps its
  // identity until the names change.
  const chatMemberNamesKey = useMemo(
    () =>
      rawUsers
        .filter((u) => u.status !== 'offline' && u.id !== userId && u.name && (chat.channel === 'space' || u.roomId === currentRoomId))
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

  const canReact = chat.channel === 'room' && !!room && reactionsEnabled && !room.featuresOff?.includes('reactions');

  if (!space) return null;

  const threadMemberIds = openThread ? threadMembers(openThread) : [];
  const composer = composerState({
    channel: chat.channel,
    inThread: !!openThread,
    hasKey: !!space.spaceKey,
    spaceChatOff: !!space.spaceChatOff,
    roomChatOff,
    thread: threadMemberIds.map((id) => {
      const candidate = whisperCandidates.find((c) => c.userId === id);
      return { name: memberFace(id, threadMessages, chatIdentities).name, reason: candidate?.reachable ? undefined : (candidate?.unreachableReason ?? 'Offline') };
    }),
  });

  const logKey = chat.channel === 'space' ? SPACE_CHAT_KEY : chat.channel === 'room' ? currentRoomId : whisperLogKey(openThread ?? '');

  return (
    <ChatPanel
      key={chat.channel === 'whispers' ? `whispers:${openThread}` : chat.channel}
      embedded={embedded}
      onStartDrag={onStartDrag}
      onOpenSettings={onOpenSettings}
      messages={chat.channel === 'whispers' ? threadMessages : chat[chat.channel].messages}
      onSend={
        openThread
          ? (text, replyTo, image) => chat.whispers.send(threadMemberIds, text, replyTo, image)
          : chat.sendChat
      }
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
        ) : undefined
      }
      body={
        chat.channel === 'whispers' && !openThread
          ? (query) => (
              <WhispersHome
                whispers={chat.whispers}
                spaceId={space.id}
                selfUserId={userId}
                identities={chatIdentities}
                candidates={whisperCandidates}
                query={query}
              />
            )
          : undefined
      }
      revealId={chat.whispers.reveal?.thread === openThread ? chat.whispers.reveal?.id : undefined}
      onOpenWhisper={openWhisper}
      onWhisper={chat.whispers.send}
      to={chat.whispers.to}
      onToChange={chat.whispers.setTo}
      candidates={whisperCandidates}
      lastWhisperMembers={lastWhisperMembers}
      soundboard={composerSoundboard}
      react={canReact ? chat.react : undefined}
      onDeleteLocal={chat.deleteLocal}
      imageStateFor={chat.imageStateFor}
      onLoadImage={chat.loadImage}
      identities={chatIdentities}
      selfName={displayName}
      memberNames={chatMemberNames}
      roomId={chat.channel === 'space' ? SPACE_CHAT_KEY : currentRoomId}
      draftKey={`${space.id}:${logKey}`}
      onClear={() => {
        if (logKey) chat.clearLog(logKey);
      }}
      ownerUserId={ownerUserId}
      tabs={[
        ...(!room || !space.spaceChatOff
          ? [{ value: 'space' as const, label: space.name, icon: <Galaxy size={12} />, unread: chat.space.unread > 0 }]
          : []),
        ...(room
          ? [{ value: 'room' as const, label: room.label, icon: <RoomIcon name={room.icon} size={12} />, unread: chat.room.unread > 0 }]
          : []),
        { value: 'whispers' as const, label: 'Whispers', icon: <Mouth size={12} />, unread: false, count: chat.whispers.unread },
      ]}
      channel={chat.channel}
      onChannel={chat.setChannel}
    />
  );
}
