import { useState } from 'react';
import type { SpaceInfo } from '@chickadee/shared';
import { useSetting } from '../../hooks/useSetting';
import { SpaceContextMenu } from './SpaceContextMenu';
import { contextMenuAnchor } from '../ContextMenu';
import { copyInviteCode } from '../../lib/spaceKey';

interface SpaceTilesProps {
  spaces: SpaceInfo[];
  /** Local stable userId — ownership is derived per space, since the context menu reaches Spaces we aren't in. */
  myUserId: string;
  onSelectSpace: (spaceId: string) => void;
  onSpaceSettings: (spaceId: string) => void;
  onDeleteSpace: (spaceId: string) => void;
  /** The list container's class; it is the scroller wherever one is wanted. */
  className: string;
}

/** The Space tile list and its right-click menu, shared by the dropdown grid and the no-Space home. */
export function SpaceTiles({
  spaces,
  myUserId,
  onSelectSpace,
  onSpaceSettings,
  onDeleteSpace,
  className,
}: SpaceTilesProps): React.JSX.Element {
  const [hideSpaceBanner] = useSetting('hideSpaceBanner');
  // Keyed by id, never by the SpaceInfo itself: an ownership transfer landing
  // while the menu is open would otherwise leave it on a captured record, and
  // its Delete-vs-Leave label with it.
  const [ctxMenu, setCtxMenu] = useState<{ spaceId: string; x: number; y: number } | null>(null);
  const ownsSpace = (s: SpaceInfo): boolean => !!myUserId && s.ownerId === myUserId;

  const openCtxMenu = (space: SpaceInfo) => (e: React.MouseEvent) => {
    e.preventDefault();
    setCtxMenu({ spaceId: space.id, ...contextMenuAnchor(e) });
  };

  const ctxSpace = ctxMenu ? spaces.find((s) => s.id === ctxMenu.spaceId) : null;

  return (
    <>
      <div className={className}>
        {spaces.map((s) => (
          <SpaceGridCard
            key={s.id}
            space={s}
            hideBanner={hideSpaceBanner}
            onClick={() => onSelectSpace(s.id)}
            onContextMenu={openCtxMenu(s)}
          />
        ))}
      </div>

      {/* Sibling of the list, not a child of it: inside SpaceSwitcher the full-screen
          backdrop is then a descendant of its container, so its outside-click handler
          reads clicks here as inside and its mouse-leave auto-close can't fire
          while the pointer is over the menu. */}
      {ctxMenu && ctxSpace && (
        <SpaceContextMenu
          menu={{ space: ctxSpace, x: ctxMenu.x, y: ctxMenu.y }}
          isOwned={ownsSpace(ctxSpace)}
          onSpaceSettings={onSpaceSettings}
          onCopyCode={() => copyInviteCode(ctxSpace, myUserId)}
          onDeleteSpace={onDeleteSpace}
          onClose={() => setCtxMenu(null)}
        />
      )}
    </>
  );
}

interface SpaceGridCardProps {
  space: SpaceInfo;
  /** "Hide space banner image" — a flat name-only chip in place of the thumbnail. */
  hideBanner: boolean;
  onClick: () => void;
  onContextMenu: (e: React.MouseEvent) => void;
}

function SpaceGridCard({ space, hideBanner, onClick, onContextMenu }: SpaceGridCardProps): React.JSX.Element {
  const [failedBanner, setFailedBanner] = useState<string | null>(null);
  const banner = !hideBanner && space.bannerDataUrl && space.bannerDataUrl !== failedBanner ? space.bannerDataUrl : null;

  return (
    <button
      type="button"
      className={`space-manage-grid-card${banner ? ' space-manage-grid-card--banner' : ''}${hideBanner ? ' space-manage-grid-card--compact' : ''}`}
      onClick={onClick}
      onContextMenu={onContextMenu}
      title={`Switch to ${space.name}`}
    >
      {banner && (
        <img
          src={banner}
          alt=""
          className="space-manage-grid-card__img"
          loading="lazy"
          decoding="async"
          onError={() => setFailedBanner(space.bannerDataUrl ?? null)}
        />
      )}
      <span className="space-manage-grid-card__name">{space.name}</span>
    </button>
  );
}
