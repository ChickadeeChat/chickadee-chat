import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, ImageIcon, X } from 'lucide-react';
import type { ChatImageMime } from '@chickadee/shared';
import { chatImageUrl } from '../../lib/chatImageUrl';
import { ContextMenu, contextMenuAnchor } from '../ContextMenu';

interface ImageLightboxProps {
  hash: string;
  mime: ChatImageMime;
  /** Takes the element rather than a hash: the canvas copy needs the DECODED image, and this one is already on screen. */
  onCopy: (img: HTMLImageElement | null) => void;
  onSave: (hash: string, mime: ChatImageMime) => void;
  onClose: () => void;
}

/**
 * Full-size view of one chat image.
 *
 * Deliberately NOT built on `Modal`: its chrome is wrong for a full-bleed image,
 * and more importantly it installs a WINDOW-level Escape listener while the
 * shell already has one for leaving fill-screen — so one press would close this
 * and drop out of fill-screen at once. Hence the local handler with
 * stopPropagation, the same shape the soundboard panel's search input uses.
 *
 * Portaled to document.body for the same reason ChevronMenu is: rendered inside
 * `.chat-panel` its fixed backdrop paints BENEATH the sidebar, so the image was
 * half-hidden in both full view and the compact dock.
 */
export function ImageLightbox({
  hash,
  mime,
  onCopy,
  onSave,
  onClose,
}: ImageLightboxProps): React.JSX.Element {
  const imgRef = useRef<HTMLImageElement>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      // The menu is the innermost thing open, so it goes first.
      if (menu) setMenu(null);
      else onClose();
    };
    // Capture phase, so this runs before the shell's own window listener.
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose, menu]);

  const act = (fn: () => void) => (): void => {
    fn();
    setMenu(null);
  };

  return createPortal(
    <div className="backdrop backdrop--scrim lightbox" onClick={onClose}>
      <div className="lightbox__frame" onClick={(e) => e.stopPropagation()}>
        <img
          ref={imgRef}
          className="lightbox__img"
          src={chatImageUrl(hash, mime)}
          alt=""
          // Pairs with the scheme's corsEnabled privilege + the handler's ACAO
          // header, so "Copy image" below draws into an untainted canvas.
          crossOrigin="anonymous"
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setMenu(contextMenuAnchor(e));
          }}
        />
        <button
          type="button"
          className="icon-btn lightbox__close"
          onClick={onClose}
          aria-label="Close"
        >
          <X size={16} />
        </button>
      </div>
      {menu && (
        <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)}>
          <>
            <button className="menu-item" onClick={act(() => onCopy(imgRef.current))}>
              <ImageIcon size={14} />
              Copy image
            </button>
            <button className="menu-item" onClick={act(() => onSave(hash, mime))}>
              <Download size={14} />
              Save image as…
            </button>
          </>
        </ContextMenu>
      )}
    </div>,
    document.body,
  );
}
