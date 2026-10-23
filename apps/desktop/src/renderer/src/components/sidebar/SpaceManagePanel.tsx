import { useState } from 'react';
import {
  Check,
  Lock,
  LockOpen,
  Plus,
  Settings,
  Unplug,
  UserPlus,
} from 'lucide-react';
import type { SpaceInfo } from '@chickadee/shared';
import { SpaceTiles } from './SpaceTiles';
import { useCopiedFlash } from '../../hooks/useCopiedFlash';
import { openModal } from '../../lib/modals';
import { copyInviteCode } from '../../lib/spaceKey';
import { switchSpace } from '../../lib/spaces';

interface SpaceManagePanelProps {
  open: boolean;
  activeSpace?: SpaceInfo | null;
  /** Every space except the active one: the switch list. */
  otherSpaces: SpaceInfo[];
  /** Local stable userId: ownership is derived per space, since the context menu reaches Spaces we aren't in. */
  myUserId: string;
  onDeleteSpace: (spaceId: string) => void;
  onSelectSpace: (spaceId: string) => void;
  /** Every action here closes the panel behind it. */
  onClose: () => void;
  /** Hovering Copy Space Code animates the typewriter on the banner title. */
  onHoverCopyCode?: (hovered: boolean) => void;
  /** Copies and flashes the banner title too; resolves whether it copied. */
  onCopyCode?: () => Promise<boolean>;
  /** Owner-only; the panel stays open so the state flips in place. */
  onToggleLock?: (locked: boolean) => void;
}

/** Unified space dropdown below the banner: action row for the active Space, the switcher grid, then Add Space. */
export function SpaceManagePanel({
  open,
  activeSpace,
  otherSpaces,
  myUserId,
  onDeleteSpace,
  onSelectSpace,
  onClose,
  onHoverCopyCode,
  onCopyCode,
  onToggleLock,
}: SpaceManagePanelProps): React.JSX.Element {
  const { copied, flash } = useCopiedFlash();
  // The panel is always in the DOM (the reveal is a 0fr grid track, not an
  // unmount) and `loading="lazy"` does NOT save us there: measured on Chromium
  // 148: 8/8 lazy images inside a collapsed 0fr track load anyway, because a
  // zero-height element is not "below the viewport". So the grid exists only
  // while the menu does. Unmounting on the COLLAPSE's transitionend rather than
  // on `open` is what keeps the tiles on screen for that animation: dropped on
  // the flag, they vanish on the first frame and the card collapses prematurely.
  const [gridMounted, setGridMounted] = useState(open);
  if (open && !gridMounted) setGridMounted(true);

  const locked = activeSpace?.locked ?? false;

  const pick = (fn: () => void) => () => {
    fn();
    onClose();
  };

  function handleCopy(e: React.MouseEvent): void {
    e.stopPropagation();
    if (!activeSpace) return;
    void flash(onCopyCode ? onCopyCode() : copyInviteCode(activeSpace, myUserId));
  }

  return (
    <div
      className={`space-manage-panel${open ? ' space-manage-panel--open' : ''}`}
      inert={!open}
      onTransitionEnd={(e) => {
        if (e.propertyName === 'grid-template-rows' && !open) setGridMounted(false);
      }}
    >
      <div className="edge-fade edge-fade--fill">
        <div className="space-manage-panel__inner edge-fade__scroll">
          <div className="space-manage-panel__card">
            {activeSpace && (
              <div className="space-manage-panel__actions">
                <div className="space-manage-panel__actions-group">
                  <button
                    type="button"
                    className="seg-btn space-manage-action-btn space-manage-action-btn--labeled"
                    onClick={handleCopy}
                    onMouseEnter={() => onHoverCopyCode?.(true)}
                    onMouseLeave={() => onHoverCopyCode?.(false)}
                    title={copied ? 'Copied!' : 'Copy invite code'}
                    aria-label="Invite"
                  >
                    {copied ? <Check size={16} style={{ color: 'var(--green)' }} /> : <UserPlus size={16} />}
                    <span>{copied ? 'Copied' : 'Invite'}</span>
                  </button>
                </div>

                <div className="space-manage-panel__actions-group">
                  {onToggleLock && activeSpace.ownerId === myUserId && (
                    <button
                      type="button"
                      className={`seg-btn space-manage-action-btn space-manage-action-btn--icon${locked ? ' seg-btn--active' : ''}`}
                      aria-pressed={locked}
                      onClick={() => onToggleLock(!locked)}
                      title={locked ? 'Unlock space' : 'Lock space'}
                      aria-label={locked ? 'Unlock space' : 'Lock space'}
                    >
                      {locked ? <Lock size={16} /> : <LockOpen size={16} />}
                    </button>
                  )}

                  <button
                    type="button"
                    className="seg-btn space-manage-action-btn space-manage-action-btn--icon"
                    onClick={pick(() => openModal({ kind: 'spaceSettings', spaceId: activeSpace.id }))}
                    title="Space Settings"
                    aria-label="Space Settings"
                  >
                    <Settings size={16} />
                  </button>

                  <button
                    type="button"
                    className="seg-btn space-manage-action-btn space-manage-action-btn--icon"
                    onClick={pick(() => switchSpace(null))}
                    title="Disconnect"
                    aria-label="Disconnect"
                  >
                    <Unplug size={16} />
                  </button>
                </div>
              </div>
            )}

            {gridMounted && otherSpaces.length > 0 && (
              <SpaceTiles
                className="space-manage-panel__grid"
                spaces={otherSpaces}
                myUserId={myUserId}
                onSelectSpace={(id) => {
                  onSelectSpace(id);
                  onClose();
                }}
                onDeleteSpace={onDeleteSpace}
              />
            )}

            <button
              type="button"
              className="seg-btn space-manage-action-btn space-manage-action-btn--labeled space-manage-panel__add"
              onClick={pick(() => openModal({ kind: 'spaceSetup', action: 'create' }))}
              title="Add Space"
              aria-label="Add Space"
            >
              <Plus size={16} />
              <span>Add Space</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
