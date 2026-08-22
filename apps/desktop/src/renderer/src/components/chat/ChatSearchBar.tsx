import { useEffect, useRef } from 'react';
import { ChevronDown, ChevronUp, Search, X } from 'lucide-react';

interface ChatSearchBarProps {
  query: string;
  onChangeQuery: (q: string) => void;
  matchCount: number;
  /** 0-based index of the focused hit, or -1 for none. */
  activeIndex: number;
  onStep: (delta: 1 | -1) => void;
  onClose: () => void;
}

/**
 * Ctrl+F bar inside the chat panel. Reuses the app's `search-field__*`
 * primitives so it reads as the same control as the Settings and emoji
 * searches.
 */
export function ChatSearchBar({
  query,
  onChangeQuery,
  matchCount,
  activeIndex,
  onStep,
  onClose,
}: ChatSearchBarProps): React.JSX.Element {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  return (
    <div className="chat-search">
      <div className="search-field__wrap">
        <Search size={12} className="search-field__icon" />
        <input
          ref={inputRef}
          className="search-field__input"
          value={query}
          placeholder="Search messages…"
          onChange={(e) => onChangeQuery(e.target.value)}
          onKeyDown={(e) => {
            // Escape clears a non-empty query first, then closes — the same
            // two-step the Settings and emoji search fields use.
            if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              if (query) onChangeQuery('');
              else onClose();
              return;
            }
            if (e.key === 'Enter') {
              e.preventDefault();
              onStep(e.shiftKey ? -1 : 1);
            }
          }}
        />
        {query && (
          <button className="search-field__clear" onClick={() => onChangeQuery('')} aria-label="Clear search">
            <X size={12} />
          </button>
        )}
      </div>

      <span className="chat-search__count">
        {query ? (matchCount === 0 ? 'No results' : `${activeIndex + 1}/${matchCount}`) : ''}
      </span>

      <button
        className="icon-btn icon-btn--sm"
        onClick={() => onStep(-1)}
        disabled={matchCount === 0}
        aria-label="Previous match"
      >
        <ChevronUp size={13} />
      </button>
      <button
        className="icon-btn icon-btn--sm"
        onClick={() => onStep(1)}
        disabled={matchCount === 0}
        aria-label="Next match"
      >
        <ChevronDown size={13} />
      </button>
      <button className="icon-btn icon-btn--sm" onClick={onClose} aria-label="Close search">
        <X size={13} />
      </button>
    </div>
  );
}
