import { useEffect, useRef } from 'react';
import { Search } from 'lucide-react';

interface PanelSearchProps {
  query: string;
  onChangeQuery: (q: string) => void;
  placeholder: string;
  onClose: () => void;
  matchCount?: number;
  /** 0-based index of the focused hit, or -1 for none. */
  activeIndex?: number;
  /** Given, Enter / Shift+Enter step through matches (chat); the soundboard filters instead. */
  onStep?: (delta: 1 | -1) => void;
}

/** The search field and match count a panel header unfolds; reuses the `search-field__*` primitives. */
export function PanelSearch({
  query,
  onChangeQuery,
  placeholder,
  onClose,
  matchCount = 0,
  activeIndex = -1,
  onStep,
}: PanelSearchProps): React.JSX.Element {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  return (
    <>
      <div className="search-field__wrap">
        <Search size={12} className="search-field__icon" />
        <input
          ref={inputRef}
          className="search-field__input"
          value={query}
          placeholder={placeholder}
          onChange={(e) => onChangeQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              onClose();
              return;
            }
            if (e.key === 'Enter' && onStep) {
              e.preventDefault();
              onStep(e.shiftKey ? -1 : 1);
            }
          }}
        />
      </div>

      {onStep && query && (
        <span className="panel-search__count">{matchCount === 0 ? '0/0' : `${activeIndex + 1}/${matchCount}`}</span>
      )}
    </>
  );
}
