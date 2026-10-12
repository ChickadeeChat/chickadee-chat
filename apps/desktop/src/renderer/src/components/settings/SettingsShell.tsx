import { Fragment, useEffect } from 'react';
import { ChevronRight, X, type LucideIcon } from 'lucide-react';
import { resolveOnAccent } from '../../lib/userColors';
import { useWheelScrollX } from '../../hooks/useWheelScrollX';

export interface NavTab<T extends string> {
  id: T;
  label: string;
  icon: LucideIcon;
  sections?: readonly { id: string; title: string }[];
}

interface SettingsShellProps<T extends string> {
  /** Groups of tabs; a group's title is also the crumb before the active tab's label. */
  nav: readonly { title?: string; tabs: readonly NavTab<T>[] }[];
  active: T;
  onSelect: (tab: T) => void;
  /** Above the nav: Settings' search, About's brand. */
  head?: React.ReactNode;
  /** Pinned under the nav. */
  footer?: React.ReactNode;
  onSection?: (sectionId: string) => void;
  inView?: string | null;
  /**
   * Scopes the panel to an accent other than the shell's, as `.accent-scope`
   * plus the two raw vars every derived token is re-declared from (theme.css).
   * Omitted, the panel inherits :root — which is what a Space's OWN settings
   * want, since the color being edited there is the one on screen.
   */
  accent?: string;
  onClose: () => void;
  children: React.ReactNode;
}

/** The settings bento window: a sidebar tile + a titled, scrolling grid of card tiles. */
export function SettingsShell<T extends string>({
  nav,
  active,
  onSelect,
  head,
  footer,
  onSection,
  inView,
  accent,
  onClose,
  children,
}: SettingsShellProps<T>): React.JSX.Element {
  const wheelRef = useWheelScrollX();
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const group = nav.find((g) => g.tabs.some((t) => t.id === active));
  const title = group?.tabs.find((t) => t.id === active)?.label;
  const crumb = group?.title;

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

        <div className="settings-sidebar">
          {head}
          {/* Scrolls sideways once the panel narrows to a top bar. */}
          <div className="settings-sidebar__fade edge-fade edge-fade--fill">
            <div ref={wheelRef} className="settings-sidebar__nav edge-fade__scroll">
              {nav.map((g, i) => (
                <Fragment key={g.title ?? i}>
                  {g.title && (
                    <div className="settings-sidebar__title" title={g.title}>
                      {g.title}
                    </div>
                  )}
                  {g.tabs.map(({ id, label, icon: Icon, sections }) => (
                    <Fragment key={id}>
                      <button
                        className={`settings-sidebar__item${active === id ? ' settings-sidebar__item--active' : ''}`}
                        onClick={() => onSelect(id)}
                      >
                        <Icon size={15} />
                        <span>{label}</span>
                      </button>
                      {active === id && sections && sections.length > 0 && (
                        <div className="settings-sidebar__sub-items">
                          {sections.map((s) => (
                            <button
                              key={s.id}
                              className={`settings-sidebar__sub-item${inView === s.id ? ' settings-sidebar__sub-item--current' : ''}`}
                              onClick={() => onSection?.(s.id)}
                            >
                              {s.title}
                            </button>
                          ))}
                        </div>
                      )}
                    </Fragment>
                  ))}
                </Fragment>
              ))}
            </div>
          </div>
          {footer && <div className="settings-sidebar__footer">{footer}</div>}
        </div>

        {/* Keyed by tab: each one opens at its top, its fades driven by its own scroll, never the last tab's. */}
        <div key={active} className="settings-content__fade edge-fade edge-fade--fill">
          <div className="settings-content__body edge-fade__scroll">
            <div className="settings-grid">{children}</div>
          </div>
        </div>
      </div>
    </div>
  );
}
