import { describe, expect, it } from 'vitest';
import { readsChatAloud, shouldSpeakChatMessage } from './ttsTriggers';

const base = {
  chatTts: 'all' as const,
  isSelf: false,
  mentioned: false,
  senderMuted: false,
  windowFocused: false,
  speakOwnMessages: true,
  speakWhenFocused: true,
};

describe('shouldSpeakChatMessage', () => {
  it('reads chat aloud only with chat on and a mode other than Off', () => {
    expect(readsChatAloud(true, 'all')).toBe(true);
    expect(readsChatAloud(true, 'mentions')).toBe(true);
    expect(readsChatAloud(true, 'off')).toBe(false);
    expect(readsChatAloud(false, 'all')).toBe(false);
  });

  it('speaks a peer message when TTS is on and unfocused', () => {
    expect(shouldSpeakChatMessage(base)).toBe(true);
  });

  it('never speaks when read-aloud is off, a mention included', () => {
    expect(shouldSpeakChatMessage({ ...base, chatTts: 'off', mentioned: true })).toBe(false);
  });

  it('never reads a muted sender, even a mention of us', () => {
    expect(shouldSpeakChatMessage({ ...base, senderMuted: true, mentioned: true })).toBe(false);
  });

  it('reads only peer lines that mention us under Mentions only', () => {
    expect(shouldSpeakChatMessage({ ...base, chatTts: 'mentions' })).toBe(false);
    expect(shouldSpeakChatMessage({ ...base, chatTts: 'mentions', mentioned: true })).toBe(true);
  });

  it('leaves our own lines to speakOwnMessages under Mentions only', () => {
    expect(shouldSpeakChatMessage({ ...base, chatTts: 'mentions', isSelf: true })).toBe(true);
    expect(shouldSpeakChatMessage({ ...base, chatTts: 'mentions', isSelf: true, speakOwnMessages: false })).toBe(false);
  });

  it('suppresses self messages when speakOwnMessages is off', () => {
    expect(shouldSpeakChatMessage({ ...base, isSelf: true, speakOwnMessages: false })).toBe(false);
  });

  it('still speaks peer messages when speakOwnMessages is off', () => {
    expect(shouldSpeakChatMessage({ ...base, isSelf: false, speakOwnMessages: false })).toBe(true);
  });

  it('speaks self messages when speakOwnMessages is on', () => {
    expect(shouldSpeakChatMessage({ ...base, isSelf: true, speakOwnMessages: true })).toBe(true);
  });

  it('suppresses everything while focused when speakWhenFocused is off', () => {
    expect(shouldSpeakChatMessage({ ...base, windowFocused: true, speakWhenFocused: false })).toBe(false);
  });

  it('still speaks while focused when speakWhenFocused is on', () => {
    expect(shouldSpeakChatMessage({ ...base, windowFocused: true, speakWhenFocused: true })).toBe(true);
  });

  it('speaks while unfocused regardless of speakWhenFocused', () => {
    expect(shouldSpeakChatMessage({ ...base, windowFocused: false, speakWhenFocused: false })).toBe(true);
  });
});
