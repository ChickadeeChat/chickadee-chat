import { useDeafened } from '../lib/deafen';
import { useLocalCapture } from '../lib/localCapture';
import { useMuted } from '../lib/mute';
import { useSpeechLoaded } from '../lib/voiceOut';
import { useCurrentRoom } from './useCurrentRoom';
import { useSetting } from './useSetting';
import { useVoicePack } from './useVoicePack';

/** The composer's speaker icon: null when it cannot apply, else whether the next room line is spoken. */
export function useSpeakForMeState(): 'on' | 'off' | null {
  const [enabled] = useSetting('speakForMe');
  const [onlyMuted] = useSetting('speakForMeOnlyMuted');
  const inRoom = useCurrentRoom() !== null;
  const deafened = useDeafened();
  const muted = useMuted();
  const hasMic = useLocalCapture((c) => c.mic !== null);
  const engine = useSpeechLoaded();
  const packReady = useVoicePack().status?.state === 'ready';
  if (!packReady || !inRoom || deafened || (onlyMuted && !muted && hasMic)) return null;
  return enabled && engine ? 'on' : 'off';
}
