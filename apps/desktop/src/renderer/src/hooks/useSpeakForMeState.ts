import { useDeafened } from '../lib/deafen';
import { useLocalCapture } from '../lib/localCapture';
import { useMuted } from '../lib/mute';
import { useSpeechStatus } from '../lib/speechStatus';
import { speakForMeState } from '../lib/voiceOut';
import { useCurrentRoom } from './useCurrentRoom';
import { useSetting } from './useSetting';

/** The composer's speaker icon: null when it cannot apply, else whether speak for me is on. */
export function useSpeakForMeState(): 'on' | 'off' | null {
  const [enabled] = useSetting('speakForMe');
  const [onlyMuted] = useSetting('speakForMeOnlyMuted');
  return speakForMeState({
    enabled,
    onlyMuted,
    inRoom: useCurrentRoom() !== null,
    deafened: useDeafened(),
    muted: useMuted(),
    hasMic: useLocalCapture((c) => c.mic !== null),
    packReady: useSpeechStatus((s) => s?.pack.state === 'ready'),
    engineFailed: useSpeechStatus((s) => s?.engine === 'failed'),
  });
}
