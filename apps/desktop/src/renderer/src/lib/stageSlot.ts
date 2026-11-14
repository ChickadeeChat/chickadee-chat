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
// The kind of our latest non-force claim, which a `spotlight-busy` answers. Apart from `intent`, which a holder
// change can drop before the answer lands.
let waiting: StageKind | null = null;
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
  waiting = force ? null : kind;
  emit({ type: 'claim-spotlight', kind, force });
}

export function dropStageIntent(): void {
  intent = null;
}

/** For the claim the busy answer is for, and only while that capture still runs: confirming would take the stage with nothing to show. */
export function offerTakeover(holderName: string): void {
  const kind = waiting;
  waiting = null;
  const capture = readLocalCapture();
  if (kind && (kind === 'screen' ? capture.screen : capture.camera) != null) setTakeover({ kind, holderName });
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
  if (waiting === kind) waiting = null;
  if (takeover?.kind === kind) setTakeover(null);
}

export function cancelTakeover(): void {
  if (takeover?.kind === 'screen' && readLocalCapture().screen != null) stopScreenShare();
  setTakeover(null);
}

export function resetStageSlot(): void {
  intent = null;
  waiting = null;
  setTakeover(null);
}
