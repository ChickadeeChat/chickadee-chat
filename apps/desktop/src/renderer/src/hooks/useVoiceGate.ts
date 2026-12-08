import { useCallback, useEffect, useRef } from 'react';
import { MicOff } from 'lucide-react';
import { readDeafened, useDeafened, writeDeafened } from '../lib/deafen';
import { setMicEnabled, useLocalCapture } from '../lib/localCapture';
import { readMicOff, readMuted, useMuted, writeMuted } from '../lib/mute';
import { micOpen, type VoiceGateState } from '../lib/voiceGate';
import type { SetMirror } from '../lib/localPeer';
import { notify } from '../lib/notify';
import { playCue } from '../lib/sfx';
import { readSetting, writeSetting } from '../lib/settings';
import { showToast } from '../lib/toasts';
import { readTransmitting, subscribeTransmitting } from '../lib/transmit';
import { useCurrentRoom } from './useCurrentRoom';
import { useSetting } from './useSetting';
import { useVoiceActivation } from './useVoiceActivation';
import type { KeybindAction } from './useKeybinds';

/** Speech this long into a muted mic counts as talking, not a cough or a key: the detector opens in 5 ms. */
export const MUTED_TALK_MS = 1500;
const MUTED_TALK_TOAST = 'muted-talk';

export interface VoiceGateArgs {
  setMirror: SetMirror;
}

/** Voice ⇄ Push-to-Talk, for every control that shows the mode. */
export function cycleInputMode(): void {
  writeSetting('inputMode', readSetting('inputMode') === 'voice' ? 'ptt' : 'voice');
}

export interface VoiceGate {
  toggleMute: () => void;
  toggleDeafen: () => void;
  /** The three voice rows of the keybind action table. */
  actions: Record<'pushToTalkKey' | 'muteKey' | 'deafenKey', KeybindAction>;
}

/**
 * The one owner of whether the mic is open. Push-to-talk, mute, deafen, the voice gate
 * and the mode all feed `micOpen`, and `apply()` is the only caller of
 * `setMicEnabled` left: nothing pushes the mic around and waits for an effect to
 * re-derive what it just did.
 *
 * The gate's own state is a ref rather than React state on purpose, and whether
 * we transmit lives in lib/transmit.ts: a voice-gate edge on a 50 Hz path
 * renders nothing but what shows it. `muted` and `deafened` live in lib/mute.ts and
 * lib/deafen.ts, which this hook alone writes, so code outside React can act on them.
 */
export function useVoiceGate({ setMirror }: VoiceGateArgs): VoiceGate {
  const room = useCurrentRoom();
  const inRoom = room !== null;
  const localStream = useLocalCapture((s) => s.mic);
  const muted = useMuted();
  const deafened = useDeafened();
  const [inputMode] = useSetting('inputMode');

  const stateRef = useRef<Omit<VoiceGateState, 'muted' | 'deafened'>>({ pttHeld: false, hangover: false, vadOpen: false });
  const modeRef = useRef(inputMode);
  modeRef.current = inputMode;

  const apply = useCallback(() => {
    setMicEnabled(micOpen({ ...stateRef.current, muted: readMuted(), deafened: readDeafened() }, modeRef.current));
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

  // Mute and deafen are master switches, so they drop every standing request to open:
  // a latched key, its hangover, and the voice gate's last state, which stops
  // running while either is on. Without that last one, unmuting or undeafening
  // re-derives from a stale open gate and transmits a blip before the gate restarts closed.
  const dropRequests = useCallback(() => {
    stateRef.current.pttHeld = false;
    stateRef.current.hangover = false;
    stateRef.current.vadOpen = false;
  }, []);

  const setMutedTo = useCallback((next: boolean) => {
    if (next) dropRequests();
    writeMuted(next);
    apply();
  }, [apply, dropRequests]);

  // What a hold-mode Mute or Deafen release restores (null between holds): a press
  // while already muted must not unmute on release, and a repeated press must not re-record.
  const beforeHoldRef = useRef<{ muted: boolean | null; deafened: boolean | null }>({ muted: null, deafened: null });

  const toggleDeafen = useCallback(() => {
    const next = !readDeafened();
    playCue(next ? 'deafen' : 'undeafen');
    if (next) dropRequests();
    writeDeafened(next);
    apply();
  }, [apply, dropRequests]);

  // While deafened the button reads Unmute, so a press undeafens too, under one cue (undeafen's, or unmute's when mute was on: useSfxEvents cues the intent edge).
  const toggleMute = useCallback(() => {
    if (readDeafened() && !readMuted()) return toggleDeafen();
    writeDeafened(false);
    setMutedTo(!readMuted());
  }, [setMutedTo, toggleDeafen]);

  const pttStart = useCallback(() => {
    if (readMicOff()) {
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
    if (readMicOff()) {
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
  const vadActive = inputMode === 'voice' && inRoom && !muted && !deafened;
  useVoiceActivation({
    active: vadActive,
    onVoiceChange: useCallback((open: boolean) => {
      stateRef.current.vadOpen = open;
      apply();
    }, [apply]),
  });

  // Talking into a muted mic: the same detector, run only while muted, says so once per mute with the cue a blocked
  // push-to-talk press plays, since the cue reaches someone in a game that covers the window, and, opted in, an OS toast
  // while unfocused, silent when the cue already sounded.
  const nudgeTimerRef = useRef<number | null>(null);
  const nudgedRef = useRef(false);
  const [mutedTalkWarning] = useSetting('mutedTalkWarning');
  const [notifyMutedTalk] = useSetting('notifyMutedTalk');
  const nudgeActive = (mutedTalkWarning || notifyMutedTalk) && inputMode === 'voice' && inRoom && muted && !deafened;
  useVoiceActivation({
    active: nudgeActive,
    onVoiceChange: useCallback((open: boolean) => {
      if (nudgeTimerRef.current != null) window.clearTimeout(nudgeTimerRef.current);
      nudgeTimerRef.current = !open ? null : window.setTimeout(() => {
        nudgeTimerRef.current = null;
        if (nudgedRef.current || !readMuted() || readDeafened()) return;
        nudgedRef.current = true;
        let cued = false;
        if (readSetting('mutedTalkWarning')) {
          cued = playCue('ptt-blocked');
          showToast("You're muted", { icon: MicOff });
        }
        if (!document.hasFocus()) notify('muted-talk', "You're muted", 'Nobody heard that.', { id: MUTED_TALK_TOAST, actions: ['Unmute'], silent: cued });
      }, MUTED_TALK_MS);
    }, []),
  });
  useEffect(
    () =>
      window.chickadee?.notifications.onAction((id, action) => {
        if (id === MUTED_TALK_TOAST && action === 0 && readMicOff()) toggleMute();
      }),
    [toggleMute],
  );
  useEffect(() => window.chickadee?.onTrayMute?.(toggleMute), [toggleMute]);
  useEffect(() => window.chickadee?.onTrayDeafen?.(toggleDeafen), [toggleDeafen]);
  // The cleanup is the reset: it runs on unmute and on every room change, a switch straight to another room included, but not on a deafen, so it stays once per mute.
  useEffect(
    () => () => {
      if (nudgedRef.current) window.chickadee?.notifications.close(MUTED_TALK_TOAST);
      nudgedRef.current = false;
    },
    [muted, room],
  );
  useEffect(() => {
    if (!nudgeActive) return;
    return () => {
      if (nudgeTimerRef.current != null) window.clearTimeout(nudgeTimerRef.current);
      nudgeTimerRef.current = null;
    };
  }, [nudgeActive, room]);

  // Re-derive rather than gate by hand: a mode change, the mic arriving at join
  // and the VAD stopping are all just another reason to ask `micOpen` again. A
  // stopped VAD reports nothing, so its last state is dropped here: left open by
  // leaving a room, it would open the next join's mic before the VAD restarts.
  useEffect(() => {
    if (!vadActive) stateRef.current.vadOpen = false;
    apply();
  }, [apply, inputMode, localStream, vadActive]);

  useEffect(() => setMirror('mic-state', { muted: muted || deafened }), [muted, deafened, setMirror]);

  // The transmit gate, not the intent: peers render the same speaking cue we do.
  useEffect(() => {
    const announce = (): void => setMirror('speaking-state', { speaking: readTransmitting() });
    announce();
    return subscribeTransmitting(announce);
  }, [setMirror]);

  useEffect(() => setMirror('deafen-state', { deafened }), [deafened, setMirror]);

  return {
    toggleMute,
    toggleDeafen,
    actions: {
      pushToTalkKey: { toggle: pttToggle, start: pttStart, stop: pttStop },
      muteKey: {
        toggle: toggleMute,
        start: () => {
          beforeHoldRef.current.muted ??= readMuted();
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
