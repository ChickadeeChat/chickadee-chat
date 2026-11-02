// Speak for me: typed lines are synthesized by the speech host (IPC) and mixed into our outgoing
// voice AFTER the gate, so mute, PTT and the VAD never gate them. Nothing here reads the mic.

import type { KittenVoice } from '@chickadee/shared';
import { getSharedAudioContext } from './audioContext';
import { meAction } from './chatCommands';
import { readCurrentRoom, subscribeCurrentRoom } from './currentRoom';
import { readDeafened, subscribeDeafened } from './deafen';
import { voiceInput } from './localCapture';
import { onSettingChange, readSetting } from './settings';
import { writeVoicedTransmit } from './transmit';
import { ttsMonitor } from './tts';

/** Each voice's RMS (dB) on one sentence, measured in scripts/g2p-lab/README.md "Engine host". */
export const KITTEN_VOICES: { id: KittenVoice; gender: 'female' | 'male'; rmsDb: number }[] = [
  { id: 'Bella', gender: 'female', rmsDb: -20.8 },
  { id: 'Jasper', gender: 'male', rmsDb: -20.9 },
  { id: 'Luna', gender: 'female', rmsDb: -20.3 },
  { id: 'Bruno', gender: 'male', rmsDb: -19.0 },
  { id: 'Rosie', gender: 'female', rmsDb: -21.7 },
  { id: 'Hugo', gender: 'male', rmsDb: -20.3 },
  { id: 'Kiki', gender: 'female', rmsDb: -20.6 },
  { id: 'Leo', gender: 'male', rmsDb: -17.6 },
];

const SAMPLE_RATE = 24000;
const TARGET_RMS_DB = -20;
const MAX_PENDING = 3;
const START_LEAD_S = 0.05;
const RING_HOLD_MS = 300; // gaps between chunks and lines must not flicker the ring
const PREVIEW_TEXT = 'This is how your messages will sound in the call.';

const sendGain = (voice: KittenVoice): number => {
  const rmsDb = KITTEN_VOICES.find((v) => v.id === voice)?.rmsDb ?? TARGET_RMS_DB;
  return 10 ** ((TARGET_RMS_DB - rmsDb) / 20);
};

let loaded = false;
let loadGen = 0;
let loadPromise: Promise<boolean> | null = null;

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
let previewSources: AudioBufferSourceNode[] = [];

const wanted = (): boolean => readSetting('speakForMe') && readCurrentRoom() !== null;

function ensureLoaded(): Promise<boolean> {
  if (loaded) return Promise.resolve(true);
  if (!loadPromise) {
    const gen = loadGen;
    loadPromise = (async () => {
      let ok = false;
      try {
        ok = (await window.chickadee?.speech.load()) ?? false;
      } catch {
        // Reads as not loaded.
      }
      if (gen !== loadGen) return false;
      loaded = ok;
      loadPromise = null;
      return ok;
    })();
  }
  return loadPromise;
}

/** Loaded while wanted (pre-warmed on join), unloaded when not: the host holds a model. */
function applyEngine(): void {
  if (wanted()) {
    if (!loaded) void ensureLoaded();
    return;
  }
  cancelVoiced();
  if (loaded || loadPromise) {
    loadGen += 1;
    loaded = false;
    loadPromise = null;
    void window.chickadee?.speech.unload().catch(() => {});
  }
}

export function voiceable(text: string): boolean {
  return (
    readSetting('speakForMe') &&
    loaded &&
    readCurrentRoom() !== null &&
    !readDeafened() &&
    voiceInput() !== null &&
    text.trim() !== '' &&
    meAction(text) === null
  );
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
  const buffer = ctx.createBuffer(1, pcm.length, SAMPLE_RATE);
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
  const chunks = await speech.prepare(text);
  if (mine !== seq) return;
  const voice = readSetting('speakForMeVoice');
  let gain: GainNode | null = null;
  let lastStart = 0;
  // A line's gain leaves the graph once its last chunk ends, or every spoken line would stay wired into the voice.
  const line = { scheduled: 0, ended: 0, done: false };
  const release = (): void => {
    if (line.done && line.ended === line.scheduled) gain?.disconnect();
  };
  for (const chunk of chunks) {
    const pcm = await speech.render(chunk.phonemes, chunk.length, voice);
    if (mine !== seq) return;
    const ctx = getSharedAudioContext();
    const input = voiceInput();
    if (!ctx || !input) return;
    if (!pcm) continue;
    if (!gain) {
      gain = ctx.createGain();
      gain.gain.value = sendGain(voice);
      gain.connect(input);
      const monitor = ttsMonitor();
      if (monitor) gain.connect(monitor);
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

/** Plays a sample line in `voice` to our own ear only, never into the call. */
export async function previewKittenVoice(voice: KittenVoice): Promise<void> {
  const mine = (previewSeq += 1);
  stopPreview();
  try {
    const speech = window.chickadee?.speech;
    if (!speech || !(await ensureLoaded()) || mine !== previewSeq) return;
    const chunks = await speech.prepare(PREVIEW_TEXT);
    let end = 0;
    for (const chunk of chunks) {
      if (mine !== previewSeq) return;
      const pcm = await speech.render(chunk.phonemes, chunk.length, voice);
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
    if (mine === previewSeq) applyEngine();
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
subscribeDeafened(() => {
  if (readDeafened()) cancelVoiced();
});
applyEngine();
