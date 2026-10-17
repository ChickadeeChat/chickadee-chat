import { useState } from 'react';
import { Check, Copy, Lock, LockOpen, LogIn, LogOut, Plus, Settings } from 'lucide-react';
import type { SpaceInfo } from '@chickadee/shared';
import { ContextMenu } from '../ContextMenu';
import { ConfirmButton } from '../ConfirmButton';
import { openModal } from '../../lib/modals';
import { useDismissTimeout } from '../../hooks/useDismissTimeout';

interface SpaceContextMenuProps {
  menu: { space: SpaceInfo; x: number; y: number };
  /** Owner of THIS space, read from the `ownerId` every member mirrors, so it holds for a Space we aren't connected to. */
  isOwned: boolean;
  /** Resolves whether anything was copied. */
  onCopyCode: (spaceId: string) => Promise<boolean>;
  onDeleteSpace?: (spaceId: string) => void;
  onClose: () => void;
  /** Whether this menu was opened on the active space header. */
  isHeader?: boolean;
  /** Whether the active space is locked. */
  locked?: boolean;
  onToggleLock?: (locked: boolean) => void;
  /** Header menu only: offer Create and Join Space. */
  offerAdd?: boolean;
}

/**
 * Right-click menu for a space: opened either from the active space header
 * (Space Settings, Lock, Copy Space Code, Create, Join) or from a space tile in
 * the management grid (Space Settings, Copy, and Leave Space for non-owners).
 */
export function SpaceContextMenu({
  menu,
  isOwned,
  onCopyCode,
  onDeleteSpace,
  onClose,
  isHeader = false,
  locked = false,
  onToggleLock,
  offerAdd = false,
}: SpaceContextMenuProps): React.JSX.Element {
  const [copied, setCopied] = useState(false);
  const { arm: armClose } = useDismissTimeout(onClose);

  const { space } = menu;

  const handleCopy = async (): Promise<void> => {
    if (!(await onCopyCode(space.id))) return onClose();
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
              openModal({ kind: 'spaceSettings', spaceId: space.id });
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

          {offerAdd && (
            <>
              <hr className="ctx-menu__divider" />

              <button
                className="menu-item"
                onClick={() => {
                  openModal({ kind: 'spaceSetup', action: 'create' });
                  onClose();
                }}
              >
                <Plus size={14} />
                Create Space
              </button>

              <button
                className="menu-item"
                onClick={() => {
                  openModal({ kind: 'spaceSetup', action: 'join' });
                  onClose();
                }}
              >
                <LogIn size={14} />
                Join Space
              </button>
            </>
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
            openModal({ kind: 'spaceSettings', spaceId: space.id });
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
          <ConfirmButton
            className="menu-item menu-item--danger"
            icon={LogOut}
            confirmLabel="Confirm leave?"
            onConfirm={() => {
              onClose();
              onDeleteSpace(space.id);
            }}
          >
            Leave Space
          </ConfirmButton>
        )}
      </>
    </ContextMenu>
  );
}
