import { LogIn, Plus } from 'lucide-react';
import type { SpaceInfo } from '@chickadee/shared';
import { SpaceTiles } from './SpaceTiles';

interface SpaceHomeProps {
  spaces: SpaceInfo[];
  myUserId: string;
  onSelectSpace: (id: string) => void;
  onCreateSpace: () => void;
  onJoinSpace: () => void;
  onSpaceSettings: (id: string) => void;
  onDeleteSpace: (id: string) => void;
}

/** The sidebar with no active Space: every stored Space to pick from, Create/Join pinned below. */
export function SpaceHome({
  spaces,
  myUserId,
  onSelectSpace,
  onCreateSpace,
  onJoinSpace,
  onSpaceSettings,
  onDeleteSpace,
}: SpaceHomeProps): React.JSX.Element {
  return (
    <div className="space-home">
      <div className="sidebar__section-header">
        <span className="space-home__title">Spaces</span>
      </div>
      {spaces.length ? (
        <div className="edge-fade edge-fade--fill">
          <SpaceTiles
            className="space-home__list edge-fade__scroll"
            spaces={spaces}
            myUserId={myUserId}
            onSelectSpace={onSelectSpace}
            onSpaceSettings={onSpaceSettings}
            onDeleteSpace={onDeleteSpace}
          />
        </div>
      ) : (
        <p className="space-home__empty">Create a Space or join one with an invite code.</p>
      )}
      <div className="space-home__actions">
        <button
          type="button"
          className="space-manage-action-btn space-manage-action-btn--labeled space-home__action"
          onClick={onCreateSpace}
          title="Create Space"
          aria-label="Create Space"
        >
          <Plus size={16} />
          <span>Create</span>
        </button>
        <button
          type="button"
          className="space-manage-action-btn space-manage-action-btn--labeled space-home__action"
          onClick={onJoinSpace}
          title="Join Space"
          aria-label="Join Space"
        >
          <LogIn size={16} />
          <span>Join</span>
        </button>
      </div>
    </div>
  );
}
