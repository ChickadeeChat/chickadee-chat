/**
 * Whether our mic is transmitting right now: its track exists and the voice
 * gate has it enabled, which is exactly what peers hear. lib/localCapture.ts is the
 * only writer. Render code reads it through `useTransmitting`; everything else
 * subscribes, so a voice-gate edge re-renders only what shows it.
 */
let transmitting = false;
const listeners = new Set<() => void>();

export function readTransmitting(): boolean {
  return transmitting;
}

export function subscribeTransmitting(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function writeTransmitting(next: boolean): void {
  if (next === transmitting) return;
  transmitting = next;
  for (const listener of listeners) listener();
}

/** Module state outlives a test, so a test that touches it starts from here. */
export function resetTransmitting(): void {
  writeTransmitting(false);
}
