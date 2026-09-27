// Pure decision logic for whether a chat message should be read aloud (lib/tts.ts
// reads the settings and the focus; this just decides).

export interface ChatTtsDecisionInput {
  chatTtsEnabled: boolean;
  isSelf: boolean;
  windowFocused: boolean;
  speakOwnMessages: boolean;
  speakWhenFocused: boolean;
}

export function shouldSpeakChatMessage(input: ChatTtsDecisionInput): boolean {
  if (!input.chatTtsEnabled) return false;
  if (input.isSelf && !input.speakOwnMessages) return false;
  if (input.windowFocused && !input.speakWhenFocused) return false;
  return true;
}
