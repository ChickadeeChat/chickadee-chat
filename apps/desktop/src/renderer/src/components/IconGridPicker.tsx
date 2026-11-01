import { useState, type ReactNode } from 'react';
import { Ban, Search, X } from 'lucide-react';

interface IconGridPickerProps<T extends string> {
  names: readonly T[];
  value: T | null | undefined;
  onPick: (name: T) => void;
  renderIcon: (name: T) => ReactNode;
  /** `query` is trimmed and lowercased. Defaults to a substring match on the name. */
  matches?: (name: T, query: string) => boolean;
  /** Offers a "No icon" tile, active while `value` is null. */
  onClear?: () => void;
  /** Rendered above the search box. */
  label?: ReactNode;
  autoFocus?: boolean;
}

/** The searchable icon grid shared by the room and soundboard pickers. Renders two siblings, so a grid parent can place them apart. */
export function IconGridPicker<T extends string>({
  names,
  value,
  onPick,
  renderIcon,
  matches = (name, query) => name.toLowerCase().includes(query),
  onClear,
  label,
  autoFocus,
}: IconGridPickerProps<T>): React.JSX.Element {
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const shown = q ? names.filter((name) => matches(name, q)) : names;

  return (
    <>
      <div className="icon-picker__search">
        {label}
        <div className="search-field__wrap">
          <Search size={12} className="search-field__icon" />
          <input
            type="text"
            className="search-field__input"
            placeholder="Search icons…"
            value={query}
            autoFocus={autoFocus}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button
              className="icon-btn icon-btn--20 search-field__clear"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setQuery('')}
              aria-label="Clear search"
            >
              <X size={12} />
            </button>
          )}
        </div>
      </div>

      <div className="icon-picker__frame scroll-host scroll-host--fill">
        <div className="icon-picker__scroll">
          <div className="icon-grid">
            {/* Outside the filter deliberately: clearing an icon stays one click away no matter what's been typed. */}
            {onClear && (
              <button
                className={`icon-grid__item icon-grid__item--none${value === null ? ' icon-grid__item--active' : ''}`}
                title="No icon"
                aria-label="No icon"
                onClick={onClear}
              >
                <Ban size={20} />
              </button>
            )}
            {shown.map((name) => (
              <button
                key={name}
                className={`icon-grid__item${value === name ? ' icon-grid__item--active' : ''}`}
                title={name.replace(/-/g, ' ')}
                aria-label={name.replace(/-/g, ' ')}
                onClick={() => onPick(name)}
              >
                {renderIcon(name)}
              </button>
            ))}
            {shown.length === 0 && <p className="icon-picker__empty">No icons match that search.</p>}
          </div>
        </div>
      </div>
    </>
  );
}
