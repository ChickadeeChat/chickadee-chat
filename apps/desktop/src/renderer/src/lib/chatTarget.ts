import type { ChatImageMeta } from '@chickadee/shared';
import type { WhisperCandidate } from '../hooks/useWhisperCandidates';
import { SPACE_CHAT_KEY, type ChatMessage } from './chatTypes';
import type { ChatClip } from './soundboardChatClips';
import type { RestListener } from './soundboardTriggers';
import { threadMembers, whisperLogKey } from './whisper';

/** Present only on the Room tab while the soundboard can play there, for `/sb`. */
export interface ComposerSoundboard {
  /** Read when the picker opens, so it needs no subscription. */
  clips: () => ChatClip[];
  play: (clip: ChatClip) => void;
  subscribeRests: (listener: RestListener) => () => void;
}

/** Where the composer's lines go, and what it can do there. */
export interface ChatTarget {
  /** Keys the unsent draft in `lib/chatDrafts.ts`. */
  draftKey: string;
  /** `to` whispers those people; without it the line goes to the shown channel or thread. */
  send: (text: string, opts?: { to?: string[]; replyTo?: string; image?: ChatImageMeta }) => void;
  /** Present only on a Room or Space channel: the To row, `/w` and `/r`. */
  whisper?: {
    /** The sticky recipients; empty sends openly. */
    to: string[];
    setTo: (ids: string[]) => void;
    candidates: WhisperCandidate[];
    /** On a Room channel `/w` offers only the room; the + menu still reaches the Space. */
    roomOnly: boolean;
    /** Members of the last thread whispered to us, for `/r`. */
    lastMembers: string[];
  };
  /** Given where `/sb` can play a clip. */
  soundboard?: ComposerSoundboard;
  /** Given where `/react` can float a reaction. */
  react?: (emoji: string) => void;
  /** Edits one of our own messages for everyone; null text deletes it for everyone. */
  revise: (msg: ChatMessage, text: string | null) => void;
  /** `/clear`: erase the shown log on this device. */
  clearLog: () => void;
  /** Display names in the room, for @-mention autocomplete. */
  memberNames: string[];
}

interface ChatTargetInput {
  spaceId: string;
  channel: 'space' | 'room' | 'whispers';
  openThread: string | null;
  roomId: string | null;
  sendChat: (channel: 'space' | 'room', text: string, replyTo?: string, image?: ChatImageMeta) => void;
  sendWhisper: (members: string[], text: string, replyTo?: string, image?: ChatImageMeta) => void;
  /** Absent while our own whispers are off. */
  whisper?: { to: string[]; setTo: (ids: string[]) => void; candidates: WhisperCandidate[]; lastMembers: string[] };
  soundboard?: ComposerSoundboard;
  react?: (emoji: string) => void;
  revise: (msg: ChatMessage, text: string | null) => void;
  clearLog: (logKey: string) => void;
  memberNames: string[];
}

/** The Whispers home has no composer, so no target. */
export function chatTarget(input: ChatTargetInput): ChatTarget | null {
  const { channel, openThread } = input;
  if (channel === 'whispers' && !openThread) return null;
  const logKey = channel === 'space' ? SPACE_CHAT_KEY : channel === 'room' ? input.roomId : whisperLogKey(openThread ?? '');
  const base = {
    draftKey: `${input.spaceId}:${logKey}`,
    clearLog: () => {
      if (logKey) input.clearLog(logKey);
    },
    memberNames: input.memberNames,
    revise: input.revise,
  };
  if (channel === 'whispers') {
    const members = threadMembers(openThread ?? '');
    return { ...base, send: (text, opts) => input.sendWhisper(members, text, opts?.replyTo, opts?.image) };
  }
  return {
    ...base,
    send: (text, opts) =>
      opts?.to && opts.to.length > 0
        ? input.sendWhisper(opts.to, text, opts.replyTo, opts.image)
        : input.sendChat(channel, text, opts?.replyTo, opts?.image),
    whisper: input.whisper && { ...input.whisper, roomOnly: channel === 'room' },
    soundboard: input.soundboard,
    react: input.react,
  };
}
