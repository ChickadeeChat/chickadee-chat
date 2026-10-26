import { memo } from 'react';
import { useOwnCustomStatus } from '../hooks/useCustomStatus';
import { useSelfUser } from '../hooks/useProfileSync';
import { useStageHolder } from '../hooks/useStage';
import { useRole } from '../lib/roles';
import { useLocalCapture } from '../lib/localCapture';
import { store } from '../lib/settings';
import { ParticipantTile } from './ParticipantTile';

interface SelfTileProps {
  muted: boolean;
  deafened: boolean;
  windowVisible: boolean;
  hidden?: boolean;
  onSpotlight: () => void;
}

/** Our own tile. It selects our identity, crown, status, camera and stage kind itself; App passes the mic state. */
export const SelfTile = memo(function SelfTile({ muted, deafened, windowVisible, hidden, onSpotlight }: SelfTileProps) {
  const cameraStream = useLocalCapture((s) => s.camera);
  const cameraOn = cameraStream != null;
  const { name, color, avatarUrl, status } = useSelfUser();
  const role = useRole(store.getUserId());
  const { customStatus } = useOwnCustomStatus();
  const { myStageKind } = useStageHolder();
  return (
    <ParticipantTile
      isSelf
      displayName={name}
      color={color}
      avatarUrl={avatarUrl}
      role={role}
      statusEmoji={customStatus?.emoji ?? ''}
      statusText={customStatus?.text ?? ''}
      presenceStatus={status}
      muted={muted}
      deafened={deafened}
      cameraOn={cameraOn}
      cameraStream={cameraStream}
      cameraVideoId={cameraStream?.getVideoTracks()[0]?.id ?? null}
      onStage={myStageKind}
      windowVisible={windowVisible && !hidden}
      hidden={hidden}
      showSpotlightButton={cameraOn && myStageKind == null}
      onSpotlight={onSpotlight}
    />
  );
});
