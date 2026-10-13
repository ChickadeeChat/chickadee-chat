import { useState } from 'react';
import {
  Check,
  Copy,
  LogIn,
  Plus,
  Settings,
} from 'lucide-react';
import type { SpaceInfo } from '@chickadee/shared';
import { SpaceTiles } from './SpaceTiles';
import { useCopiedFlash } from '../../hooks/useCopiedFlash';
import { copyInviteCode } from '../../lib/spaceKey';

interface SpaceManagePanelProps {
  open: boolean;
  activeSpace?: SpaceInfo | null;
  /** Every space except the active one — the switch list. */
  otherSpaces: SpaceInfo[];
  /** Local stable userId — ownership is derived per space, since the context menu reaches Spaces we aren't in. */
  myUserId: string;
  onSpaceSettings: (spaceId: string) => void;
  onDeleteSpace: (spaceId: string) => void;
  onSelectSpace: (spaceId: string) => void;
  onCreateSpace: () => void;
  onJoinSpace: () => void;
  /** Every action here closes the panel behind it. */
  onClose: () => void;
  /** Hovering Copy Space Code animates the typewriter on the banner title. */
  onHoverCopyCode?: (hovered: boolean) => void;
  /** Copies and flashes the banner title too; resolves whether it copied. */
  onCopyCode?: () => Promise<boolean>;
}

/** Unified space dropdown below the banner: action row, space switcher, create/join. */
export function SpaceManagePanel({
  open,
  activeSpace,
  otherSpaces,
  myUserId,
  onSpaceSettings,
  onDeleteSpace,
  onSelectSpace,
  onCreateSpace,
  onJoinSpace,
  onClose,
  onHoverCopyCode,
  onCopyCode,
}: SpaceManagePanelProps): React.JSX.Element {
  const { copied, flash } = useCopiedFlash();
  // The panel is always in the DOM (the reveal is a 0fr grid track, not an
  // unmount) and `loading="lazy"` does NOT save us there — measured on Chromium
  // 148: 8/8 lazy images inside a collapsed 0fr track load anyway, because a
  // zero-height element is not "below the viewport". So the grid exists only
  // while the menu does. Unmounting on the COLLAPSE's transitionend rather than
  // on `open` is what keeps the tiles on screen for that animation — dropped on
  // the flag, they vanish on the first frame and the card collapses prematurely.
  const [gridMounted, setGridMounted] = useState(open);
  if (open && !gridMounted) setGridMounted(true);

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
            <div className="space-manage-panel__actions">
              <div className="space-manage-panel__actions-group">
                <button
                  type="button"
                  className="space-manage-action-btn space-manage-action-btn--labeled"
                  onClick={pick(onCreateSpace)}
                  title="Create Space"
                  aria-label="Create Space"
                >
                  <Plus size={16} />
                  <span>Create</span>
                </button>

                <button
                  type="button"
                  className="space-manage-action-btn space-manage-action-btn--labeled"
                  onClick={pick(onJoinSpace)}
                  title="Join Space"
                  aria-label="Join Space"
                >
                  <LogIn size={16} />
                  <span>Join</span>
                </button>
              </div>

              {activeSpace && (
                <div className="space-manage-panel__actions-group">
                  <button
                    type="button"
                    className="space-manage-action-btn space-manage-action-btn--icon"
                    onClick={handleCopy}
                    onMouseEnter={() => onHoverCopyCode?.(true)}
                    onMouseLeave={() => onHoverCopyCode?.(false)}
                    title={copied ? 'Copied!' : 'Copy Space Code'}
                    aria-label="Copy Space Code"
                  >
                    {copied ? <Check size={16} style={{ color: 'var(--green)' }} /> : <Copy size={16} />}
                  </button>

                  <button
                    type="button"
                    className="space-manage-action-btn space-manage-action-btn--icon"
                    onClick={pick(() => onSpaceSettings(activeSpace.id))}
                    title="Space Settings"
                    aria-label="Space Settings"
                  >
                    <Settings size={16} />
                  </button>
                </div>
              )}
            </div>

            {gridMounted && otherSpaces.length > 0 && (
              <SpaceTiles
                className="space-manage-panel__grid"
                spaces={otherSpaces}
                myUserId={myUserId}
                onSelectSpace={(id) => {
                  onSelectSpace(id);
                  onClose();
                }}
                onSpaceSettings={(id) => {
                  onSpaceSettings(id);
                  onClose();
                }}
                onDeleteSpace={onDeleteSpace}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
