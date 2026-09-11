import { useState } from 'react';
import { AlertTriangle, Check, Copy, LogOut, Settings } from 'lucide-react';
import type { SpaceInfo } from '@chickadee/shared';
import { ContextMenu } from '../ContextMenu';
import { useDismissTimeout } from '../../hooks/useDismissTimeout';

interface SpaceContextMenuProps {
  menu: { space: SpaceInfo; x: number; y: number };
  /** Owner of THIS space, read from the `ownerId` every member mirrors, so it holds for a Space we aren't connected to. */
  isOwned: boolean;
  onSpaceSettings: (spaceId: string) => void;
  onCopyCode: (spaceId: string) => void;
  onDeleteSpace: (spaceId: string) => void;
  onClose: () => void;
}

/**
 * Right-click menu for a space tile — every tile is a Space we are NOT in, so
 * nothing here needs the live socket. Owners manage the space via Space
 * Settings; non-owners also have a Leave Space action.
 */
export function SpaceContextMenu({
  menu,
  isOwned,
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

        {!isOwned && (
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
                Confirm leave?
              </>
            ) : (
              <>
                <LogOut size={13} />
                Leave Space
              </>
            )}
          </button>
        )}
      </>
    </ContextMenu>
  );
}
