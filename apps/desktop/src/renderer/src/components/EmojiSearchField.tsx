import { useEffect, useRef } from 'react';
import { Search, X } from 'lucide-react';

interface EmojiSearchFieldProps {
  query: string;
  onQuery: (query: string) => void;
  /** Clears and closes the search; Escape and the clear button both call it. */
  onClose: () => void;
}

/** The emoji popovers' search field, mounted while their search is open; Escape closes the search, never the popover. */
export function EmojiSearchField({ query, onQuery, onClose }: EmojiSearchFieldProps): React.JSX.Element {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  return (
    <div className="search-field__wrap">
      <Search size={12} className="search-field__icon" />
      <input
        ref={inputRef}
        type="text"
        className="search-field__input"
        placeholder="Search emojis…"
        value={query}
        onChange={(e) => onQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            onClose();
          }
        }}
      />
      <button
        type="button"
        className="icon-btn icon-btn--20 search-field__clear"
        onMouseDown={(e) => e.preventDefault()}
        onClick={onClose}
        title="Close search"
        aria-label="Close search"
      >
        <X size={12} />
      </button>
    </div>
  );
}
