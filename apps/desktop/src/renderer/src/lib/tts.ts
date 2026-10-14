// Text-to-speech for chat messages and join/leave announcements via the browser's native Web Speech API.
// `speechSynthesis.speak()` maintains its own FIFO queue, so back-to-back messages are
// serialized automatically — we don't manage a queue ourselves.

import type { ChatMessage } from './chatTypes';
import { meAction } from './chatCommands';
import { onSettingChange, readSetting } from './settings';
import { shouldSpeakChatMessage } from './ttsTriggers';
import { initVoices, resolveVoice, pitchForGroup } from './voices';

const MAX_LEN = 300; // don't read walls of text aloud

// Chromium can garbage-collect a SpeechSynthesisUtterance before it finishes speaking,
// which cuts playback off mid-sentence. Hold a strong reference to every in-flight
// utterance until it ends/errors so it survives GC.
const pending = new Set<SpeechSynthesisUtterance>();

function speakWith(text: string, voicePreference: string): void {
  const synth = window.speechSynthesis;
  if (!synth) return; // unsupported environment — fail silent

  const utterance = new SpeechSynthesisUtterance(text);
  const voice = resolveVoice(voicePreference);
  if (voice) utterance.voice = voice;
  // Pitch shift keeps male/female distinct even when both resolve to the same system voice.
  utterance.pitch = pitchForGroup(voicePreference);

  // Retain until done so GC can't collect it mid-speech (Chromium bug).
  pending.add(utterance);
  const release = (): void => void pending.delete(utterance);
  utterance.onend = release;
  utterance.onerror = release;

  // Chromium safeguard: the engine can get wedged in a "paused" state; nudge it before queueing.
  if (synth.paused) synth.resume();
  synth.speak(utterance);
}

/**
 * Speak a chat message using the sender's synced voice preference (group id; '' = system
 * default). With `speakName` (default) it reads "[senderName] says: [text]"; otherwise just the
 * text. No-ops if TTS is unavailable, and under Do Not Disturb unless `own`: like the cues,
 * DND silences what other people cause, here and not at each caller.
 */
function speakChatMessage(senderName: string, text: string, voicePreference: string, speakName: boolean, own: boolean): void {
  if (!own && readSetting('status') === 'dnd') return;
  const body = text.length > MAX_LEN ? `${text.slice(0, MAX_LEN)}, message truncated` : text;
  speakWith(speakName ? `${senderName} says: ${body}` : body, voicePreference);
}

/**
 * Read a chat message aloud if this client's settings allow it. Every switch is
 * resolved here, as `playCue` and `notify` resolve theirs, so no arrival can
 * speak past one: read-aloud itself, own messages, focus, and Do Not Disturb.
 */
export function speakChat(msg: ChatMessage): void {
  // An image-only post has no text, so reading it aloud would just announce
  // the sender's name into silence.
  if (!msg.text) return;
  if (
    !shouldSpeakChatMessage({
      chatTtsEnabled: readSetting('chatTtsEnabled'),
      isSelf: msg.self,
      windowFocused: document.hasFocus(),
      speakOwnMessages: readSetting('chatTtsSpeakOwnMessages'),
      speakWhenFocused: readSetting('chatTtsSpeakWhenFocused'),
    })
  ) {
    return;
  }
  // Our own message reads in our own voice: only peers' messages carry one.
  const voice = msg.self ? readSetting('voicePreference') : (msg.voicePreference ?? '');
  speakChatMessage(msg.senderName, meAction(msg.text) ?? msg.text, voice, readSetting('chatTtsSpeakName'), msg.self);
}

/** Read a join/leave announcement in the arriving peer's own voice, if announcements are on. */
export function speakPresence(sentence: string, voicePreference: string): void {
  if (readSetting('presenceTtsEnabled')) speakChatMessage('', sentence, voicePreference, false, false);
}

/** Preview a voice category locally (for the Settings "Test" button) — fires immediately. */
export function previewVoice(voicePreference: string): void {
  window.speechSynthesis?.cancel(); // interrupt any previous preview
  pending.clear();
  speakWith('This is how your chat messages will sound to other people.', voicePreference);
}

/** Stop any in-progress and queued speech (e.g. when the window regains focus). */
export function cancelSpeech(): void {
  window.speechSynthesis?.cancel();
  pending.clear();
}

// Warm the voice list only when something reads aloud, so the first spoken message
// resolves its voice. Both switches count: presence announcements speak without chat TTS.
if (readSetting('chatTtsEnabled') || readSetting('presenceTtsEnabled')) initVoices();
const warmVoices = (on: boolean): void => {
  if (on) initVoices();
};
onSettingChange('chatTtsEnabled', warmVoices);
onSettingChange('presenceTtsEnabled', warmVoices);
// Turning read-aloud off stops what is already speaking, whoever turned it off.
onSettingChange('chatTtsEnabled', (on) => {
  if (!on) cancelSpeech();
});
// So does going Do Not Disturb.
onSettingChange('status', (status) => {
  if (status === 'dnd') cancelSpeech();
});
