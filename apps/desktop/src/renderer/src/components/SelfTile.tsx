import { memo } from 'react';
import { useOwnCustomStatus } from '../hooks/useCustomStatus';
import { useSelfUser } from '../hooks/useProfileSync';
import { useStageHolder } from '../hooks/useStage';
import { useRole } from '../lib/roles';
import { useLocalCapture } from '../lib/localCapture';
import { store } from '../lib/settings';
import { statusLineOf } from '../lib/customStatus';
import { usePlaying } from '../lib/playing';
import { useMicOff } from '../lib/mute';
import { useDeafened } from '../lib/deafen';
import { ParticipantTile } from './ParticipantTile';

interface SelfTileProps {
  windowVisible: boolean;
  hidden?: boolean;
}

/** Our own tile. It selects our identity, crown, status, camera and stage kind itself; it reads our mic state from its stores. */
export const SelfTile = memo(function SelfTile({ windowVisible, hidden }: SelfTileProps) {
  const cameraStream = useLocalCapture((s) => s.camera);
  const cameraOn = cameraStream != null;
  const { name, color, avatarUrl, status } = useSelfUser();
  const role = useRole(store.getUserId());
  const { customStatus } = useOwnCustomStatus();
  const line = statusLineOf(customStatus, usePlaying((s) => s.playing));
  const { myStageKind } = useStageHolder();
  const micOff = useMicOff();
  const deafened = useDeafened();
  return (
    <ParticipantTile
      isSelf
      displayName={name}
      color={color}
      avatarUrl={avatarUrl}
      role={role}
      statusEmoji={line.emoji}
      statusText={line.text}
      statusGame={line.game}
      statusOther={line.other}
      presenceStatus={status}
      muted={micOff}
      deafened={deafened}
      cameraOn={cameraOn}
      cameraStream={cameraStream}
      cameraVideoId={cameraStream?.getVideoTracks()[0]?.id ?? null}
      onStage={myStageKind}
      windowVisible={windowVisible && !hidden}
      hidden={hidden}
      showSpotlightButton={cameraOn && myStageKind == null}
    />
  );
});
