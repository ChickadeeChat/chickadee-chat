import { useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Lock,
  LockOpen,
  LogOut,
  Plus,
  Settings,
  Trash2,
} from 'lucide-react';
import { sanitizeBannerDataUrl, type SpaceInfo } from '@chickadee/shared';
import { useDismissTimeout } from '../../hooks/useDismissTimeout';
import { useSetting } from '../../hooks/useSetting';
import { contrastInk, resolveAccentColor } from '../../lib/userColors';
import { SpaceContextMenu } from './SpaceContextMenu';
import { contextMenuAnchor } from '../ContextMenu';

function copySpaceCode(spaceId: string): void {
  if (window.chickadee?.writeClipboard) {
    void window.chickadee.writeClipboard(spaceId);
  } else {
    navigator.clipboard.writeText(spaceId);
  }
}

interface SpaceManagePanelProps {
  open: boolean;
  activeSpace?: SpaceInfo | null;
  /** Every space except the active one — the switch list. */
  otherSpaces: SpaceInfo[];
  /** Local stable userId — ownership is derived per space, since the context menu reaches Spaces we aren't in. */
  myUserId: string;
  canLockSpace?: boolean;
  spaceLocked?: boolean;
  onToggleSpaceLock?: (locked: boolean) => void;
  onSpaceSettings: (spaceId: string) => void;
  onDeleteSpace: (spaceId: string) => void;
  onSelectSpace: (spaceId: string) => void;
  onCreateSpace: () => void;
  onJoinSpace: () => void;
  /** Every action here closes the panel behind it. */
  onClose: () => void;
  /** Hovering Copy Space Code animates the typewriter on the banner title. */
  onHoverCopyCode?: (hovered: boolean) => void;
  /** Notifies banner when copied so the title also indicates copied state. */
  onCopyCode?: () => void;
}

/** Unified space dropdown below the banner: action row, space switcher, create/join. */
export function SpaceManagePanel({
  open,
  activeSpace,
  otherSpaces,
  myUserId,
  canLockSpace = false,
  spaceLocked = false,
  onToggleSpaceLock,
  onSpaceSettings,
  onDeleteSpace,
  onSelectSpace,
  onCreateSpace,
  onJoinSpace,
  onClose,
  onHoverCopyCode,
  onCopyCode,
}: SpaceManagePanelProps): React.JSX.Element {
  const [hideSpaceBanner] = useSetting('hideSpaceBanner');
  const [copied, setCopied] = useState(false);
  const [deleteArmed, setDeleteArmed] = useState(false);
  // Keyed by id, never by the SpaceInfo itself: an ownership transfer landing
  // while the menu is open would otherwise leave it on a captured record, and
  // its Delete-vs-Leave label with it.
  const [ctxMenu, setCtxMenu] = useState<{ spaceId: string; x: number; y: number } | null>(null);
  // The panel is always in the DOM (the reveal is a 0fr grid track, not an
  // unmount) and `loading="lazy"` does NOT save us there — measured on Chromium
  // 148: 8/8 lazy images inside a collapsed 0fr track load anyway, because a
  // zero-height element is not "below the viewport". So the grid exists only
  // while the menu does. Unmounting on the COLLAPSE's transitionend rather than
  // on `open` is what keeps the tiles on screen for that animation — dropped on
  // the flag, they vanish on the first frame and the footer jumps up behind them.
  const [gridMounted, setGridMounted] = useState(open);
  if (open && !gridMounted) setGridMounted(true);
  const ownsSpace = (s: SpaceInfo): boolean => !!myUserId && s.ownerId === myUserId;
  const isOwned = !!activeSpace && ownsSpace(activeSpace);
  const { arm: armDelete, cancel: cancelArmDelete } = useDismissTimeout(() => setDeleteArmed(false));

  const pick = (fn: () => void) => () => {
    fn();
    onClose();
  };

  const openCtxMenu = (space: SpaceInfo) => (e: React.MouseEvent) => {
    e.preventDefault();
    setCtxMenu({ spaceId: space.id, ...contextMenuAnchor(e) });
  };

  const ctxSpace = ctxMenu
    ? [activeSpace, ...otherSpaces].find((s) => s?.id === ctxMenu.spaceId)
    : null;

  function handleCopy(e: React.MouseEvent): void {
    e.stopPropagation();
    if (!activeSpace) return;
    copySpaceCode(activeSpace.id);
    setCopied(true);
    onCopyCode?.();
    setTimeout(() => setCopied(false), 1500);
  }

  function handleDeleteClick(e: React.MouseEvent): void {
    e.stopPropagation();
    if (!activeSpace) return;
    if (deleteArmed) {
      cancelArmDelete();
      setDeleteArmed(false);
      // Deliberately does NOT close: this row only ever leaves the ACTIVE
      // Space, which lands in the no-Space state where this menu is the next
      // step — closing would collapse it for a frame before it reopens.
      onDeleteSpace(activeSpace.id);
    } else {
      setDeleteArmed(true);
      armDelete(4000);
    }
  }

  return (
    <>
    <div
      className={`space-manage-panel${open ? ' space-manage-panel--open' : ''}`}
      inert={!open}
      onTransitionEnd={(e) => {
        if (e.propertyName === 'grid-template-rows' && !open) setGridMounted(false);
      }}
    >
      <div className="space-manage-panel__inner">
        <div className="space-manage-panel__card">
          {activeSpace && (
            <div
              className="space-manage-panel__actions"
              style={{ gridTemplateColumns: `repeat(${canLockSpace ? 4 : 3}, 1fr)` }}
            >
              <button
                type="button"
                className="space-manage-action-btn"
                onClick={pick(() => onSpaceSettings(activeSpace.id))}
                title="Space Settings"
                aria-label="Space Settings"
              >
                <Settings size={18} />
              </button>

              <button
                type="button"
                className="space-manage-action-btn"
                onClick={handleCopy}
                onMouseEnter={() => onHoverCopyCode?.(true)}
                onMouseLeave={() => onHoverCopyCode?.(false)}
                title={copied ? 'Copied!' : 'Copy Space Code'}
                aria-label="Copy Space Code"
              >
                {copied ? <Check size={18} style={{ color: 'var(--green)' }} /> : <Copy size={18} />}
              </button>

              {canLockSpace && onToggleSpaceLock && (
                <button
                  type="button"
                  className={`space-manage-action-btn${spaceLocked ? ' space-manage-action-btn--locked' : ''}`}
                  onClick={() => onToggleSpaceLock(!spaceLocked)}
                  title={spaceLocked ? 'Unlock Space' : 'Lock Space'}
                  aria-label={spaceLocked ? 'Unlock Space' : 'Lock Space'}
                >
                  {spaceLocked ? <Lock size={18} /> : <LockOpen size={18} />}
                </button>
              )}

              <button
                type="button"
                className={`space-manage-action-btn space-manage-action-btn--danger${deleteArmed ? ' space-manage-action-btn--armed' : ''}`}
                onClick={handleDeleteClick}
                title={deleteArmed ? (isOwned ? 'Confirm Delete Space' : 'Confirm Leave Space') : (isOwned ? 'Delete Space' : 'Leave Space')}
                aria-label={isOwned ? 'Delete Space' : 'Leave Space'}
              >
                {deleteArmed ? (
                  <AlertTriangle size={18} />
                ) : isOwned ? (
                  <Trash2 size={18} />
                ) : (
                  <LogOut size={18} />
                )}
              </button>
            </div>
          )}

          {gridMounted && (activeSpace || otherSpaces.length > 0 ? (
            <div className="space-manage-panel__grid">
              {activeSpace && (
                <SpaceGridCard
                  space={activeSpace}
                  isActive
                  hideBanner={hideSpaceBanner}
                  onClick={onClose}
                  onContextMenu={openCtxMenu(activeSpace)}
                />
              )}
              {otherSpaces.map((s) => (
                <SpaceGridCard
                  key={s.id}
                  space={s}
                  hideBanner={hideSpaceBanner}
                  onClick={pick(() => onSelectSpace(s.id))}
                  onContextMenu={openCtxMenu(s)}
                />
              ))}
            </div>
          ) : (
            <p className="space-manage-panel__empty">No spaces yet — create one, or join with an invite code.</p>
          ))}

          <div className="space-manage-panel__footer">
            <button type="button" className="btn btn--ghost btn--block space-manage-panel__footer-btn" onClick={pick(onCreateSpace)}>
              <Plus size={14} />
              <span>Create Space</span>
            </button>
            <button type="button" className="btn btn--ghost btn--block space-manage-panel__footer-btn" onClick={pick(onJoinSpace)}>
              <Plus size={14} />
              <span>Join Space</span>
            </button>
          </div>
        </div>
      </div>
    </div>

    {/* Sibling of the panel, not a child of it: the full-screen backdrop is then
        a descendant of SpaceSwitcher's container, so its outside-click handler
        reads clicks here as inside and its mouse-leave auto-close can't fire
        while the pointer is over the menu. */}
    {ctxMenu && ctxSpace && (
      <SpaceContextMenu
        menu={{ space: ctxSpace, x: ctxMenu.x, y: ctxMenu.y }}
        isOwned={ownsSpace(ctxSpace)}
        canLock={canLockSpace && ctxSpace.id === activeSpace?.id}
        locked={spaceLocked}
        onToggleLock={onToggleSpaceLock}
        onSpaceSettings={(id) => {
          onSpaceSettings(id);
          onClose();
        }}
        onCopyCode={copySpaceCode}
        onDeleteSpace={onDeleteSpace}
        onClose={() => setCtxMenu(null)}
      />
    )}
    </>
  );
}

interface SpaceGridCardProps {
  space: SpaceInfo;
  isActive?: boolean;
  /** "Hide space banner image" — a flat name-only chip in place of the thumbnail. */
  hideBanner: boolean;
  onClick: () => void;
  onContextMenu: (e: React.MouseEvent) => void;
}

function SpaceGridCard({ space, isActive = false, hideBanner, onClick, onContextMenu }: SpaceGridCardProps): React.JSX.Element {
  const [failedBanner, setFailedBanner] = useState<string | null>(null);
  const safeBanner = !hideBanner && space.bannerDataUrl && space.bannerDataUrl !== failedBanner
    ? sanitizeBannerDataUrl(space.bannerDataUrl)
    : null;
  // Same rule the Space Settings preview uses, and the re-validation the raw
  // `space.uiAccentColor` skipped — spaceSync stores whatever the wire sent.
  const fill = resolveAccentColor(space.uiAccentColor, space.id);

  return (
    <button
      type="button"
      className={`space-manage-grid-card${isActive ? ' space-manage-grid-card--active' : ''}${safeBanner ? ' space-manage-grid-card--banner' : ''}${hideBanner ? ' space-manage-grid-card--compact' : ''}`}
      style={{ '--space-fill': fill, color: contrastInk(fill) } as React.CSSProperties}
      onClick={onClick}
      onContextMenu={onContextMenu}
      title={isActive ? `${space.name} (Current Space)` : `Switch to ${space.name}`}
    >
      {safeBanner && (
        <img
          src={safeBanner}
          alt=""
          className="space-manage-grid-card__img"
          loading="lazy"
          decoding="async"
          onError={() => setFailedBanner(space.bannerDataUrl ?? null)}
        />
      )}
      {isActive && (
        <span className="space-manage-grid-card__check" aria-hidden="true">
          <Check size={12} strokeWidth={3} />
        </span>
      )}
      <span className="space-manage-grid-card__name">{space.name}</span>
    </button>
  );
}


