import { useState } from 'react';
import { Check, Copy, Lock, LockOpen, LogOut, Plus, Settings } from 'lucide-react';
import type { SpaceInfo } from '@chickadee/shared';
import { ContextMenu } from '../ContextMenu';
import { ConfirmButton } from '../ConfirmButton';
import { openModal } from '../../lib/modals';
import { ownsSpace } from '../../lib/spaceRecord';
import { deleteSpace, setSpaceSwitch } from '../../lib/spaces';
import { useDismissTimeout } from '../../hooks/useDismissTimeout';

interface SpaceContextMenuProps {
  menu: { space: SpaceInfo; x: number; y: number };
  /** Resolves whether anything was copied. */
  onCopyCode: (spaceId: string) => Promise<boolean>;
  onClose: () => void;
  /** Whether this menu was opened on the active space header. */
  isHeader?: boolean;
}

/**
 * Right-click menu for a space: opened either from the active space header
 * (Space Settings, Lock, Copy Space Code, Add Space) or from a space tile in
 * the management grid (Space Settings, Copy, and Leave Space for non-owners).
 */
export function SpaceContextMenu({
  menu,
  onCopyCode,
  onClose,
  isHeader = false,
}: SpaceContextMenuProps): React.JSX.Element {
  const [copied, setCopied] = useState(false);
  const { arm: armClose } = useDismissTimeout(onClose);

  const { space } = menu;
  const locked = space.locked ?? false;
  const isOwned = ownsSpace(space);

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

          {isOwned && (
            <button
              className="menu-item"
              onClick={() => {
                setSpaceSwitch('locked', !locked);
                onClose();
              }}
            >
              {locked ? <LockOpen size={14} /> : <Lock size={14} />}
              {locked ? 'Unlock space' : 'Lock space'}
            </button>
          )}

          <hr className="menu-divider" />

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

          <hr className="menu-divider" />

          <button
            className="menu-item"
            onClick={() => {
              openModal({ kind: 'spaceSetup', action: 'create' });
              onClose();
            }}
          >
            <Plus size={14} />
            Add Space
          </button>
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

        {!isOwned && <hr className="menu-divider" />}
        {!isOwned && (
          <ConfirmButton
            className="menu-item menu-item--danger"
            icon={LogOut}
            confirmLabel="Confirm leave?"
            onConfirm={() => {
              onClose();
              deleteSpace(space.id);
            }}
          >
            Leave Space
          </ConfirmButton>
        )}
      </>
    </ContextMenu>
  );
}
