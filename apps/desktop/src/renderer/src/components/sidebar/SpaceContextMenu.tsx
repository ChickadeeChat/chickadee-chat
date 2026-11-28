import { useState } from 'react';
import { Check, Copy, LogOut, Send, Settings } from 'lucide-react';
import type { SpaceInfo } from '@chickadee/shared';
import { ContextMenu } from '../ContextMenu';
import { ConfirmButton } from '../ConfirmButton';
import { openModal } from '../../lib/modals';
import { ownsSpace } from '../../lib/spaceRecord';
import { copyInviteCode } from '../../lib/spaceKey';
import { store } from '../../lib/settings';
import { deleteSpace } from '../../lib/spaces';
import { useDismissTimeout } from '../../hooks/useDismissTimeout';

interface SpaceContextMenuProps {
  menu: { space: SpaceInfo; x: number; y: number };
  onClose: () => void;
}

/** Right-click menu for a Space tile: Space Settings, Copy Invite Code, Copy Invite Message, and Leave Space for non-owners. */
export function SpaceContextMenu({
  menu,
  onClose,
}: SpaceContextMenuProps): React.JSX.Element {
  const [copied, setCopied] = useState<'code' | 'message' | null>(null);
  const { arm: armClose } = useDismissTimeout(onClose);

  const { space } = menu;
  const isOwned = ownsSpace(space);

  const handleCopy = async (withPage: boolean): Promise<void> => {
    if (!(await copyInviteCode(space, store.getUserId(), withPage))) return onClose();
    setCopied(withPage ? 'message' : 'code');
    armClose(900);
  };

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

        <button className="menu-item" onClick={() => handleCopy(false)}>
          {copied === 'code' ? (
            <>
              <Check size={14} />
              Copied!
            </>
          ) : (
            <>
              <Copy size={14} />
              Copy Invite Code
            </>
          )}
        </button>

        <button className="menu-item" onClick={() => handleCopy(true)}>
          {copied === 'message' ? (
            <>
              <Check size={14} />
              Copied!
            </>
          ) : (
            <>
              <Send size={14} />
              Copy Invite Message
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
