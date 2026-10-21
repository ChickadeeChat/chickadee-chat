import type { ReactNode } from 'react';
import { X } from 'lucide-react';
import { DOCK_MODAL, DOCK_WIDE_MODAL, useOverlay } from '../lib/overlays';

interface ModalProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** Use the wider panel variant (780px) for content-heavier dialogs. */
  wide?: boolean;
  className?: string;
  /** Opened over a Settings window: layers above it. */
  nested?: boolean;
  /** CSS px the compact dock widens to; defaults to the panel's own width. */
  dockWidth?: number;
}

/** Base modal: dim overlay + centered glass panel, closes on overlay/Escape. */
export function Modal({ title, onClose, children, wide, className, nested, dockWidth }: ModalProps): React.JSX.Element {
  useOverlay({ dockWidth: dockWidth ?? (wide ? DOCK_WIDE_MODAL : DOCK_MODAL), onClose });

  return (
    <div className={`backdrop backdrop--scrim ${nested ? 'backdrop--nested' : 'backdrop--modal'}`} onClick={onClose}>
      <div
        className={`modal-panel dialog-surface${wide ? ' modal-panel--wide' : ''}${className ? ` ${className}` : ''}`}
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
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
