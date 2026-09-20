import { useCallback, useEffect, useRef, useState } from 'react';
import type { ClientMessage } from '@chickadee/shared';
import { micOpen, type VoiceGateState } from '../lib/voiceGate';
import { playCue } from '../lib/sfx';
import { readSetting } from '../lib/settings';
import { useVoiceActivation } from './useVoiceActivation';
import type { KeybindAction } from './useKeybinds';

export interface VoiceGateArgs {
  inputMode: 'voice' | 'ptt';
  inRoom: boolean;
  /** Re-announces deafen on a room change, as the other mirrors re-announce on connect. */
  currentRoomId: string | null;
  /** Hangover after a push-to-talk key comes up; 0 closes at once. */
  pttReleaseMs: number;
  vadThreshold: number;
  vadReleaseMs: number;
  analyserNode: AnalyserNode | null;
  localStream: MediaStream | null;
  micEnabled: boolean;
  setMicEnabled: (on: boolean) => void;
  signalingStatus: string;
  send: (msg: ClientMessage) => void;
}

export interface VoiceGate {
  /** The mute INTENT, which is what the button and peers' mute icons show. */
  muted: boolean;
  deafened: boolean;
  /** Whether the mic is transmitting right now. */
  transmitting: boolean;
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
 * The gate's own state is a ref rather than React state on purpose. A voice-gate
 * edge already costs one render through `useLocalMedia`'s `micEnabled`, and
 * deriving through state would make it two on a 50 Hz path. `muted` and
 * `deafened` are state because the UI renders them.
 */
export function useVoiceGate({
  inputMode,
  inRoom,
  currentRoomId,
  pttReleaseMs,
  vadThreshold,
  vadReleaseMs,
  analyserNode,
  localStream,
  micEnabled,
  setMicEnabled,
  signalingStatus,
  send,
}: VoiceGateArgs): VoiceGate {
  // Preferences seeded once, deliberately not remembered transients: mute is
  // edge-driven from four sources, so persisting the live state would silently
  // mute the next launch with nothing on screen saying why.
  const [muted, setMuted] = useState(() => readSetting('startMuted'));
  const [deafened, setDeafened] = useState(() => readSetting('startDeafened'));

  const stateRef = useRef<VoiceGateState>({ muted, pttHeld: false, hangover: false, vadOpen: false });
  const modeRef = useRef(inputMode);
  modeRef.current = inputMode;
  const setMicEnabledRef = useRef(setMicEnabled);
  setMicEnabledRef.current = setMicEnabled;

  const apply = useCallback(() => {
    setMicEnabledRef.current(micOpen(stateRef.current, modeRef.current));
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

  const toggleMute = useCallback(() => setMutedTo(!stateRef.current.muted), [setMutedTo]);

  const toggleDeafen = useCallback(() => {
    setDeafened((d) => {
      playCue(d ? 'undeafen' : 'deafen');
      return !d;
    });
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
  }, [apply, armRelease, pttReleaseMs]);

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
  useVoiceActivation({
    active: inputMode === 'voice' && inRoom && !muted,
    threshold: vadThreshold,
    releaseMs: vadReleaseMs,
    analyserNode,
    onVoiceChange: useCallback((open: boolean) => {
      stateRef.current.vadOpen = open;
      apply();
    }, [apply]),
  });

  // Re-derive rather than gate by hand: a mode change and the mic arriving at
  // join are both just another reason to ask `micOpen` again.
  useEffect(() => {
    apply();
  }, [apply, inputMode, localStream]);

  useEffect(() => {
    if (signalingStatus === 'connected') send({ type: 'mic-state', muted });
  }, [muted, signalingStatus, send]);

  // The transmit gate, not the intent: peers render the same speaking cue we do.
  useEffect(() => {
    if (signalingStatus === 'connected') send({ type: 'speaking-state', speaking: micEnabled });
  }, [micEnabled, signalingStatus, send]);

  // One send site, keyed like its two siblings above. It used to be a toggle
  // that sent imperatively AND an effect that re-announced only a TRUE state,
  // so deafening put the same message on the wire twice; the cost of folding
  // them is one small message on a room change while not deafened.
  useEffect(() => {
    if (signalingStatus === 'connected') send({ type: 'deafen-state', deafened });
  }, [currentRoomId, signalingStatus, send, deafened]);

  return {
    muted,
    deafened,
    transmitting: micEnabled,
    toggleMute,
    toggleDeafen,
    actions: {
      pushToTalkKey: { toggle: pttToggle, start: pttStart, stop: pttStop },
      muteKey: { toggle: toggleMute, start: () => setMutedTo(true), stop: () => setMutedTo(false) },
      deafenKey: {
        toggle: toggleDeafen,
        start: () => { if (!deafened) toggleDeafen(); },
        stop: () => { if (deafened) toggleDeafen(); },
      },
    },
  };
}
