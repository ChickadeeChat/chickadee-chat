import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X, type LucideIcon } from 'lucide-react';
import { DOCK_SETTINGS, useOverlay } from '../../lib/overlays';
import { resolveOnAccent } from '../../lib/userColors';
import { useWheelScrollX } from '../../hooks/useWheelScrollX';
import { JumpContext, type Jump, type JumpTarget } from './settingsJump';

export interface NavTab<T extends string> {
  id: T;
  label: string;
  icon: LucideIcon;
  sections?: readonly { id: string; title: string }[];
}

interface SettingsShellProps<T extends string> {
  nav: readonly { title?: string; tabs: readonly NavTab<T>[] }[];
  active: T;
  onSelect: (tab: T) => void;
  /** Opened scrolled to this section, revealing it if a control hides it. */
  initialSection?: string;
  /** Opened scrolled to this `data-row` anywhere in the tab. */
  initialRow?: string;
  /** Above the nav: Settings' search, About's brand. */
  head?: React.ReactNode;
  /** Pinned under the nav. */
  footer?: React.ReactNode;
  /**
   * Scopes the panel to an accent other than the shell's, as `.accent-scope`
   * plus the two raw vars every derived token is re-declared from (theme.css).
   * Omitted, the panel inherits :root, which is what a Space's OWN settings
   * want, since the color being edited there is the one on screen.
   */
  accent?: string;
  onClose: () => void;
  children: React.ReactNode;
}

/** The settings bento window: a sidebar tile + a scrolling grid of card tiles. */
export function SettingsShell<T extends string>({
  nav,
  active,
  onSelect,
  initialSection,
  initialRow,
  head,
  footer,
  accent,
  onClose,
  children,
}: SettingsShellProps<T>): React.JSX.Element {
  const wheelRef = useWheelScrollX();
  const contentRef = useRef<HTMLDivElement>(null);
  const [target, setTarget] = useState<JumpTarget | null>(
    initialSection || initialRow ? { tab: active, section: initialSection, row: initialRow, seq: 0 } : null,
  );
  const seq = useRef(0);
  const [inView, setInView] = useState<string | null>(null);
  const jumpTo = useCallback(
    (jump: Jump) => {
      if (jump.tab !== active) onSelect(jump.tab as T);
      setTarget({ ...jump, seq: ++seq.current });
    },
    [active, onSelect],
  );
  const jump = useMemo(() => ({ target, jumpTo }), [target, jumpTo]);

  useEffect(() => {
    if (!target) return;
    const scope = target.section ? document.getElementById(target.section) : contentRef.current;
    const rowEl = target.row ? scope?.querySelector(`[data-row="${target.row}"]`) : null;
    if (rowEl) rowEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    else if (target.section) scope?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    // Consumed, so a control mounted later never replays it.
    setTarget(null);
  }, [target]);
  const root = useRef<HTMLDivElement>(null);
  useOverlay({ dockWidth: DOCK_SETTINGS, onClose, root });

  const group = nav.find((g) => g.tabs.some((t) => t.id === active));
  const activeTab = group?.tabs.find((t) => t.id === active);
  const sectionKey = activeTab?.sections?.map((s) => s.id).join('|') ?? '';

  useEffect(() => {
    const root = contentRef.current;
    const ids = sectionKey ? sectionKey.split('|') : [];
    if (!root || ids.length === 0) return;
    const seen = new Map<string, boolean>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const e of entries) seen.set(e.target.id, e.isIntersecting);
        setInView(ids.find((id) => seen.get(id)) ?? null);
      },
      { rootMargin: '0px 0px -55% 0px' },
    );
    // A tabs card or switch renders only one pane at a time, so what is on screen changes with the DOM.
    const collect = (): void => {
      observer.disconnect();
      seen.clear();
      let any = false;
      for (const id of ids) {
        const el = document.getElementById(id);
        if (el) {
          observer.observe(el);
          any = true;
        }
      }
      if (!any) setInView(null);
    };
    collect();
    const mutations = new MutationObserver(collect);
    mutations.observe(root, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      mutations.disconnect();
      setInView(null);
    };
  }, [active, sectionKey]);

  return (
    <JumpContext.Provider value={jump}>
      <div
        className={`backdrop backdrop--scrim backdrop--modal${accent ? ' accent-scope' : ''}`}
        style={
          accent
            ? ({ '--orange': accent, '--on-accent': resolveOnAccent(accent) } as React.CSSProperties)
            : undefined
        }
        onClick={onClose}
      >
        <div
          ref={root}
          className="settings-panel"
          role="dialog"
          aria-modal="true"
          aria-label={nav.flatMap((group) => group.tabs).find((tab) => tab.id === active)?.label}
          tabIndex={-1}
          onClick={(e) => e.stopPropagation()}
        >
          <button className="icon-btn icon-btn--32 settings-panel__close" onClick={onClose} aria-label="Close settings">
            <X size={20} absoluteStrokeWidth strokeWidth={1.5} />
          </button>

          <div className="settings-sidebar">
            {head}
            {/* Scrolls sideways once the panel narrows to a top bar. */}
            <div className="scroll-host scroll-host--fill">
              <div ref={wheelRef} className="settings-sidebar__nav">
                {nav.map((g, i) => (
                  <Fragment key={g.title ?? i}>
                    {g.title && (
                      <div className="card-title settings-sidebar__title" title={g.title}>
                        {g.title}
                      </div>
                    )}
                    {g.tabs.map(({ id, label, icon: Icon, sections }) => (
                      <Fragment key={id}>
                        <button
                          className={`settings-sidebar__item${active === id ? ' settings-sidebar__item--active' : ''}`}
                          onClick={() => onSelect(id)}
                        >
                          <Icon size={14} />
                          <span>{label}</span>
                        </button>
                        {active === id && sections && sections.length > 0 && (
                          <div className="settings-sidebar__sub-items">
                            {sections.map((s) => (
                              <button
                                key={s.id}
                                className={`settings-sidebar__sub-item${inView === s.id ? ' settings-sidebar__sub-item--current' : ''}`}
                                onClick={() => jumpTo({ tab: active, section: s.id })}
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

          {/* Keyed by tab: each one opens at its top, never at the last tab's scroll. */}
          <div key={active} className="scroll-host scroll-host--fill">
            <div ref={contentRef} className="settings-content__body">
              <div className="settings-grid">{children}</div>
            </div>
          </div>
        </div>
      </div>
    </JumpContext.Provider>
  );
}
