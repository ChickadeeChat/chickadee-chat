import { useState } from 'react';
import { AlertTriangle, Check, Copy, Lock, LockOpen, LogOut, Settings, Trash2 } from 'lucide-react';
import type { SpaceInfo } from '@chickadee/shared';
import { ContextMenu } from '../ContextMenu';
import { useDismissTimeout } from '../../hooks/useDismissTimeout';

interface SpaceContextMenuProps {
  menu: { space: SpaceInfo; x: number; y: number };
  /** Owner of THIS space, read from the `ownerId` every member mirrors — so it holds for a Space we aren't connected to. */
  isOwned: boolean;
  /** Lock rides the live socket, so only the connected Space ever offers it. */
  canLock?: boolean;
  locked?: boolean;
  onToggleLock?: (locked: boolean) => void;
  onSpaceSettings: (spaceId: string) => void;
  onCopyCode: (spaceId: string) => void;
  onDeleteSpace: (spaceId: string) => void;
  onClose: () => void;
}

/**
 * Right-click menu for a space tile: the banner's action row minus Lock, which
 * is the only one of the four that needs a live socket. The rest hold for a
 * Space we are not currently in — `deleteSpace` removes only this client's copy
 * and `SpaceSettingsModal` already gates its live-only tabs behind `isLive`.
 */
export function SpaceContextMenu({
  menu,
  isOwned,
  canLock = false,
  locked = false,
  onToggleLock,
  onSpaceSettings,
  onCopyCode,
  onDeleteSpace,
  onClose,
}: SpaceContextMenuProps): React.JSX.Element {
  const [copied, setCopied] = useState(false);
  const [deleteArmed, setDeleteArmed] = useState(false);
  // The action row shows its copied state on a button that stays put; a menu
  // item can only show it by outliving the click, so it closes itself instead.
  const { arm: armClose } = useDismissTimeout(onClose);
  const { arm: armDelete, cancel: cancelArmDelete } = useDismissTimeout(() => setDeleteArmed(false));

  const { space } = menu;

  return (
    <ContextMenu x={menu.x} y={menu.y} onClose={onClose}>
      <>
        <button
          className="menu-item"
          onClick={() => {
            onSpaceSettings(space.id);
            onClose();
          }}
        >
          <Settings size={13} />
          Space Settings
        </button>

        <button
          className="menu-item"
          onClick={() => {
            onCopyCode(space.id);
            setCopied(true);
            armClose(900);
          }}
        >
          {copied ? (
            <>
              <Check size={13} />
              Copied!
            </>
          ) : (
            <>
              <Copy size={13} />
              Copy Space Code
            </>
          )}
        </button>

        {canLock && onToggleLock && (
          <button
            className="menu-item"
            onClick={() => {
              onToggleLock(!locked);
              onClose();
            }}
          >
            {locked ? <LockOpen size={13} /> : <Lock size={13} />}
            {locked ? 'Unlock Space' : 'Lock Space'}
          </button>
        )}

        <button
          className={`menu-item menu-item--danger${deleteArmed ? ' menu-item--armed-danger' : ''}`}
          onClick={() => {
            if (deleteArmed) {
              cancelArmDelete();
              onClose();
              onDeleteSpace(space.id);
            } else {
              setDeleteArmed(true);
              armDelete(4000);
            }
          }}
        >
          {deleteArmed ? (
            <>
              <AlertTriangle size={13} />
              {isOwned ? 'Confirm delete?' : 'Confirm leave?'}
            </>
          ) : (
            <>
              {isOwned ? <Trash2 size={13} /> : <LogOut size={13} />}
              {isOwned ? 'Delete Space' : 'Leave Space'}
            </>
          )}
        </button>
      </>
    </ContextMenu>
  );
}
