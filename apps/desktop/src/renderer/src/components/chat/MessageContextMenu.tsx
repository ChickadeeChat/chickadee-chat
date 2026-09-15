import { Copy, CornerUpLeft, Download, ImageIcon, Link2, Trash2 } from 'lucide-react';
import type { ChatImageMime } from '@chickadee/shared';
import { ContextMenu } from '../ContextMenu';

export interface MessageMenuTarget {
  id: string;
  x: number;
  y: number;
  /** The link that was right-clicked, if any — enables "Copy link". */
  linkHref: string | null;
  /** Own messages can be removed from this device's log. */
  self: boolean;
  /** Set when the message carries an image that is actually on disk. */
  imageHash: string | null;
  imageMime: ChatImageMime | null;
}

interface MessageContextMenuProps {
  menu: MessageMenuTarget;
  onCopy: (id: string) => void;
  onCopyLink: (href: string) => void;
  onReply: (id: string) => void;
  onDelete: (id: string) => void;
  onCopyImage: (id: string) => void;
  onSaveImage: (hash: string, mime: ChatImageMime) => void;
  onClose: () => void;
}

/**
 * Right-click menu on a chat message. Built on the shared `ContextMenu`, so it
 * clamps into the viewport — which matters more here than anywhere else, since
 * the newest messages sit at the panel's bottom edge and that's exactly where
 * a right-click lands.
 */
export function MessageContextMenu({
  menu,
  onCopy,
  onCopyLink,
  onReply,
  onDelete,
  onCopyImage,
  onSaveImage,
  onClose,
}: MessageContextMenuProps): React.JSX.Element {
  const act = (fn: () => void) => (): void => {
    fn();
    onClose();
  };

  return (
    <ContextMenu x={menu.x} y={menu.y} onClose={onClose}>
      <>
        <button className="menu-item" onClick={act(() => onCopy(menu.id))}>
          <Copy size={14} />
          Copy text
        </button>
        {menu.linkHref && (
          <button className="menu-item" onClick={act(() => onCopyLink(menu.linkHref!))}>
            <Link2 size={14} />
            Copy link
          </button>
        )}
        {menu.imageHash && menu.imageMime && (
          <>
            <button className="menu-item" onClick={act(() => onCopyImage(menu.id))}>
              <ImageIcon size={14} />
              Copy image
            </button>
            <button
              className="menu-item"
              onClick={act(() => onSaveImage(menu.imageHash!, menu.imageMime!))}
            >
              <Download size={14} />
              Save image as…
            </button>
          </>
        )}
        <button className="menu-item" onClick={act(() => onReply(menu.id))}>
          <CornerUpLeft size={14} />
          Reply
        </button>
        {menu.self && <hr className="ctx-menu__divider" />}
        {menu.self && (
          <button
            className="menu-item menu-item--danger"
            // "for me" is not hedging — there is no delete-for-everyone in this
            // protocol, and a bare "Delete" would imply one.
            title="Removes it from your view only; other people keep their copy."
            onClick={act(() => onDelete(menu.id))}
          >
            <Trash2 size={14} />
            Delete for me
          </button>
        )}
      </>
    </ContextMenu>
  );
}
