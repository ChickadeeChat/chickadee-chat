import { useState } from 'react';
import { AlertTriangle, Check, Copy, Lock, LockOpen, LogIn, LogOut, Plus, Settings } from 'lucide-react';
import type { SpaceInfo } from '@chickadee/shared';
import { ContextMenu } from '../ContextMenu';
import { useDismissTimeout } from '../../hooks/useDismissTimeout';

interface SpaceContextMenuProps {
  menu: { space: SpaceInfo; x: number; y: number };
  /** Owner of THIS space, read from the `ownerId` every member mirrors, so it holds for a Space we aren't connected to. */
  isOwned: boolean;
  onSpaceSettings: (spaceId: string) => void;
  onCopyCode: (spaceId: string) => void;
  onDeleteSpace?: (spaceId: string) => void;
  onClose: () => void;
  /** Whether this menu was opened on the active space header. */
  isHeader?: boolean;
  /** Whether the active space is locked. */
  locked?: boolean;
  onToggleLock?: (locked: boolean) => void;
  onCreateSpace?: () => void;
  onJoinSpace?: () => void;
}

/**
 * Right-click menu for a space: opened either from the active space header
 * (Space Settings, Lock, Copy Space Code, Create, Join) or from a space tile in
 * the management grid (Space Settings, Copy, and Leave Space for non-owners).
 */
export function SpaceContextMenu({
  menu,
  isOwned,
  onSpaceSettings,
  onCopyCode,
  onDeleteSpace,
  onClose,
  isHeader = false,
  locked = false,
  onToggleLock,
  onCreateSpace,
  onJoinSpace,
}: SpaceContextMenuProps): React.JSX.Element {
  const [copied, setCopied] = useState(false);
  const [deleteArmed, setDeleteArmed] = useState(false);
  const { arm: armClose } = useDismissTimeout(onClose);
  const { arm: armDelete, cancel: cancelArmDelete } = useDismissTimeout(() => setDeleteArmed(false));

  const { space } = menu;

  const handleCopy = (): void => {
    onCopyCode(space.id);
    setCopied(true);
    armClose(900);
  };

  if (isHeader) {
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
            <Settings size={14} />
            Space Settings
          </button>

          {isOwned && onToggleLock && (
            <button
              className="menu-item"
              onClick={() => {
                onToggleLock(!locked);
                onClose();
              }}
            >
              {locked ? <LockOpen size={14} /> : <Lock size={14} />}
              {locked ? 'Unlock space' : 'Lock space'}
            </button>
          )}

          <hr className="ctx-menu__divider" />

          <button className="menu-item" onClick={handleCopy}>
            {copied ? (
              <>
                <Check size={14} />
                Copied!
              </>
            ) : (
              <>
                <Copy size={14} />
                Copy Space Code
              </>
            )}
          </button>

          {(onCreateSpace || onJoinSpace) && <hr className="ctx-menu__divider" />}

          {onCreateSpace && (
            <button
              className="menu-item"
              onClick={() => {
                onCreateSpace();
                onClose();
              }}
            >
              <Plus size={14} />
              Create Space
            </button>
          )}

          {onJoinSpace && (
            <button
              className="menu-item"
              onClick={() => {
                onJoinSpace();
                onClose();
              }}
            >
              <LogIn size={14} />
              Join Space
            </button>
          )}
        </>
      </ContextMenu>
    );
  }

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
          <Settings size={14} />
          Space Settings
        </button>

        <button className="menu-item" onClick={handleCopy}>
          {copied ? (
            <>
              <Check size={14} />
              Copied!
            </>
          ) : (
            <>
              <Copy size={14} />
              Copy Space Code
            </>
          )}
        </button>

        {!isOwned && onDeleteSpace && <hr className="ctx-menu__divider" />}
        {!isOwned && onDeleteSpace && (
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
                <AlertTriangle size={14} />
                Confirm leave?
              </>
            ) : (
              <>
                <LogOut size={16} />
                Leave Space
              </>
            )}
          </button>
        )}
      </>
    </ContextMenu>
  );
}
