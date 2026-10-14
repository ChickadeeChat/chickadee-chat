import { memo } from 'react';
import { useOwnCustomStatus } from '../hooks/useCustomStatus';
import { useSelfUser } from '../hooks/useProfileSync';
import { useStageHolder } from '../hooks/useStage';
import { useRole } from '../lib/roles';
import { store } from '../lib/settings';
import { ParticipantTile } from './ParticipantTile';

interface SelfTileProps {
  cameraStream: MediaStream | null;
  cameraOn: boolean;
  muted: boolean;
  deafened: boolean;
  windowVisible: boolean;
  onSpotlight: () => void;
}

/** Our own tile. It selects our identity, crown, status and stage kind itself; App passes the mesh and mic state. */
export const SelfTile = memo(function SelfTile({ cameraStream, cameraOn, muted, deafened, windowVisible, onSpotlight }: SelfTileProps) {
  const { name, color, avatarUrl } = useSelfUser();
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
      muted={muted}
      deafened={deafened}
      cameraOn={cameraOn}
      cameraStream={cameraStream}
      cameraVideoId={cameraStream?.getVideoTracks()[0]?.id ?? null}
      onStage={myStageKind}
      windowVisible={windowVisible}
      showSpotlightButton={cameraOn && myStageKind == null}
      onSpotlight={onSpotlight}
    />
  );
});
