import { useSetting } from '../../hooks/useSetting';
import { AddSpaceButton } from './AddSpaceButton';
import { SpaceTiles } from './SpaceTiles';

/** The sidebar with no active Space: every stored Space to pick from, Add Space right below. */
export function SpaceHome(): React.JSX.Element {
  const [spaces] = useSetting('spaces');
  return (
    <div className="space-home">
      <h2 className="space-home__header">
        <span className="space-header__name">Spaces</span>
      </h2>
      {spaces.length > 0 && (
        <div className="scroll-host scroll-host--fill">
          <SpaceTiles
            className="space-home__list"
            spaces={spaces}
          />
        </div>
      )}
      <AddSpaceButton className="space-home__add" />
    </div>
  );
}
