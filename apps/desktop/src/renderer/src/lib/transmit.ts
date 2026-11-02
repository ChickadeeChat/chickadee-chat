/**
 * Whether we are transmitting right now, which is what peers hear: the mic part (a
 * device mic is installed and the voice gate is open, written only by
 * lib/localCapture.ts) or the voiced part (typed speech is playing into the call,
 * written only by lib/voiceOut.ts). Render code reads it through `useTransmitting`;
 * everything else subscribes, so an edge re-renders only what shows it. The transmit
 * cue follows the mic part alone (`readMicTransmitting`).
 */
let mic = false;
let voiced = false;
const listeners = new Set<() => void>();

export function readTransmitting(): boolean {
  return mic || voiced;
}

export function readMicTransmitting(): boolean {
  return mic;
}

export function subscribeTransmitting(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function writeTransmitting(next: boolean): void {
  if (next === mic) return;
  mic = next;
  for (const listener of listeners) listener();
}

export function writeVoicedTransmit(next: boolean): void {
  if (next === voiced) return;
  voiced = next;
  for (const listener of listeners) listener();
}

/** Module state outlives a test, so a test that touches it starts from here. */
export function resetTransmitting(): void {
  writeTransmitting(false);
  writeVoicedTransmit(false);
}
