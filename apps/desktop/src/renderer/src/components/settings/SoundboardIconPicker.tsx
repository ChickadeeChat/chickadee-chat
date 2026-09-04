import { useState } from 'react';
import { Ban, Search, X } from 'lucide-react';
import { SOUNDBOARD_ICON_NAMES, type SoundboardIconName } from '@chickadee/shared';
import { SOUNDBOARD_ICONS } from '../../lib/soundboardIcons';
import { iconMatchesQuery } from '../../lib/soundboardIconSearch';

interface SoundboardIconPickerProps {
  /** Shown in the header so it's obvious which row was clicked. */
  clipName: string;
  /** The clip's current icon, or null for none. */
  current: SoundboardIconName | null;
  /** Picking commits immediately; `null` clears. The caller closes the picker. */
  onPick: (icon: SoundboardIconName | null) => void;
  onClose: () => void;
}

/**
 * The per-clip icon picker: a nested overlay over the Settings panel.
 *
 * Deliberately NOT a `ChevronMenu` (it's `position: fixed` while the settings
 * body scrolls, so it would detach from the row it belongs to) and NOT an
 * inline panel inside the row (that would sit inside `[data-soundboard-hash]`,
 * which the sounds manager's pointer-events drag hit-tests with
 * `elementFromPoint` — the picker would register as a drop target). It's
 * rendered as a sibling of the whole category list instead, so no ancestor
 * carries any `data-soundboard-*` attribute.
 *
 * Also NOT built on `components/Modal.tsx`: that registers its own window-level
 * Escape listener, which would fire alongside SettingsModal's and close both at
 * once. Hand-rolling the shell (as AvatarCropModal does) lets the `keydown`
 * below stop propagation so Escape closes only this.
 */
export function SoundboardIconPicker({
  clipName,
  current,
  onPick,
  onClose,
}: SoundboardIconPickerProps): React.JSX.Element {
  const [query, setQuery] = useState('');

  const q = query.trim().toLowerCase();
  const matches = q ? SOUNDBOARD_ICON_NAMES.filter((name) => iconMatchesQuery(name, q)) : SOUNDBOARD_ICON_NAMES;

  return (
    <div className="backdrop backdrop--scrim backdrop--nested" onClick={onClose}>
      <div
        className="soundboard-icon-picker"
        onClick={(e) => e.stopPropagation()}
        // Scopes Escape to this picker. SettingsModal has a window-level
        // keydown that closes the whole panel, and React's root listener runs
        // before the event reaches window — same load-bearing pattern as
        // SoundboardPopover's search input.
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return;
          e.stopPropagation();
          onClose();
        }}
      >
        <div className="soundboard-icon-picker__title">Icon for &ldquo;{clipName}&rdquo;</div>

        <div className="search-field__wrap">
          <Search size={12} className="search-field__icon" />
          <input
            type="text"
            className="search-field__input"
            placeholder="Search icons…"
            value={query}
            autoFocus
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button
              className="search-field__clear"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setQuery('')}
              aria-label="Clear search"
            >
              <X size={10} />
            </button>
          )}
        </div>

        <div className="soundboard-icon-picker__scroll">
          <div className="icon-grid">
            {/* Outside the filter deliberately: clearing an icon stays one
                click away no matter what's been typed. */}
            <button
              className={`icon-grid__item${current === null ? ' icon-grid__item--active' : ''}`}
              title="No icon"
              aria-label="No icon"
              onClick={() => onPick(null)}
            >
              <Ban size={20} />
            </button>
            {matches.map((name) => {
              const Icon = SOUNDBOARD_ICONS[name];
              return (
                <button
                  key={name}
                  className={`icon-grid__item${current === name ? ' icon-grid__item--active' : ''}`}
                  title={name.replace(/-/g, ' ')}
                  aria-label={name.replace(/-/g, ' ')}
                  onClick={() => onPick(name)}
                >
                  <Icon size={20} />
                </button>
              );
            })}
            {matches.length === 0 && <p className="soundboard-icon-picker__empty">No icons match that search.</p>}
          </div>
        </div>
      </div>
    </div>
  );
}
