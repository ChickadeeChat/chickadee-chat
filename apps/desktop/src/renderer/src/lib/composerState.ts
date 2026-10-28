import type { ChatChannel } from './chatTypes';
import type { WhisperUnreachable } from './spaceCipher';
import type { ConnectionStatus } from '../hooks/useSignaling';

/** What the chat composer is: typeable, a refusal that keeps the log readable, or the field for the missing key. */
export type ComposerState =
  | { kind: 'open'; placeholder?: string }
  | { kind: 'off'; placeholder: string }
  | { kind: 'needs-key' };

interface ComposerInput {
  channel: ChatChannel;
  inThread: boolean;
  hasKey: boolean;
  spaceChatOff: boolean;
  roomChatOff: boolean;
  /** The open thread's members, each with why they cannot be whispered (none when they can). */
  thread: { name: string; reason?: WhisperUnreachable }[];
  status: ConnectionStatus;
}

const WHY: Record<WhisperUnreachable, (name: string) => string> = {
  Offline: (name) => `${name} is offline`,
  'Whispers are off': (name) => `${name} has whispers off`,
  'Needs the current invite code': (name) => `${name} needs the current invite code`,
  // Past the key check we hold one, so this cannot occur.
  'You need the current invite code': (name) => `${name} needs the current invite code`,
};

/** A missing key outranks every switch: nothing can be sealed or opened without it. */
export function composerState({ channel, inThread, hasKey, spaceChatOff, roomChatOff, thread, status }: ComposerInput): ComposerState {
  if (!hasKey) return { kind: 'needs-key' };
  // A line sent without a live connection is dropped, so it must not look sent.
  if (status !== 'connected') return { kind: 'off', placeholder: status === 'connecting' || status === 'reconnecting' ? 'Connecting…' : 'Not connected' };
  if (channel === 'whispers' && inThread) {
    const reachable = thread.filter((m) => !m.reason);
    if (reachable.length > 0) return { kind: 'open', placeholder: `Whisper to ${thread.map((m) => m.name).join(', ')}…` };
    const only = thread.length === 1 ? thread[0]! : null;
    return { kind: 'off', placeholder: only?.reason ? WHY[only.reason](only.name) : 'Nobody here can be reached' };
  }
  if (channel === 'space' && spaceChatOff) return { kind: 'off', placeholder: 'Chat is off for this space' };
  if (channel === 'room' && roomChatOff) return { kind: 'off', placeholder: 'Chat is off for this room' };
  return { kind: 'open' };
}
