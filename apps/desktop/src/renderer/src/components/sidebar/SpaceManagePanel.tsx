import {
  Check,
  Lock,
  LockOpen,
  Send,
  Settings,
  Unplug,
  UserPlus,
} from 'lucide-react';
import type { SpaceInfo } from '@chickadee/shared';
import { SpaceTiles } from './SpaceTiles';
import { useCopiedFlash } from '../../hooks/useCopiedFlash';
import { openModal } from '../../lib/modals';
import { AddSpaceButton } from './AddSpaceButton';
import { ownsSpace } from '../../lib/spaceRecord';
import { setSpaceSwitch, switchSpace } from '../../lib/spaces';

interface SpaceManagePanelProps {
  open: boolean;
  activeSpace?: SpaceInfo | null;
  /** Every space except the active one: the switch list. */
  otherSpaces: SpaceInfo[];
  /** Every action here closes the panel behind it. */
  onClose: () => void;
  /** Copies the invite code, or with `withPage` the invite message; resolves whether it copied. */
  onCopyCode: (withPage?: boolean) => Promise<boolean>;
}

/** Unified space dropdown below the banner: action row for the active Space, the switcher grid, then Add Space. */
export function SpaceManagePanel({
  open,
  activeSpace,
  otherSpaces,
  onClose,
  onCopyCode,
}: SpaceManagePanelProps): React.JSX.Element {
  const { copied, flash } = useCopiedFlash();
  const { copied: messageCopied, flash: flashMessage } = useCopiedFlash();
  const locked = activeSpace?.locked ?? false;

  const pick = (fn: () => void) => () => {
    fn();
    onClose();
  };

  function handleCopy(e: React.MouseEvent, withPage?: boolean): void {
    e.stopPropagation();
    if (!activeSpace) return;
    void (withPage ? flashMessage : flash)(onCopyCode(withPage));
  }

  return (
    <div
      className={`space-manage-panel${open ? ' space-manage-panel--open' : ''}`}
      inert={!open}
    >
      <div className="scroll-host scroll-host--fill">
        <div className="space-manage-panel__inner">
          {activeSpace && (
            <div className="space-manage-panel__actions">
              <div className="space-manage-panel__actions-group">
                <button
                  type="button"
                  className="seg-btn space-manage-action-btn space-manage-action-btn--labeled"
                  onClick={(e) => handleCopy(e)}
                  title={copied ? 'Copied!' : 'Copy invite code'}
                  aria-label="Invite Code"
                >
                  {copied ? <Check size={16} style={{ color: 'var(--green)' }} /> : <UserPlus size={16} />}
                  <span>{copied ? 'Copied' : 'Invite Code'}</span>
                </button>

                <button
                  type="button"
                  className="seg-btn space-manage-action-btn space-manage-action-btn--icon"
                  onClick={(e) => handleCopy(e, true)}
                  title={messageCopied ? 'Copied!' : 'Copy invite message'}
                  aria-label="Copy invite message"
                >
                  {messageCopied ? <Check size={16} style={{ color: 'var(--green)' }} /> : <Send size={16} />}
                </button>
              </div>

              <div className="space-manage-panel__actions-group">
                {ownsSpace(activeSpace) && (
                  <button
                    type="button"
                    className={`seg-btn space-manage-action-btn space-manage-action-btn--icon${locked ? ' seg-btn--active' : ''}`}
                    aria-pressed={locked}
                    onClick={() => setSpaceSwitch('locked', !locked)}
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

          {/* Lazy images in the collapsed 0fr track load anyway (measured, Chromium 148), so the grid exists only while open. */}
          {open && otherSpaces.length > 0 && (
            <div className="scroll-host scroll-host--fill space-manage-panel__grid-host">
              <SpaceTiles
                className="space-manage-panel__grid"
                spaces={otherSpaces}
                onPick={onClose}
                dropAxis="x"
              />
            </div>
          )}

          <AddSpaceButton onPick={onClose} />
        </div>
      </div>
    </div>
  );
}
