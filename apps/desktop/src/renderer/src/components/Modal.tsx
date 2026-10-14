import { useEffect, type ReactNode } from 'react';
import { X } from 'lucide-react';

interface ModalProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** Use the wider panel variant (780px) for content-heavier dialogs. */
  wide?: boolean;
  className?: string;
  /** Opened over a Settings window: layers above it, and its Escape closes only this. */
  nested?: boolean;
}

/** Base modal: dim overlay + centered glass panel, closes on overlay/Escape. */
export function Modal({ title, onClose, children, wide, className, nested }: ModalProps): React.JSX.Element {
  useEffect(() => {
    if (nested) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, nested]);

  return (
    <div className={`backdrop backdrop--scrim ${nested ? 'backdrop--nested' : 'backdrop--modal'}`} onClick={onClose}>
      <div
        className={`modal-panel${wide ? ' modal-panel--wide' : ''}${className ? ` ${className}` : ''}`}
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
        // React's root listener runs before the Settings window's own window-level Escape.
        onKeyDown={
          nested
            ? (e) => {
                if (e.key !== 'Escape') return;
                e.stopPropagation();
                onClose();
              }
            : undefined
        }
      >
        <div className="modal-panel__head">
          <h2 className="modal-panel__title">{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>
        <div className="edge-fade edge-fade--fill">
          <div className="modal-panel__body edge-fade__scroll">{children}</div>
        </div>
      </div>
    </div>
  );
}
