import { useSyncExternalStore } from 'react';
import type { KittenVoice, VoicePreference } from '@chickadee/shared';
import { cancelSpeech, previewVoice } from './tts';
import { previewKittenVoice, stopKittenPreview } from './voiceOut';

// One Test line at a time across both engines; `key` names the button that started it, so only that one shows Stop.
let current: { key: string; stop: () => void } | null = null;
const listeners = new Set<() => void>();

function set(next: typeof current): void {
  current = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useSpeechPreview(key: string): boolean {
  return useSyncExternalStore(subscribe, () => current?.key === key);
}

function start(key: string, play: (onEnd: () => void) => void, stop: () => void): void {
  stopSpeechPreview();
  const mine = { key, stop };
  set(mine);
  play(() => {
    if (current === mine) set(null);
  });
}

export function stopSpeechPreview(): void {
  if (!current) return;
  const { stop } = current;
  set(null);
  stop();
}

/** A Windows voice group ('' the default voice), through the read-aloud queue. */
export function testWindowsVoice(key: string, voicePreference: VoicePreference, text?: string): void {
  start(key, (onEnd) => previewVoice(voicePreference, text, onEnd), cancelSpeech);
}

/** A voice pack voice, to our own ear only. */
export function testPackVoice(key: string, voice: KittenVoice, text?: string, rate?: number): void {
  start(key, (onEnd) => void previewKittenVoice(voice, text, rate, onEnd), stopKittenPreview);
}
