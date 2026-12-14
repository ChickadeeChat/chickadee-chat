import { createModuleStore, sameFields } from './moduleStore';

/**
 * Whether we are transmitting right now, which is what peers hear: the mic part (a
 * device mic is installed and the voice gate is open, written only by
 * lib/localCapture.ts) or the voiced part (typed speech is playing into the call,
 * written only by lib/voiceOut.ts). Render code reads it through `useTransmitting`;
 * everything else subscribes, so an edge re-renders only what shows it. The transmit
 * cue follows the mic part alone (`readMicTransmitting`).
 */
const transmit = createModuleStore({ mic: false, voiced: false }, sameFields);

export function readTransmitting(): boolean {
  const { mic, voiced } = transmit.read();
  return mic || voiced;
}

export function readMicTransmitting(): boolean {
  return transmit.read().mic;
}

export const subscribeTransmitting = transmit.subscribe;

export function writeTransmitting(next: boolean): void {
  transmit.write({ ...transmit.read(), mic: next });
}

export function writeVoicedTransmit(next: boolean): void {
  transmit.write({ ...transmit.read(), voiced: next });
}

/** Module state outlives a test, so a test that touches it starts from here. */
export function resetTransmitting(): void {
  transmit.write({ mic: false, voiced: false });
}
