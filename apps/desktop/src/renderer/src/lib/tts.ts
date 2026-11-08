// Text-to-speech for chat messages and join/leave announcements: Windows voices synthesized in
// main come back as WAV, voice pack voices from the speech host as PCM; both play through the
// master bus, in arrival order, at most MAX_PENDING waiting.

import type { KittenVoice, VoicePreference } from '@chickadee/shared';
import { getMasterBus, getSharedAudioContext } from './audioContext';
import type { ChatMessage } from './chatTypes';
import { meAction } from './chatCommands';
import { speakLinks } from './chatText';
import { isKittenVoice, KITTEN_SAMPLE_RATE, kittenRenderer, kittenVoice } from './kittenVoices';
import { applyPronunciations } from './pronunciations';
import { onSettingChange, readSetting, writeSetting } from './settings';
import { readSpeechStatus } from './speechStatus';
import { shouldSpeakChatMessage } from './ttsTriggers';
import { loadVoices, resolveVoice } from './voices';

const MAX_LEN = 300; // don't read walls of text aloud
const MAX_PENDING = 3; // a burst of lines (any member can send 200 a second) must not run a synthesis each

type Audio = { wav: Uint8Array } | { pcm: Float32Array };

interface Line {
  text: string;
  /** A Windows voice group id ('' the default voice) or a voice pack voice. */
  voice: VoicePreference | KittenVoice;
  synthesis?: Promise<Audio | null>;
  /** Runs once the line has played, failed or been dropped. */
  done?: () => void;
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

/** The whole line rendered by the speech host, leveled; null when the pack or engine is unavailable or a cancel lands. */
async function renderKitten(text: string, voice: KittenVoice, mine: number): Promise<Float32Array | null> {
  const speech = window.chickadee?.speech;
  const status = readSpeechStatus();
  // A failed engine waits for voiceOut to ask again: a line asking would fork the host per line while the pack is broken.
  if (!speech || status?.pack.state !== 'ready' || status.engine === 'failed' || !(await speech.load())) return null;
  const chunks = await speech.prepare(text);
  // Main clamps the rate to the voice pack's narrower range.
  const render = kittenRenderer(speech, voice, readSetting('ttsRate'));
  const parts: Float32Array[] = [];
  for (const chunk of chunks) {
    if (mine !== seq) return null;
    const pcm = await render(chunk);
    if (pcm) parts.push(pcm);
  }
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out.length ? out : null;
}

// Never rejects, or one failed message would wedge every later one.
const synthesize = (line: Line): Promise<Audio | null> =>
  (line.synthesis ??= (async (): Promise<Audio | null> => {
    const mine = seq;
    const kitten = isKittenVoice(line.voice) ? line.voice : null;
    if (kitten) {
      const pcm = await renderKitten(line.text, kitten, mine).catch(() => null);
      if (pcm) return { pcm };
      if (mine !== seq) return null;
    }
    // A voice pack voice the engine cannot speak falls back to a Windows voice of its gender.
    const { voiceId, pitch } = resolveVoice(kitten ? kittenVoice(kitten).gender : line.voice, await loadVoices());
    const wav = await window.chickadee?.tts.synthesize(line.text, voiceId, pitch, readSetting('ttsRate'));
    return wav ? { wav } : null;
  })().catch(() => null));

async function play(line: Line, mine: number): Promise<void> {
  const audio = await synthesize(line);
  // The next line synthesizes while this one plays, so lines run back to back.
  if (pending[0]) void synthesize(pending[0]);
  const ctx = getSharedAudioContext();
  const master = getMasterBus();
  if (mine !== seq || !audio || !ctx || !master) return;
  let buffer: AudioBuffer;
  if ('pcm' in audio) {
    buffer = ctx.createBuffer(1, audio.pcm.length, KITTEN_SAMPLE_RATE);
    buffer.getChannelData(0).set(audio.pcm);
  } else {
    const { wav } = audio;
    buffer = await ctx.decodeAudioData(wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.byteLength) as ArrayBuffer);
  }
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
      const line = pending.shift()!;
      try {
        await play(line, seq);
      } catch {
        // A failed message is dropped; the queue moves on.
      }
      line.done?.();
    }
  } finally {
    running = false;
  }
}

function speakWith(text: string, voice: Line['voice'], done?: () => void): void {
  pending.push({ text, voice, done });
  while (pending.length > MAX_PENDING) pending.shift()!.done?.();
  void pump();
}

/**
 * Speak a chat message in the voice we chose to hear (`chatTtsVoice`), else the sender's synced
 * voice preference (group id; '' = system default). With `speakName` (default) it reads
 * "[senderName] says: [text]"; otherwise just the text. No-ops if TTS is unavailable, and under
 * Do Not Disturb unless `own`: like the cues, DND silences what other people cause, here and not
 * at each caller.
 */
function speakChatMessage(senderName: string, text: string, voicePreference: VoicePreference, speakName: boolean, own: boolean): void {
  if (!own && readSetting('status') === 'dnd') return;
  const spoken = speakLinks(text);
  const body = spoken.length > MAX_LEN ? `${spoken.slice(0, MAX_LEN)}, message truncated` : spoken;
  speakWith(
    applyPronunciations(speakName ? `${senderName} says: ${body}` : body, readSetting('pronunciations')),
    readSetting('chatTtsVoice') || voicePreference,
  );
}

/**
 * Read a chat message aloud if this client's settings allow it. Every switch is
 * resolved here, as `playCue` and `notify` resolve theirs, so no arrival can
 * speak past one: read-aloud itself, own messages, focus, and Do Not Disturb.
 */
export function speakChat(msg: ChatMessage, mentioned = false): void {
  // An image-only post has no text, so reading it aloud would just announce
  // the sender's name into silence.
  if (!msg.text) return;
  if (
    !shouldSpeakChatMessage({
      chatTts: readSetting('chatTts'),
      isSelf: msg.self,
      mentioned,
      senderMuted: !msg.self && readSetting('chatTtsMutedUsers').includes(msg.userId),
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
export function speakPresence(sentence: string, voicePreference: VoicePreference): void {
  if (readSetting('presenceTtsEnabled')) speakChatMessage('', sentence, voicePreference, false, false);
}

/** Preview a voice category locally (for the Settings "Test" button): fires immediately. `text` replaces the sample line; `onEnd` runs once it has played or been cut. */
export function previewVoice(voicePreference: VoicePreference, text?: string, onEnd?: () => void): void {
  cancelSpeech(); // interrupt any previous preview
  speakWith(text ?? 'This is how your chat messages will sound to other people.', voicePreference, onEnd);
}

/** Stop any in-progress and queued speech. */
export function cancelSpeech(): void {
  seq++;
  for (const line of pending.splice(0)) line.done?.();
  try {
    current?.stop();
  } catch {
    // Already ended.
  }
  current = null;
}

// Warm the voice list only when something reads aloud, so the first spoken message
// resolves its voice. Both switches count: presence announcements speak without chat TTS.
if (readSetting('chatTts') !== 'off' || readSetting('presenceTtsEnabled')) void loadVoices();
onSettingChange('presenceTtsEnabled', (on) => {
  if (on) void loadVoices();
});

let lastOn: 'mentions' | 'all' = readSetting('chatTts') === 'mentions' ? 'mentions' : 'all';
/** The TTS toggle key: off, or back to the mode it was turned off from (Every message after a restart). */
export function toggleReadAloud(): void {
  writeSetting('chatTts', readSetting('chatTts') === 'off' ? lastOn : 'off');
}
// Turning read-aloud off stops what is already speaking, whoever turned it off.
onSettingChange('chatTts', (mode) => {
  if (mode === 'off') {
    cancelSpeech();
    return;
  }
  lastOn = mode;
  void loadVoices();
});
// So does going Do Not Disturb.
onSettingChange('status', (status) => {
  if (status === 'dnd') cancelSpeech();
});
// And focusing the window, where Read while focused off would have kept it silent.
window.addEventListener('focus', () => {
  if (!readSetting('chatTtsSpeakWhenFocused')) cancelSpeech();
});
