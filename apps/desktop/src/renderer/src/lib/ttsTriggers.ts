// Pure decision logic for whether a chat message should be read aloud (lib/tts.ts
// reads the settings and the focus; this just decides).

import type { PersistedSettings } from '@chickadee/shared';

export interface ChatTtsDecisionInput {
  chatTts: PersistedSettings['chatTts'];
  isSelf: boolean;
  /** The line @-mentions us; only Mentions only reads it. */
  mentioned: boolean;
  /** We muted the sender's read-aloud. */
  senderMuted: boolean;
  windowFocused: boolean;
  speakOwnMessages: boolean;
  speakWhenFocused: boolean;
}

/** Whether read-aloud can speak a chat line at all: with chat off none arrives, whatever the mode. */
export const readsChatAloud = (chatEnabled: boolean, chatTts: PersistedSettings['chatTts']): boolean => chatEnabled && chatTts !== 'off';

export function shouldSpeakChatMessage(input: ChatTtsDecisionInput): boolean {
  if (input.chatTts === 'off' || input.senderMuted) return false;
  if (input.isSelf ? !input.speakOwnMessages : input.chatTts === 'mentions' && !input.mentioned) return false;
  if (input.windowFocused && !input.speakWhenFocused) return false;
  return true;
}
