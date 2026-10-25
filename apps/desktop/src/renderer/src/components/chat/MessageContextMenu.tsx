import { Copy, CornerUpLeft, Download, ImageIcon, Link2, Pencil, Trash2 } from 'lucide-react';
import { useArmThenConfirm } from '../../hooks/useArmThenConfirm';
import type { ChatImageMime } from '@chickadee/shared';
import type { ChatMessage } from '../../lib/chatTypes';
import { revisable } from '../../lib/chatLog';
import { ContextMenu } from '../ContextMenu';

export interface MessageMenuTarget {
  msg: ChatMessage;
  x: number;
  y: number;
  /** The link that was right-clicked, if any: enables "Copy link". */
  linkHref: string | null;
}

interface MessageContextMenuProps {
  menu: MessageMenuTarget;
  /** The message's image is actually on disk, so it can be copied and saved. */
  imageReady: boolean;
  /** Our own message can be edited and deleted for everyone here (the composer is open). */
  canRevise: boolean;
  onCopy: (msg: ChatMessage) => void;
  onCopyLink: (href: string) => void;
  onReply: (msg: ChatMessage) => void;
  onDelete: (msg: ChatMessage) => void;
  onEdit: (msg: ChatMessage) => void;
  onRemove: (msg: ChatMessage) => void;
  onCopyImage: (msg: ChatMessage) => void;
  onSaveImage: (hash: string, mime: ChatImageMime) => void;
  onClose: () => void;
}

/**
 * Right-click menu on a chat message. Built on the shared `ContextMenu`, so it
 * clamps into the viewport, which matters more here than anywhere else, since
 * the newest messages sit at the panel's bottom edge and that's exactly where
 * a right-click lands.
 */
export function MessageContextMenu({
  menu,
  imageReady,
  canRevise,
  onCopy,
  onCopyLink,
  onReply,
  onDelete,
  onEdit,
  onRemove,
  onCopyImage,
  onSaveImage,
  onClose,
}: MessageContextMenuProps): React.JSX.Element {
  const { msg } = menu;
  const image = imageReady ? msg.image : undefined;
  const remove = useArmThenConfirm();
  const editable = canRevise && revisable(msg);
  const act = (fn: () => void) => (): void => {
    fn();
    onClose();
  };

  return (
    <ContextMenu x={menu.x} y={menu.y} onClose={onClose}>
      <>
        {msg.text && (
          <button className="menu-item" onClick={act(() => onCopy(msg))}>
            <Copy size={14} />
            Copy text
          </button>
        )}
        {menu.linkHref && (
          <button className="menu-item" onClick={act(() => onCopyLink(menu.linkHref!))}>
            <Link2 size={14} />
            Copy link
          </button>
        )}
        {image && (
          <>
            <button className="menu-item" onClick={act(() => onCopyImage(msg))}>
              <ImageIcon size={14} />
              Copy image
            </button>
            <button className="menu-item" onClick={act(() => onSaveImage(image.hash, image.mime))}>
              <Download size={14} />
              Save image as…
            </button>
          </>
        )}
        <button className="menu-item" onClick={act(() => onReply(msg))}>
          <CornerUpLeft size={14} />
          Reply
        </button>
        {msg.self && <hr className="menu-divider" />}
        {editable && (
          <>
            <button className="menu-item" onClick={act(() => onEdit(msg))}>
              <Pencil size={14} />
              Edit
            </button>
            <button
              className="menu-item menu-item--danger"
              data-armed={remove.armed || undefined}
              title="Deletes it for everyone. Shift+click skips the confirmation."
              // The first click arms without closing the menu.
              onClick={(e) => (e.shiftKey ? act(() => onRemove(msg))() : remove.press(act(() => onRemove(msg))))}
            >
              <Trash2 size={14} />
              {remove.armed ? 'Click again to delete' : 'Delete'}
            </button>
          </>
        )}
        {msg.self && !editable && (
          <button
            className="menu-item menu-item--danger"
            title="Removes it from your view only; other people keep their copy."
            onClick={act(() => onDelete(msg))}
          >
            <Trash2 size={14} />
            Delete for me
          </button>
        )}
      </>
    </ContextMenu>
  );
}
