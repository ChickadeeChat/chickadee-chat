// Speak for me: typed lines are synthesized by the speech host (IPC) and mixed into our outgoing
// voice AFTER the gate, so mute, PTT and the VAD never gate them. Nothing here reads the mic.

import type { KittenVoice } from '@chickadee/shared';
import { getSharedAudioContext } from './audioContext';
import { meAction } from './chatCommands';
import { speakLinks } from './chatText';
import { readCurrentRoom, subscribeCurrentRoom } from './currentRoom';
import { readDeafened, subscribeDeafened } from './deafen';
import { isKittenVoice, KITTEN_SAMPLE_RATE, kittenLevel, kittenVoice } from './kittenVoices';
import { readLocalCapture, voiceInput } from './localCapture';
import { readMuted } from './mute';
import { applyPronunciations } from './pronunciations';
import { onSettingChange, readSetting } from './settings';
import { readSpeechStatus, subscribeSpeechStatus } from './speechStatus';
import { writeVoicedTransmit } from './transmit';
import { cancelSpeech, ttsMonitor } from './tts';

const MAX_PENDING = 3;
const START_LEAD_S = 0.05;
const RING_HOLD_MS = 300; // gaps between chunks and lines must not flicker the ring
const PREVIEW_TEXT = 'This is how your messages will sound in the call.';

// Bumped by cancelVoiced: anything awaiting under an older number is dropped.
let seq = 0;
const pending: string[] = [];
let running = false;
let endOfLast = 0;
let active: { src: AudioBufferSourceNode; gain: GainNode }[] = [];
const cancelers = new Set<() => void>();
let ringArmed = false;
let startTimer: ReturnType<typeof setTimeout> | null = null;
let endTimer: ReturnType<typeof setTimeout> | null = null;

let previewSeq = 0;
// The latest preview STARTED; a stop bumps previewSeq only, so the stopped run still settles the engine.
let previewOwner = 0;
let previewSources: AudioBufferSourceNode[] = [];

// Read-aloud in a voice pack voice holds the engine wherever read-aloud can speak: Space chat is read outside a room.
const readAloudWants = (): boolean =>
  isKittenVoice(readSetting('chatTtsVoice')) &&
  ((readSetting('chatEnabled') && readSetting('chatTts') !== 'off') || readSetting('presenceTtsEnabled'));
const wanted = (): boolean => (readSetting('speakForMe') && readCurrentRoom() !== null) || readAloudWants();

/** Main shares one load between callers and answers true at once when loaded. */
const load = (): Promise<boolean> => window.chickadee?.speech.load().catch(() => false) ?? Promise.resolve(false);

/** Loaded while wanted (pre-warmed on join), unloaded when not: the host holds a model. A failed engine waits for the next call. */
function applyEngine(): void {
  if (wanted()) {
    if (readSpeechStatus()?.engine !== 'loaded') void load();
    return;
  }
  cancelVoiced();
  // Sent even when nothing seems loaded: a load asked for a moment ago has not reported yet, and main ignores a spare one.
  void window.chickadee?.speech.unload().catch(() => {});
}

export interface SpeakForMeInputs {
  enabled: boolean;
  onlyMuted: boolean;
  inRoom: boolean;
  deafened: boolean;
  muted: boolean;
  hasMic: boolean;
  packReady: boolean;
  engineFailed: boolean;
}

/** The composer's speaker icon and the rule under `voiceable`: null where it cannot apply, else the setting. */
export function speakForMeState(i: SpeakForMeInputs): 'on' | 'off' | null {
  if (!i.packReady || i.engineFailed || !i.inRoom || i.deafened || (i.onlyMuted && !i.muted && i.hasMic)) return null;
  return i.enabled ? 'on' : 'off';
}

export function voiceable(text: string): boolean {
  const status = readSpeechStatus();
  const state = speakForMeState({
    enabled: readSetting('speakForMe'),
    onlyMuted: readSetting('speakForMeOnlyMuted'),
    inRoom: readCurrentRoom() !== null,
    deafened: readDeafened(),
    muted: readMuted(),
    hasMic: readLocalCapture().mic !== null,
    packReady: status?.pack.state === 'ready',
    engineFailed: status?.engine === 'failed',
  });
  return state === 'on' && status?.engine === 'loaded' && voiceInput() !== null && text.trim() !== '' && meAction(text) === null;
}

export function enqueueVoiced(text: string): void {
  pending.push(text);
  while (pending.length > MAX_PENDING) pending.shift();
  void pump();
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const done = (): void => {
      clearTimeout(timer);
      cancelers.delete(done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    cancelers.add(done);
  });
}

function startBuffer(ctx: AudioContext, pcm: Float32Array, out: AudioNode, notBefore: number): { src: AudioBufferSourceNode; when: number; end: number } {
  const buffer = ctx.createBuffer(1, pcm.length, KITTEN_SAMPLE_RATE);
  buffer.getChannelData(0).set(pcm);
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.connect(out);
  const when = Math.max(ctx.currentTime + START_LEAD_S, notBefore);
  src.start(when);
  return { src, when, end: when + buffer.duration };
}

function armRing(ctx: AudioContext, when: number): void {
  if (!ringArmed) {
    ringArmed = true;
    startTimer = setTimeout(() => {
      startTimer = null;
      writeVoicedTransmit(true);
    }, Math.max(0, (when - ctx.currentTime) * 1000));
  }
  if (endTimer) clearTimeout(endTimer);
  const fire = (): void => {
    if (running) {
      endTimer = setTimeout(fire, 100);
      return;
    }
    endTimer = null;
    ringArmed = false;
    writeVoicedTransmit(false);
  };
  endTimer = setTimeout(fire, Math.max(0, (endOfLast - ctx.currentTime) * 1000) + RING_HOLD_MS);
}

async function playLine(text: string, mine: number): Promise<void> {
  const speech = window.chickadee?.speech;
  if (!speech) return;
  const chunks = await speech.prepare(applyPronunciations(speakLinks(text), readSetting('pronunciations')));
  if (mine !== seq) return;
  const voice = readSetting('speakForMeVoice');
  const { wire } = kittenVoice(voice);
  const rate = readSetting('speakForMeRate');
  const hearSelf = readSetting('speakForMeHearSelf');
  let gain: GainNode | null = null;
  let lastStart = 0;
  // A line's gain leaves the graph once its last chunk ends, or every spoken line would stay wired into the voice.
  const line = { scheduled: 0, ended: 0, done: false };
  const release = (): void => {
    if (line.done && line.ended === line.scheduled) gain?.disconnect();
  };
  for (const chunk of chunks) {
    const pcm = await speech.render(chunk.phonemes, chunk.length, wire, rate);
    if (mine !== seq) return;
    const ctx = getSharedAudioContext();
    const input = voiceInput();
    if (!ctx || !input) return;
    if (!pcm) continue;
    if (!gain) {
      gain = ctx.createGain();
      gain.gain.value = kittenLevel(voice);
      gain.connect(input);
      const monitor = ttsMonitor();
      if (monitor && hearSelf) gain.connect(monitor);
    }
    const { src, when, end } = startBuffer(ctx, pcm, gain, endOfLast);
    const g = gain;
    const entry = { src, gain: g };
    active.push(entry);
    line.scheduled += 1;
    src.onended = () => {
      active = active.filter((e) => e !== entry);
      src.disconnect();
      line.ended += 1;
      release();
    };
    endOfLast = end;
    lastStart = when;
    armRing(ctx, when);
  }
  line.done = true;
  release();
  const ctx = getSharedAudioContext();
  // The next line waits for this one to START, not to finish, so pending lines stay pending and there is no gap.
  if (lastStart && ctx) await waitMs(Math.max(0, (lastStart - ctx.currentTime) * 1000));
}

async function pump(): Promise<void> {
  if (running) return;
  running = true;
  try {
    while (pending.length > 0) {
      const text = pending.shift()!;
      try {
        await playLine(text, seq);
      } catch {
        // A failed line is dropped; the queue moves on.
      }
    }
  } finally {
    running = false;
  }
}

/** Drops everything queued, rendering or scheduled, and drops the ring. */
export function cancelVoiced(): void {
  seq += 1;
  pending.length = 0;
  for (const cancel of [...cancelers]) cancel();
  for (const { src, gain } of active) {
    try {
      src.stop();
    } catch {
      // Already ended.
    }
    src.disconnect();
    gain.disconnect();
  }
  active = [];
  endOfLast = 0;
  if (startTimer) clearTimeout(startTimer);
  if (endTimer) clearTimeout(endTimer);
  startTimer = endTimer = null;
  ringArmed = false;
  writeVoicedTransmit(false);
}

/** The TTS stop key: read-aloud, our own queue and a preview alike. */
export function stopAllSpeech(): void {
  cancelSpeech();
  cancelVoiced();
  stopKittenPreview();
}

export function stopKittenPreview(): void {
  previewSeq += 1;
  stopPreview();
}

function stopPreview(): void {
  for (const src of previewSources) {
    try {
      src.stop();
    } catch {
      // Already ended.
    }
    src.disconnect();
  }
  previewSources = [];
}

/** Plays a sample line (or `text`) in `voice` to our own ear only, never into the call. `onEnd` runs once it has played, failed or been cut. */
export async function previewKittenVoice(
  voice: KittenVoice,
  text?: string,
  rate = readSetting('speakForMeRate'),
  onEnd?: () => void,
): Promise<void> {
  const mine = (previewSeq += 1);
  previewOwner = mine;
  stopPreview();
  let end = 0;
  try {
    const speech = window.chickadee?.speech;
    if (!speech || !(await load()) || mine !== previewSeq) return;
    const chunks = await speech.prepare(text ?? PREVIEW_TEXT);
    const { wire } = kittenVoice(voice);
    for (const chunk of chunks) {
      if (mine !== previewSeq) return;
      const pcm = await speech.render(chunk.phonemes, chunk.length, wire, rate);
      const ctx = getSharedAudioContext();
      const monitor = ttsMonitor();
      if (mine !== previewSeq || !ctx || !monitor) return;
      if (!pcm) continue;
      const played = startBuffer(ctx, pcm, monitor, end);
      previewSources.push(played.src);
      end = played.end;
    }
  } catch {
    // A failed preview is silent.
  } finally {
    // Chunks play back to back, so the last one scheduled ends the line; stopPreview fires its onended too.
    const last = previewSources.at(-1);
    const ctx = getSharedAudioContext();
    if (mine === previewSeq && last && ctx && ctx.currentTime < end) last.onended = onEnd ?? null;
    else onEnd?.();
    if (previewOwner === mine) applyEngine();
  }
}

subscribeCurrentRoom(() => {
  cancelVoiced();
  applyEngine();
});
onSettingChange('speakForMe', (on) => {
  if (!on) cancelVoiced();
  applyEngine();
});
for (const key of ['chatTtsVoice', 'chatTts', 'chatEnabled', 'presenceTtsEnabled'] as const) onSettingChange(key, applyEngine);
subscribeDeafened(() => {
  if (readDeafened()) cancelVoiced();
});
// The pack turning ready is a load trigger; progress and engine pushes are not, or a failed engine would retry forever.
let packReady = readSpeechStatus()?.pack.state === 'ready';
subscribeSpeechStatus(() => {
  const ready = readSpeechStatus()?.pack.state === 'ready';
  if (ready && !packReady && wanted()) void load();
  packReady = ready;
});
applyEngine();
