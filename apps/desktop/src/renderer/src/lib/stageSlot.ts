import { useSyncExternalStore } from 'react';
import { emit } from './outbox';
import { readLocalCapture, stopScreenShare } from './localCapture';
import type { StageKind } from './stage';

interface Takeover {
  kind: StageKind;
  holderName: string;
}

// Our intent to hold the stage (survives a reconnect/room-switch, which clears
// the server-side slot). Separate from the authoritative holder state, and not
// rendered, so not subscribable.
let intent: StageKind | null = null;
// Set when our (non-force) claim lost to the current holder.
let takeover: Takeover | null = null;
const listeners = new Set<() => void>();

function setTakeover(next: Takeover | null): void {
  takeover = next;
  for (const listener of listeners) listener();
}

export const readStageIntent = (): StageKind | null => intent;
export const readPendingTakeover = (): Takeover | null => takeover;

export function subscribePendingTakeover(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const usePendingTakeover = (): Takeover | null => useSyncExternalStore(subscribePendingTakeover, readPendingTakeover);

/** `force` takes the stage over from the current holder. */
export function claimStage(kind: StageKind, force?: boolean): void {
  intent = kind;
  emit({ type: 'claim-spotlight', kind, force });
}

export function dropStageIntent(): void {
  intent = null;
}

export function offerTakeover(holderName: string): void {
  setTakeover({ kind: intent ?? 'screen', holderName });
}

export const spotlightCamera = (): void => claimStage('camera');

export function unspotlight(): void {
  intent = null;
  emit({ type: 'release-spotlight' });
}

export function confirmTakeover(): void {
  if (!takeover) return;
  const { kind } = takeover;
  setTakeover(null);
  claimStage(kind, true);
}

/** The capture a take-over prompt asks about has ended, so there is nothing left to take the stage with. */
export function dropTakeover(kind: StageKind): void {
  if (takeover?.kind === kind) setTakeover(null);
}

export function cancelTakeover(): void {
  if (takeover?.kind === 'screen' && readLocalCapture().screen != null) stopScreenShare();
  setTakeover(null);
}

export function resetStageSlot(): void {
  intent = null;
  setTakeover(null);
}
