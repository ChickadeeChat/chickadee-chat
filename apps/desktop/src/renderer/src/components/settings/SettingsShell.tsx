import { useEffect } from 'react';
import { X } from 'lucide-react';
import { resolveOnAccent } from '../../lib/userColors';

interface SettingsShellProps {
  /** Content-head heading — the active tab's label. */
  title: string;
  onClose: () => void;
  /** Sidebar contents: the nav, plus whatever the caller pins above it. */
  sidebar: React.ReactNode;
  /**
   * Scopes the panel to an accent other than the shell's, as `.accent-scope`
   * plus the two raw vars every derived token is re-declared from (theme.css).
   * Omitted, the panel inherits :root — which is what a Space's OWN settings
   * want, since the color being edited there is the one on screen.
   */
  accent?: string;
  children: React.ReactNode;
}

/** The two-column settings surface: nav sidebar + titled scrolling body. */
export function SettingsShell({
  title,
  onClose,
  sidebar,
  accent,
  children,
}: SettingsShellProps): React.JSX.Element {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className={`backdrop backdrop--scrim backdrop--modal${accent ? ' accent-scope' : ''}`}
      style={
        accent
          ? ({ '--orange': accent, '--on-accent': resolveOnAccent(accent) } as React.CSSProperties)
          : undefined
      }
      onClick={onClose}
    >
      <div className="settings-panel" onClick={(e) => e.stopPropagation()}>
        <div className="settings-sidebar">{sidebar}</div>

        <div className="settings-content">
          <div className="settings-content__head">
            <h2 className="settings-content__title">{title}</h2>
            <button className="icon-btn" onClick={onClose} aria-label="Close settings">
              <X size={18} />
            </button>
          </div>

          <div className="settings-content__body">{children}</div>
        </div>
      </div>
    </div>
  );
}
