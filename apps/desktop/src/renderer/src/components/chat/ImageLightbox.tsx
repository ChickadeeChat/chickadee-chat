import { useEffect } from 'react';
import { X } from 'lucide-react';
import type { ChatImageMime } from '@chickadee/shared';
import { chatImageUrl } from '../../lib/chatImageUrl';

interface ImageLightboxProps {
  hash: string;
  mime: ChatImageMime;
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
 */
export function ImageLightbox({ hash, mime, onClose }: ImageLightboxProps): React.JSX.Element {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      onClose();
    };
    // Capture phase, so this runs before the shell's own window listener.
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose]);

  return (
    <div className="backdrop backdrop--scrim lightbox" onClick={onClose}>
      <button type="button" className="icon-btn lightbox__close" onClick={onClose} aria-label="Close">
        <X size={16} />
      </button>
      <img
        className="lightbox__img"
        src={chatImageUrl(hash, mime)}
        alt=""
        crossOrigin="anonymous"
        onClick={(e) => e.stopPropagation()}
      />
    </div>
  );
}
