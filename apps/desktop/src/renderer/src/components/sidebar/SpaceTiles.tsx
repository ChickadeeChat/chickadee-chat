import { useState } from 'react';
import type { SpaceInfo } from '@chickadee/shared';
import { useSetting } from '../../hooks/useSetting';
import { useRowDrag } from '../../hooks/useRowDrag';
import { SpaceContextMenu } from './SpaceContextMenu';
import { contextMenuAnchor } from '../ContextMenu';
import { reorderSpace, switchSpace } from '../../lib/spaces';

interface SpaceTilesProps {
  spaces: SpaceInfo[];
  /** The list container's class; it is the scroller wherever one is wanted. */
  className: string;
  /** Runs after a tile switched to its Space. */
  onPick?: () => void;
  /** 'x' for the multi-column dropdown grid, where a drop lands left or right of a tile. */
  dropAxis?: 'x' | 'y';
}

/** The Space tile list, dragged to reorder, and its right-click menu, shared by the dropdown grid and the no-Space home. */
export function SpaceTiles({
  spaces,
  className,
  onPick,
  dropAxis = 'y',
}: SpaceTilesProps): React.JSX.Element {
  const [hideSpaceBanner] = useSetting('hideSpaceBanner');
  const { draggingId, over, onPointerDown } = useRowDrag('data-space-id', reorderSpace, dropAxis);
  // Keyed by id, never by the SpaceInfo itself: an ownership transfer landing
  // while the menu is open would otherwise leave it on a captured record, and
  // its Delete-vs-Leave label with it.
  const [ctxMenu, setCtxMenu] = useState<{ spaceId: string; x: number; y: number } | null>(null);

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
            dragging={draggingId === s.id}
            dropEdge={over?.id === s.id ? (over.after ? 'after' : 'before') : null}
            onPointerDown={(e) => onPointerDown?.(s.id, e)}
            onClick={() => {
              switchSpace(s.id);
              onPick?.();
            }}
            onContextMenu={openCtxMenu(s)}
          />
        ))}
      </div>

      {/* Sibling of the list, not a child of it: inside SpaceSwitcher the full-screen
          backdrop is then a descendant of its container, so its outside-click handler
          reads clicks here as inside. */}
      {ctxMenu && ctxSpace && (
        <SpaceContextMenu
          menu={{ space: ctxSpace, x: ctxMenu.x, y: ctxMenu.y }}
          onClose={() => setCtxMenu(null)}
        />
      )}
    </>
  );
}

interface SpaceGridCardProps {
  space: SpaceInfo;
  /** "Hide space banner image": a flat name-only chip in place of the thumbnail. */
  hideBanner: boolean;
  dragging: boolean;
  dropEdge: 'before' | 'after' | null;
  onPointerDown: (e: React.PointerEvent) => void;
  onClick: () => void;
  onContextMenu: (e: React.MouseEvent) => void;
}

function SpaceGridCard({ space, hideBanner, dragging, dropEdge, onPointerDown, onClick, onContextMenu }: SpaceGridCardProps): React.JSX.Element {
  const [failedBanner, setFailedBanner] = useState<string | null>(null);
  const banner = !hideBanner && space.bannerDataUrl && space.bannerDataUrl !== failedBanner ? space.bannerDataUrl : null;

  return (
    <button
      type="button"
      data-space-id={space.id}
      className={`space-manage-grid-card${banner ? ' space-manage-grid-card--banner' : ''}${hideBanner ? ' space-manage-grid-card--compact' : ''}${dragging ? ' space-manage-grid-card--dragging' : ''}${dropEdge ? ` space-manage-grid-card--drop-${dropEdge}` : ''}`}
      onPointerDown={onPointerDown}
      onClick={onClick}
      onContextMenu={onContextMenu}
      title={`Switch to ${space.name}`}
    >
      {banner && (
        <img
          src={banner}
          alt=""
          className="space-manage-grid-card__img"
          // A native image drag would cancel the pointer drag that reorders the tile.
          draggable={false}
          loading="lazy"
          decoding="async"
          onError={() => setFailedBanner(space.bannerDataUrl ?? null)}
        />
      )}
      <span className="space-manage-grid-card__name">{space.name}</span>
    </button>
  );
}
