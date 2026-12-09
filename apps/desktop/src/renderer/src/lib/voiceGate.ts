import { readDeafened, writeDeafened } from './deafen';
import { setMicEnabled } from './localCapture';
import { readMicOff, readMuted, writeMuted } from './mute';
import { readSetting, writeSetting } from './settings';
import { playCue } from './sfx';
import type { KeybindAction } from '../hooks/useKeybinds';

/**
 * The one owner of whether the mic is open. Push-to-talk, mute, deafen, the voice gate and the mode all feed `micOpen`,
 * and `apply()` is the only caller of `setMicEnabled`: nothing pushes the mic around and waits for an effect to
 * re-derive what it just did. The gate's state is module state rather than React state on purpose, and whether we
 * transmit lives in lib/transmit.ts: a voice-gate edge on a 50 Hz path renders nothing but what shows it. `muted` and
 * `deafened` live in lib/mute.ts and lib/deafen.ts, which this module alone writes, so code outside React can act on them.
 * `hooks/useVoiceGate.ts` feeds it what only React knows.
 */

/**
 * Whether the mic transmits, as one expression.
 *
 * It used to be decided in seven places that each pushed `setMicEnabled` and
 * relied on a later effect to re-derive what they had just done. Every rule
 * those places enforced by hand is here instead: mute and deafen are master
 * switches, so a push-to-talk press while either is on opens nothing and
 * either cuts transmission in the same tick; a mode change re-derives rather
 * than needing its own gate; and a release hangover that outlives the intent that ended it is harmless,
 * since the flag it clears is one this already ignores.
 */
export interface VoiceGateState {
  /** The persistent mute intent: a master switch. */
  muted: boolean;
  /** Deafen closes the mic too, without touching the mute intent, so undeafening returns to whatever mute was. */
  deafened: boolean;
  /** The push-to-talk key or pad is down, or latched on in toggle mode. */
  pttHeld: boolean;
  /** The release hangover is still holding the mic open after a key came up. */
  hangover: boolean;
  /** Voice activation has the gate open. */
  vadOpen: boolean;
}

export function micOpen({ muted, deafened, pttHeld, hangover, vadOpen }: VoiceGateState, mode: 'voice' | 'ptt'): boolean {
  if (muted || deafened) return false;
  return mode === 'ptt' ? pttHeld || hangover : vadOpen;
}

const state: Omit<VoiceGateState, 'muted' | 'deafened'> = { pttHeld: false, hangover: false, vadOpen: false };
let releaseTimer: number | null = null;
// What a hold-mode Mute or Deafen release restores (null between holds): a press
// while already muted must not unmute on release, and a repeated press must not re-record.
const beforeHold: { muted: boolean | null; deafened: boolean | null } = { muted: null, deafened: null };

function apply(): void {
  setMicEnabled(micOpen({ ...state, muted: readMuted(), deafened: readDeafened() }, readSetting('inputMode')));
}

/** Arming cancels the pending one, or the first release would cut the second one's tail short. */
function armRelease(ms: number): void {
  if (releaseTimer != null) window.clearTimeout(releaseTimer);
  releaseTimer = window.setTimeout(() => {
    releaseTimer = null;
    state.hangover = false;
    apply();
  }, ms);
}

// Mute and deafen are master switches, so they drop every standing request to open:
// a latched key, its hangover, and the voice gate's last state, which stops
// running while either is on. Without that last one, unmuting or undeafening
// re-derives from a stale open gate and transmits a blip before the gate restarts closed.
function dropRequests(): void {
  state.pttHeld = false;
  state.hangover = false;
  state.vadOpen = false;
}

function setMutedTo(next: boolean): void {
  if (next) dropRequests();
  writeMuted(next);
  apply();
}

export function toggleDeafen(): void {
  const next = !readDeafened();
  playCue(next ? 'deafen' : 'undeafen');
  if (next) dropRequests();
  writeDeafened(next);
  apply();
}

// While deafened the button reads Unmute, so a press undeafens too, under one cue (undeafen's, or unmute's when mute was on: useSfxEvents cues the intent edge).
export function toggleSelfMute(): void {
  if (readDeafened() && !readMuted()) return toggleDeafen();
  writeDeafened(false);
  setMutedTo(!readMuted());
}

function pttStart(): void {
  if (readMicOff()) {
    playCue('ptt-blocked');
    return;
  }
  state.pttHeld = true;
  state.hangover = false;
  apply();
}

function pttStop(): void {
  state.pttHeld = false;
  // The hangover after the key comes up; 0 closes at once.
  const pttReleaseMs = readSetting('pttReleaseMs');
  if (pttReleaseMs <= 0) {
    state.hangover = false;
    apply();
    return;
  }
  // Holding the mic open past the key keeps the last syllable, which releasing
  // on it would otherwise clip.
  state.hangover = true;
  armRelease(pttReleaseMs);
  apply();
}

function pttToggle(): void {
  if (readMicOff()) {
    playCue('ptt-blocked');
    return;
  }
  state.pttHeld = !state.pttHeld;
  state.hangover = false;
  apply();
}

/** Voice ⇄ Push-to-Talk, for every control that shows the mode. */
export function cycleInputMode(): void {
  writeSetting('inputMode', readSetting('inputMode') === 'voice' ? 'ptt' : 'voice');
}

/** The three voice rows of the keybind action table. */
export const voiceKeybinds: Record<'pushToTalkKey' | 'muteKey' | 'deafenKey', KeybindAction> = {
  pushToTalkKey: { toggle: pttToggle, start: pttStart, stop: pttStop },
  muteKey: {
    toggle: toggleSelfMute,
    start: () => {
      beforeHold.muted ??= readMuted();
      setMutedTo(true);
    },
    stop: () => {
      setMutedTo(beforeHold.muted ?? false);
      beforeHold.muted = null;
    },
  },
  deafenKey: {
    toggle: toggleDeafen,
    start: () => {
      beforeHold.deafened ??= readDeafened();
      if (!readDeafened()) toggleDeafen();
    },
    stop: () => {
      if (readDeafened() !== (beforeHold.deafened ?? false)) toggleDeafen();
      beforeHold.deafened = null;
    },
  },
};

/** Voice activation's edges. */
export function setVadOpen(open: boolean): void {
  state.vadOpen = open;
  apply();
}

/** Ask again after a mode change, the mic arriving or the VAD stopping; a stopped VAD reports nothing, so its last state is dropped. */
export function regate(vadRunning: boolean): void {
  if (!vadRunning) state.vadOpen = false;
  apply();
}

/** Module state outlives a test, so a test that touches it starts closed again. */
export function resetVoiceGate(): void {
  if (releaseTimer != null) window.clearTimeout(releaseTimer);
  releaseTimer = null;
  dropRequests();
  beforeHold.muted = null;
  beforeHold.deafened = null;
}
