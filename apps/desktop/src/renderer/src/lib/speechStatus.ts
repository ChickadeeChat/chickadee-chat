// Speak for me's voice pack and engine as main reports them: main owns both, this is the window's one copy.

import type { SpeechStatus } from '../../../ipc/channels';
import { useSlice } from '../hooks/useSlice';
import { writeSetting } from './settings';

let status: SpeechStatus | null = null;
const listeners = new Set<() => void>();

function set(next: SpeechStatus): void {
  status = next;
  for (const listener of listeners) listener();
}

/** Null until main first answers. */
export const readSpeechStatus = (): SpeechStatus | null => status;

export function subscribeSpeechStatus(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useSpeechStatus<T>(select: (status: SpeechStatus | null) => T, isEqual?: (a: T, b: T) => boolean): T {
  return useSlice(subscribeSpeechStatus, readSpeechStatus, select, isEqual);
}

export const downloadVoicePack = (): Promise<void> => window.chickadee?.speech.downloadPack() ?? Promise.resolve();

/** Turns speak for me off first, so no key or Import leaves it on with no pack. */
export function removeVoicePack(): Promise<void> {
  writeSetting('speakForMe', false);
  return window.chickadee?.speech.removePack() ?? Promise.resolve();
}

const speech = window.chickadee?.speech;
speech?.onStatus(set);
// A push that landed first is newer than this answer.
void speech?.status().then((first) => {
  if (!status) set(first);
});
