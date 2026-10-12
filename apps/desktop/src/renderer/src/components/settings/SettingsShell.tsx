import { useEffect } from 'react';
import { ChevronRight, X } from 'lucide-react';
import { resolveOnAccent } from '../../lib/userColors';
import { useWheelScrollX } from '../../hooks/useWheelScrollX';

interface SettingsShellProps {
  /** Content-head heading — the active tab's label. */
  title: string;
  /** What the tab belongs to (a nav group, a Space or room name), shown before the title. */
  crumb?: string;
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

/** The sidebar's tab list; it scrolls sideways once the panel narrows to a top bar. */
export function SettingsNav({ children }: { children: React.ReactNode }): React.JSX.Element {
  const wheelRef = useWheelScrollX();
  return (
    <div className="settings-sidebar__fade edge-fade edge-fade--fill">
      <div ref={wheelRef} className="settings-sidebar__nav edge-fade__scroll">
        {children}
      </div>
    </div>
  );
}

/** The settings bento window: a sidebar tile + a titled, scrolling grid of card tiles. */
export function SettingsShell({
  title,
  crumb,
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
        <div className="settings-content__head">
          <h2 className="settings-content__title">
            {crumb && (
              <>
                <span className="settings-content__crumb">{crumb}</span>
                <ChevronRight size={18} className="settings-content__crumb-sep" />
              </>
            )}
            <span className="settings-content__page">{title}</span>
          </h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close settings">
            <X size={18} />
          </button>
        </div>

        <div className="settings-sidebar">{sidebar}</div>

        {/* Keyed by tab: each one opens at its top, its fades driven by its own scroll, never the last tab's. */}
        <div key={title} className="settings-content__fade edge-fade edge-fade--fill">
          <div className="settings-content__body edge-fade__scroll">
            <div className="settings-grid">{children}</div>
          </div>
        </div>
      </div>
    </div>
  );
}
