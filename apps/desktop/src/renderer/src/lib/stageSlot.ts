import { useSyncExternalStore } from 'react';
import { createModuleStore } from './moduleStore';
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
const takeover = createModuleStore<Takeover | null>(null);

export const readStageIntent = (): StageKind | null => intent;
export const readPendingTakeover = takeover.read;

export const subscribePendingTakeover = takeover.subscribe;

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
  if (kind && (kind === 'screen' ? capture.screen : capture.camera) != null) takeover.write({ kind, holderName });
}

export const spotlightCamera = (): void => claimStage('camera');

export function unspotlight(): void {
  intent = null;
  emit({ type: 'release-spotlight' });
}

export function confirmTakeover(): void {
  const held = takeover.read();
  if (!held) return;
  takeover.write(null);
  claimStage(held.kind, true);
}

/** The capture a take-over prompt asks about has ended, so there is nothing left to take the stage with. */
export function dropTakeover(kind: StageKind): void {
  if (waiting === kind) waiting = null;
  if (takeover.read()?.kind === kind) takeover.write(null);
}

export function cancelTakeover(): void {
  if (takeover.read()?.kind === 'screen' && readLocalCapture().screen != null) stopScreenShare();
  takeover.write(null);
}

export function resetStageSlot(): void {
  intent = null;
  waiting = null;
  takeover.write(null);
}
