import { Plus } from 'lucide-react';
import type { SpaceInfo } from '@chickadee/shared';
import { openModal } from '../../lib/modals';
import { SpaceTiles } from './SpaceTiles';

interface SpaceHomeProps {
  spaces: SpaceInfo[];
  myUserId: string;
  onSelectSpace: (id: string) => void;
  onDeleteSpace: (id: string) => void;
}

/** The sidebar with no active Space: every stored Space to pick from, Add Space right below. */
export function SpaceHome({
  spaces,
  myUserId,
  onSelectSpace,
  onDeleteSpace,
}: SpaceHomeProps): React.JSX.Element {
  return (
    <div className="space-home">
      <h2 className="space-home__header">
        <span className="space-header__name">Spaces</span>
        {spaces.length > 0 && <span className="space-home__count">{spaces.length}</span>}
      </h2>
      {spaces.length ? (
        <div className="edge-fade edge-fade--fill">
          <SpaceTiles
            className="space-home__list edge-fade__scroll"
            spaces={spaces}
            myUserId={myUserId}
            onSelectSpace={onSelectSpace}
            onDeleteSpace={onDeleteSpace}
          />
        </div>
      ) : (
        <p className="space-home__empty">Create a Space or join one with an invite code.</p>
      )}
      <button
        type="button"
        className="seg-btn space-manage-action-btn space-manage-action-btn--labeled space-home__add"
        onClick={() => openModal({ kind: 'spaceSetup', action: 'create' })}
        title="Add Space"
        aria-label="Add Space"
      >
        <Plus size={16} />
        <span>Add Space</span>
      </button>
    </div>
  );
}
