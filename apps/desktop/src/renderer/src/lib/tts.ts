// Text-to-speech for chat messages and join/leave announcements: Windows voices synthesized in
// main come back as WAV and play through the master bus, in arrival order, at most MAX_PENDING waiting.

import { getMasterBus, getSharedAudioContext } from './audioContext';
import type { ChatMessage } from './chatTypes';
import { meAction } from './chatCommands';
import { applyPronunciations } from './pronunciations';
import { onSettingChange, readSetting } from './settings';
import { shouldSpeakChatMessage } from './ttsTriggers';
import { loadVoices, resolveVoice } from './voices';

const MAX_LEN = 300; // don't read walls of text aloud
const MAX_PENDING = 3; // a burst of lines (any member can send 200 a second) must not run a synthesis each

interface Line {
  text: string;
  voicePreference: string;
  synthesis?: Promise<Uint8Array | null>;
}

// Bumped by cancelSpeech: a line synthesizing under an older number never plays.
let seq = 0;
const pending: Line[] = [];
let running = false;
let current: AudioBufferSourceNode | null = null;
let bus: GainNode | null = null;

function ttsBus(ctx: AudioContext, master: AudioNode): GainNode {
  if (!bus) {
    bus = ctx.createGain();
    bus.gain.value = Math.max(0, readSetting('ttsVolume'));
    bus.connect(master);
  }
  return bus;
}

/** Where our own typed speech is heard locally, at the speech volume. */
export function ttsMonitor(): AudioNode | null {
  const ctx = getSharedAudioContext();
  const master = getMasterBus();
  return ctx && master ? ttsBus(ctx, master) : null;
}

onSettingChange('ttsVolume', (volume) => {
  if (bus) bus.gain.value = Math.max(0, volume);
});

// Never rejects, or one failed message would wedge every later one.
const synthesize = (line: Line): Promise<Uint8Array | null> =>
  (line.synthesis ??= loadVoices()
    .then((voices) => {
      const { voiceId, pitch } = resolveVoice(line.voicePreference, voices);
      return window.chickadee?.tts.synthesize(line.text, voiceId, pitch, readSetting('ttsRate')) ?? null;
    })
    .catch(() => null));

async function play(line: Line, mine: number): Promise<void> {
  const bytes = await synthesize(line);
  // The next line synthesizes while this one plays, so lines run back to back.
  if (pending[0]) void synthesize(pending[0]);
  const ctx = getSharedAudioContext();
  const master = getMasterBus();
  if (mine !== seq || !bytes || !ctx || !master) return;
  const buffer = await ctx.decodeAudioData(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  if (mine !== seq) return;
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.connect(ttsBus(ctx, master));
  current = src;
  await new Promise<void>((resolve) => {
    src.onended = () => {
      if (current === src) current = null;
      resolve();
    };
    src.start();
  });
}

async function pump(): Promise<void> {
  if (running) return;
  running = true;
  try {
    while (pending.length > 0) {
      try {
        await play(pending.shift()!, seq);
      } catch {
        // A failed message is dropped; the queue moves on.
      }
    }
  } finally {
    running = false;
  }
}

function speakWith(text: string, voicePreference: string): void {
  pending.push({ text, voicePreference });
  while (pending.length > MAX_PENDING) pending.shift();
  void pump();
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
  speakWith(applyPronunciations(speakName ? `${senderName} says: ${body}` : body, readSetting('pronunciations')), voicePreference);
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

/** Preview a voice category locally (for the Settings "Test" button): fires immediately. `text` replaces the sample line. */
export function previewVoice(voicePreference: string, text?: string): void {
  cancelSpeech(); // interrupt any previous preview
  speakWith(text ?? 'This is how your chat messages will sound to other people.', voicePreference);
}

/** Stop any in-progress and queued speech. */
export function cancelSpeech(): void {
  seq++;
  pending.length = 0;
  try {
    current?.stop();
  } catch {
    // Already ended.
  }
  current = null;
}

// Warm the voice list only when something reads aloud, so the first spoken message
// resolves its voice. Both switches count: presence announcements speak without chat TTS.
if (readSetting('chatTtsEnabled') || readSetting('presenceTtsEnabled')) void loadVoices();
const warmVoices = (on: boolean): void => {
  if (on) void loadVoices();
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
// And focusing the window, where Speak when focused off would have kept it silent.
window.addEventListener('focus', () => {
  if (!readSetting('chatTtsSpeakWhenFocused')) cancelSpeech();
});
