import { Children, isValidElement, useEffect, useState } from 'react';
import type { LucideIcon } from 'lucide-react';
import { sectionTitle } from './settingsRows';

interface SettingsCardProps {
  id?: string;
  title?: React.ReactNode;
  icon?: LucideIcon;
  wide?: boolean;
  action?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}

/** A settings tile. Without a `title` it shows the one declared for `id`, which the sidebar lists too. */
export function SettingsCard({
  id,
  title,
  icon: Icon,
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
          {Icon && <Icon size={16} />}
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
    <div id={id} role="tabpanel" className="settings-card__pane">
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
      <div className="bento-tabs" role="tablist">
        <div className="bento-tabs__pills">
          {ids.map((id) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={id === active}
              className={`bento-tab${id === active ? ' bento-tab--active' : ''}`}
              onClick={() => setActive(id)}
            >
              {sectionTitle(id)}
            </button>
          ))}
        </div>
      </div>
      {panes.find((p) => p.props.id === active)}
    </section>
  );
}
