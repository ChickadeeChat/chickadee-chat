import type { CustomSfxSlot } from '@chickadee/shared';
import { getSharedAudioContext } from './audioContext';
import { loadAndDecodeSlot } from './customSfxPlayer';
import { readSetting } from './settings';
import { SFX_SLOTS, playSfx, setCustomSfxBuffer } from './sfx';

/**
 * The cue groups that play a local custom sound, the slot whose pick is in
 * flight (dialog + transcode), a failed pick's message, and the slot whose
 * preview is sounding. Purely local: no P2P or signaling involvement, unlike
 * the soundboard library.
 */
export interface CustomSfxState {
  slots: CustomSfxSlot[];
  busy: CustomSfxSlot | null;
  error: string | null;
  previewing: CustomSfxSlot | null;
}

const ERROR_MS = 3000;

let state: CustomSfxState = { slots: [], busy: null, error: null, previewing: null };
let previewSrc: AudioBufferSourceNode | null = null;
const listeners = new Set<() => void>();
let errorTimer: ReturnType<typeof setTimeout> | undefined;

export function readCustomSfx(): CustomSfxState {
  return state;
}

export function subscribeCustomSfx(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function write(patch: Partial<CustomSfxState>): void {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

async function hydrate(slot: CustomSfxSlot): Promise<void> {
  const ctx = getSharedAudioContext();
  if (!ctx) return;
  setCustomSfxBuffer(slot, await loadAndDecodeSlot(ctx, slot));
}

/**
 * Lists the slots that have a custom sound and decodes them, once at startup:
 * the files are the source of truth, so the list survives restarts. Returns the
 * cancel for an unmount that lands first.
 */
export function loadCustomSfx(): () => void {
  if (!window.chickadee) return () => {};
  let cancelled = false;
  void window.chickadee.customSfx.listSlots().then((slots) => {
    if (cancelled) return;
    write({ slots });
    for (const slot of slots) void hydrate(slot);
  });
  return () => {
    cancelled = true;
  };
}

export function chooseCustomSfx(slot: CustomSfxSlot): void {
  if (!window.chickadee) return;
  write({ busy: slot });
  void window.chickadee.customSfx.choose(slot).then(async (result) => {
    write({ busy: null });
    if (!result) return; // dialog cancelled
    if ('error' in result) {
      // A new message restarts the clock, as showToast does.
      clearTimeout(errorTimer);
      write({ error: `Couldn't process that file: ${result.error}` });
      errorTimer = setTimeout(() => write({ error: null }), ERROR_MS);
      return;
    }
    await hydrate(slot);
    if (!state.slots.includes(slot)) write({ slots: [...state.slots, slot] });
  });
}

export function resetCustomSfx(slot: CustomSfxSlot): void {
  if (state.previewing === slot) stopCustomSfxPreview();
  void window.chickadee?.customSfx.reset(slot).then(() => {
    setCustomSfxBuffer(slot, null);
    write({ slots: state.slots.filter((s) => s !== slot) });
  });
}

/**
 * Plays the slot's first cue over the same path a real trigger uses. Deliberately
 * playSfx, not playCue: auditioning must work while the group's toggle is off,
 * which is exactly when you are here to change it.
 */
export function previewCustomSfx(slot: CustomSfxSlot): void {
  stopCustomSfxPreview();
  // Null while the slot is still decoding: the synth fallback is too short to need a Stop.
  const src = playSfx(SFX_SLOTS[slot].cues[0], readSetting('sfxVolume'));
  if (!src) return;
  previewSrc = src;
  src.onended = () => {
    if (previewSrc !== src) return;
    previewSrc = null;
    write({ previewing: null });
  };
  write({ previewing: slot });
}

export function stopCustomSfxPreview(): void {
  if (!previewSrc) return;
  const src = previewSrc;
  previewSrc = null;
  src.stop();
  write({ previewing: null });
}
