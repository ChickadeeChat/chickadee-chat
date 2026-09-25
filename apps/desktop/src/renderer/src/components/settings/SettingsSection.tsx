import { sectionTitle } from './settingsRows';

/**
 * A settings subsection heading. The `id` is the scroll-target used by the settings
 * search/jump index. Standardizes spacing so tabs don't hand-roll inline `marginTop`.
 * Without a `title`, it shows the one declared for `id`, which the sidebar lists too.
 */
export function SettingsSection({ id, title }: { id?: string; title?: React.ReactNode }): React.JSX.Element {
  return (
    <div id={id} className="settings-subdivision">
      {title ?? (id && sectionTitle(id))}
    </div>
  );
}
