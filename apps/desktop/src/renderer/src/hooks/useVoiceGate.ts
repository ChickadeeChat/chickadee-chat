import { useCallback, useEffect, useRef, useState } from 'react';
import { readDeafened, useDeafened, writeDeafened } from '../lib/deafen';
import { setMicEnabled, useLocalCapture } from '../lib/localCapture';
import { micOpen, type VoiceGateState } from '../lib/voiceGate';
import type { SetMirror } from '../lib/localPeer';
import { playCue } from '../lib/sfx';
import { readSetting, writeSetting } from '../lib/settings';
import { readTransmitting, subscribeTransmitting } from '../lib/transmit';
import { useSetting } from './useSetting';
import { useVoiceActivation } from './useVoiceActivation';
import type { KeybindAction } from './useKeybinds';

export interface VoiceGateArgs {
  inRoom: boolean;
  setMirror: SetMirror;
}

/** Voice ⇄ Push-to-Talk, for every control that shows the mode. */
export function cycleInputMode(): void {
  writeSetting('inputMode', readSetting('inputMode') === 'voice' ? 'ptt' : 'voice');
}

export interface VoiceGate {
  /** The mute INTENT, which is what the button and peers' mute icons show. */
  muted: boolean;
  /** The mute intent as of now, for a listener that runs before a render shows `muted`. */
  readMuted: () => boolean;
  deafened: boolean;
  toggleMute: () => void;
  toggleDeafen: () => void;
  /** The three voice rows of the keybind action table. */
  actions: Record<'pushToTalkKey' | 'muteKey' | 'deafenKey', KeybindAction>;
}

/**
 * The one owner of whether the mic is open. Push-to-talk, mute, the voice gate
 * and the mode all feed `micOpen`, and `apply()` is the only caller of
 * `setMicEnabled` left: nothing pushes the mic around and waits for an effect to
 * re-derive what it just did.
 *
 * The gate's own state is a ref rather than React state on purpose, and whether
 * we transmit lives in lib/transmit.ts: a voice-gate edge on a 50 Hz path
 * renders nothing but what shows it. `muted` is state because the UI renders it;
 * `deafened` lives in lib/deafen.ts, which this hook alone writes, so code outside
 * React can act on it.
 */
export function useVoiceGate({ inRoom, setMirror }: VoiceGateArgs): VoiceGate {
  const localStream = useLocalCapture((s) => s.mic);
  // Preferences seeded once, deliberately not remembered transients: mute is
  // edge-driven from four sources, so persisting the live state would silently
  // mute the next launch with nothing on screen saying why.
  const [muted, setMuted] = useState(() => readSetting('startMuted'));
  const deafened = useDeafened();
  const [inputMode] = useSetting('inputMode');

  const stateRef = useRef<VoiceGateState>({ muted, pttHeld: false, hangover: false, vadOpen: false });
  const modeRef = useRef(inputMode);
  modeRef.current = inputMode;

  const apply = useCallback(() => {
    setMicEnabled(micOpen(stateRef.current, modeRef.current));
  }, []);

  const releaseTimerRef = useRef<number | null>(null);
  /** Arming cancels the pending one, or the first release would cut the second one's tail short. */
  const armRelease = useCallback((ms: number) => {
    if (releaseTimerRef.current != null) window.clearTimeout(releaseTimerRef.current);
    releaseTimerRef.current = window.setTimeout(() => {
      releaseTimerRef.current = null;
      stateRef.current.hangover = false;
      apply();
    }, ms);
  }, [apply]);

  useEffect(() => () => {
    if (releaseTimerRef.current != null) window.clearTimeout(releaseTimerRef.current);
  }, []);

  const setMutedTo = useCallback((next: boolean) => {
    // Mute is the master switch, so it drops every standing request to open:
    // a latched key, its hangover, and the voice gate's last state, which stops
    // running while muted. Without that last one, unmuting re-derives from a
    // stale open gate and transmits a blip before the gate restarts closed.
    stateRef.current.muted = next;
    if (next) {
      stateRef.current.pttHeld = false;
      stateRef.current.hangover = false;
      stateRef.current.vadOpen = false;
    }
    setMuted(next);
    apply();
  }, [apply]);

  // What a hold-mode Mute or Deafen release restores (null between holds): a press
  // while already muted must not unmute on release, and a repeated press must not re-record.
  const beforeHoldRef = useRef<{ muted: boolean | null; deafened: boolean | null }>({ muted: null, deafened: null });

  const toggleMute = useCallback(() => setMutedTo(!stateRef.current.muted), [setMutedTo]);
  const readMuted = useCallback(() => stateRef.current.muted, []);

  const toggleDeafen = useCallback(() => {
    const next = !readDeafened();
    playCue(next ? 'deafen' : 'undeafen');
    writeDeafened(next);
  }, []);

  const pttStart = useCallback(() => {
    if (stateRef.current.muted) {
      playCue('ptt-blocked');
      return;
    }
    stateRef.current.pttHeld = true;
    stateRef.current.hangover = false;
    apply();
  }, [apply]);

  const pttStop = useCallback(() => {
    stateRef.current.pttHeld = false;
    // The hangover after the key comes up; 0 closes at once.
    const pttReleaseMs = readSetting('pttReleaseMs');
    if (pttReleaseMs <= 0) {
      stateRef.current.hangover = false;
      apply();
      return;
    }
    // Holding the mic open past the key keeps the last syllable, which releasing
    // on it would otherwise clip.
    stateRef.current.hangover = true;
    armRelease(pttReleaseMs);
    apply();
  }, [apply, armRelease]);

  const pttToggle = useCallback(() => {
    if (stateRef.current.muted) {
      playCue('ptt-blocked');
      return;
    }
    stateRef.current.pttHeld = !stateRef.current.pttHeld;
    stateRef.current.hangover = false;
    apply();
  }, [apply]);

  // The voice gate is an INPUT now, not a second writer of the mic. It restarts
  // closed whenever it goes active, which is what stops a stale open state
  // transmitting the moment the user switches back to voice or unmutes.
  const vadActive = inputMode === 'voice' && inRoom && !muted;
  useVoiceActivation({
    active: vadActive,
    onVoiceChange: useCallback((open: boolean) => {
      stateRef.current.vadOpen = open;
      apply();
    }, [apply]),
  });

  // Re-derive rather than gate by hand: a mode change, the mic arriving at join
  // and the VAD stopping are all just another reason to ask `micOpen` again. A
  // stopped VAD reports nothing, so its last state is dropped here: left open by
  // leaving a room, it would open the next join's mic before the VAD restarts.
  useEffect(() => {
    if (!vadActive) stateRef.current.vadOpen = false;
    apply();
  }, [apply, inputMode, localStream, vadActive]);

  useEffect(() => setMirror('mic-state', { muted }), [muted, setMirror]);

  // The transmit gate, not the intent: peers render the same speaking cue we do.
  useEffect(() => {
    const announce = (): void => setMirror('speaking-state', { speaking: readTransmitting() });
    announce();
    return subscribeTransmitting(announce);
  }, [setMirror]);

  useEffect(() => setMirror('deafen-state', { deafened }), [deafened, setMirror]);

  return {
    muted,
    readMuted,
    deafened,
    toggleMute,
    toggleDeafen,
    actions: {
      pushToTalkKey: { toggle: pttToggle, start: pttStart, stop: pttStop },
      muteKey: {
        toggle: toggleMute,
        start: () => {
          beforeHoldRef.current.muted ??= stateRef.current.muted;
          setMutedTo(true);
        },
        stop: () => {
          setMutedTo(beforeHoldRef.current.muted ?? false);
          beforeHoldRef.current.muted = null;
        },
      },
      deafenKey: {
        toggle: toggleDeafen,
        start: () => {
          beforeHoldRef.current.deafened ??= readDeafened();
          if (!readDeafened()) toggleDeafen();
        },
        stop: () => {
          if (readDeafened() !== (beforeHoldRef.current.deafened ?? false)) toggleDeafen();
          beforeHoldRef.current.deafened = null;
        },
      },
    },
  };
}
