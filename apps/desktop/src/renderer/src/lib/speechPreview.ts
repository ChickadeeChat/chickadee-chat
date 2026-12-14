import { useSyncExternalStore } from 'react';
import type { KittenVoice, VoicePreference } from '@chickadee/shared';
import { createModuleStore } from './moduleStore';
import { cancelSpeech, previewVoice } from './tts';
import { previewKittenVoice, stopKittenPreview } from './voiceOut';

// One Test line at a time across both engines; `key` names the button that started it, so only that one shows Stop.
const current = createModuleStore<{ key: string; stop: () => void } | null>(null);

export function useSpeechPreview(key: string): boolean {
  return useSyncExternalStore(current.subscribe, () => current.read()?.key === key);
}

function start(key: string, play: (onEnd: () => void) => void, stop: () => void): void {
  stopSpeechPreview();
  const mine = { key, stop };
  current.write(mine);
  play(() => {
    if (current.read() === mine) current.write(null);
  });
}

export function stopSpeechPreview(): void {
  const entry = current.read();
  if (!entry) return;
  current.write(null);
  entry.stop();
}

/** A Windows voice group ('' the default voice), through the read-aloud queue. */
export function testWindowsVoice(key: string, voicePreference: VoicePreference, text?: string): void {
  start(key, (onEnd) => previewVoice(voicePreference, text, onEnd), cancelSpeech);
}

/** A voice pack voice, to our own ear only. */
export function testPackVoice(key: string, voice: KittenVoice, text?: string, rate?: number): void {
  start(key, (onEnd) => void previewKittenVoice(voice, text, rate, onEnd), stopKittenPreview);
}
