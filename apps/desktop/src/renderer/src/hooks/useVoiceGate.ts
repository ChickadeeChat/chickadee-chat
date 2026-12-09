import { useCallback, useEffect, useRef } from 'react';
import { MicOff } from 'lucide-react';
import { readDeafened, useDeafened } from '../lib/deafen';
import { useLocalCapture } from '../lib/localCapture';
import { readMicOff, readMuted, useMuted } from '../lib/mute';
import { regate, setVadOpen, toggleDeafen, toggleSelfMute } from '../lib/voiceGate';
import type { SetMirror } from '../lib/localPeer';
import { notify } from '../lib/notify';
import { playCue } from '../lib/sfx';
import { readSetting } from '../lib/settings';
import { showToast } from '../lib/toasts';
import { readTransmitting, subscribeTransmitting } from '../lib/transmit';
import { useCurrentRoom } from './useCurrentRoom';
import { useSetting } from './useSetting';
import { useVoiceActivation } from './useVoiceActivation';

/** Speech this long into a muted mic counts as talking, not a cough or a key: the detector opens in 5 ms. */
export const MUTED_TALK_MS = 1500;
const MUTED_TALK_TOAST = 'muted-talk';

export interface VoiceGateArgs {
  setMirror: SetMirror;
}

/** Feeds the voice gate (lib/voiceGate.ts) what only React knows: the voice detector, the room, the mode and the mic; and sets the three mirrors and runs the muted-talk warning. */
export function useVoiceGate({ setMirror }: VoiceGateArgs): void {
  const room = useCurrentRoom();
  const inRoom = room !== null;
  const localStream = useLocalCapture((s) => s.mic);
  const muted = useMuted();
  const deafened = useDeafened();
  const [inputMode] = useSetting('inputMode');

  // The voice gate is an INPUT now, not a second writer of the mic. It restarts
  // closed whenever it goes active, which is what stops a stale open state
  // transmitting the moment the user switches back to voice or unmutes.
  const vadActive = inputMode === 'voice' && inRoom && !muted && !deafened;
  useVoiceActivation({ active: vadActive, onVoiceChange: setVadOpen });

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
        if (id === MUTED_TALK_TOAST && action === 0 && readMicOff()) toggleSelfMute();
      }),
    [],
  );
  useEffect(() => window.chickadee?.onTrayMute?.(toggleSelfMute), []);
  useEffect(() => window.chickadee?.onTrayDeafen?.(toggleDeafen), []);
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
  useEffect(() => regate(vadActive), [inputMode, localStream, vadActive]);

  useEffect(() => setMirror('mic-state', { muted: muted || deafened }), [muted, deafened, setMirror]);

  // The transmit gate, not the intent: peers render the same speaking cue we do.
  useEffect(() => {
    const announce = (): void => setMirror('speaking-state', { speaking: readTransmitting() });
    announce();
    return subscribeTransmitting(announce);
  }, [setMirror]);

  useEffect(() => setMirror('deafen-state', { deafened }), [deafened, setMirror]);
}
