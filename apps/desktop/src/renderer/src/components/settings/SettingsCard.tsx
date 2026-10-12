import { Children, isValidElement, useEffect, useState } from 'react';
import { sectionTitle } from './settingsRows';

interface SettingsCardProps {
  id?: string;
  title?: React.ReactNode;
  wide?: boolean;
  action?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}

/** A settings tile. Without a `title` it shows the one declared for `id`, which the sidebar lists too. */
export function SettingsCard({
  id,
  title,
  wide,
  action,
  className,
  children,
}: SettingsCardProps): React.JSX.Element {
  const heading = title ?? (id && sectionTitle(id));
  return (
    <section
      id={id}
      className={`settings-card${wide ? ' settings-card--wide' : ''}${className ? ` ${className}` : ''}`}
    >
      {(heading || action) && (
        <div className="settings-card__head">
          <h3 className="settings-card__title">{heading}</h3>
          {action && <div className="settings-card__action">{action}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

/** One grid cell of cards stacked vertically, so a tall card can sit beside two short ones. */
export function SettingsCardStack({ children }: { children: React.ReactNode }): React.JSX.Element {
  return <div className="settings-card-stack">{children}</div>;
}

/** One pane of a SettingsTabsCard; the card reads its `id` for the tab label. */
export function SettingsCardTab({ id, children }: { id: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <div id={id} role="tabpanel" aria-labelledby={`tab-${id}`} className="settings-card__pane">
      {children}
    </div>
  );
}

const TAB_KEYS: Record<string, (i: number, n: number) => number> = {
  ArrowRight: (i, n) => (i + 1) % n,
  ArrowLeft: (i, n) => (i - 1 + n) % n,
  Home: () => 0,
  End: (_, n) => n - 1,
};

/**
 * A tabbed card's folder-tab strip, as the WAI-ARIA tabs pattern: one tab stop, and
 * arrows, Home and End select and focus a sibling. `children` sit after the tabs.
 */
export function SettingsTabStrip<T extends string>({
  tabs,
  active,
  onSelect,
  children,
}: {
  /** `panel` is the id of the pane the tab shows. */
  tabs: readonly { value: T; label: React.ReactNode; panel: string }[];
  active: T;
  onSelect: (value: T) => void;
  children?: React.ReactNode;
}): React.JSX.Element {
  function onKeyDown(e: React.KeyboardEvent<HTMLDivElement>): void {
    const move = TAB_KEYS[e.key];
    if (!move) return;
    e.preventDefault();
    const next = move(tabs.findIndex((t) => t.value === active), tabs.length);
    onSelect(tabs[next].value);
    e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
  }

  return (
    <div className="bento-tabs">
      <div className="bento-tabs__pills" role="tablist" onKeyDown={onKeyDown}>
        {tabs.map((t) => (
          <button
            key={t.value}
            type="button"
            role="tab"
            id={`tab-${t.value}`}
            aria-selected={t.value === active}
            aria-controls={t.panel}
            tabIndex={t.value === active ? 0 : -1}
            className={`bento-tab${t.value === active ? ' bento-tab--active' : ''}`}
            onClick={() => onSelect(t.value)}
          >
            {t.label}
          </button>
        ))}
      </div>
      {children}
    </div>
  );
}

/** A card of tabbed panes. Settings search jumps by id, so `openSectionId` selects the pane it names. */
export function SettingsTabsCard({
  openSectionId,
  wide,
  children,
}: {
  openSectionId?: string | null;
  wide?: boolean;
  children: React.ReactNode;
}): React.JSX.Element {
  const panes = Children.toArray(children).filter(isValidElement<{ id: string }>);
  const ids = panes.map((p) => p.props.id);
  const [active, setActive] = useState(ids[0]);

  useEffect(() => {
    if (openSectionId && ids.includes(openSectionId)) setActive(openSectionId);
    // ids is rebuilt every render; the joined string keeps that from re-firing this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openSectionId, ids.join('|')]);

  return (
    <section className={`settings-card settings-card--tabs${wide ? ' settings-card--wide' : ''}`}>
      <SettingsTabStrip
        tabs={ids.map((id) => ({ value: id, label: sectionTitle(id), panel: id }))}
        active={active}
        onSelect={setActive}
      />
      {panes.find((p) => p.props.id === active)}
    </section>
  );
}
