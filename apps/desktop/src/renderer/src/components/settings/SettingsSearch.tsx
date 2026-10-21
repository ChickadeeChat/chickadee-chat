import { useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import { TAB_LABELS, getSearchResults, sectionTitle, type SearchEntry } from './settingsRows';
import { useJump } from './settingsJump';

/** The Settings sidebar's search box; a result jumps to its row, or to its section when it is one. */
export function SettingsSearch(): React.JSX.Element {
  const jumpTo = useJump();
  const [searchQuery, setSearchQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const searchInputRef = useRef<HTMLInputElement>(null);

  function handleSearchResultClick(entry: SearchEntry): void {
    setSearchQuery('');
    setHighlightedIndex(-1);
    jumpTo({
      tab: entry.tab,
      section: entry.sectionId,
      row: entry.id !== entry.sectionId ? entry.id : undefined,
    });
  }

  function handleSearchKeyDown(e: React.KeyboardEvent<HTMLInputElement>): void {
    const results = getSearchResults(searchQuery);
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightedIndex((i) => Math.min(i + 1, results.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightedIndex((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter') {
      if (highlightedIndex >= 0 && results[highlightedIndex]) {
        handleSearchResultClick(results[highlightedIndex]);
      }
    } else if (e.key === 'Escape' && searchQuery) {
      e.stopPropagation();
      setSearchQuery('');
      setHighlightedIndex(-1);
    }
  }

  const searchResults = getSearchResults(searchQuery);
  const showResults = searchFocused && searchQuery.trim().length > 0;

  return (
    <div className="search-field__wrap settings-sidebar__search-wrap">
      <Search size={12} className="search-field__icon" />
      <input
        ref={searchInputRef}
        type="text"
        className="search-field__input"
        placeholder="Search settings…"
        value={searchQuery}
        onChange={(e) => { setSearchQuery(e.target.value); setHighlightedIndex(-1); }}
        onFocus={() => setSearchFocused(true)}
        onBlur={() => setTimeout(() => setSearchFocused(false), 120)}
        onKeyDown={handleSearchKeyDown}
        aria-label="Search settings"
      />
      {searchQuery && (
        <button
          className="icon-btn icon-btn--20 search-field__clear"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => { setSearchQuery(''); setHighlightedIndex(-1); searchInputRef.current?.focus(); }}
          aria-label="Clear search"
        >
          <X size={10} />
        </button>
      )}
      {showResults && (
        <div className="settings-sidebar__search-results menu-surface">
          {searchResults.length === 0 ? (
            <div className="settings-sidebar__search-empty">No results</div>
          ) : (
            searchResults.map((entry, i) => (
              <button
                key={entry.id}
                className={`settings-sidebar__search-result${i === highlightedIndex ? ' settings-sidebar__search-result--highlighted' : ''}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => handleSearchResultClick(entry)}
                onMouseEnter={() => setHighlightedIndex(i)}
              >
                <span className="settings-sidebar__search-result-label">{entry.label}</span>
                <span className="settings-sidebar__search-result-breadcrumb">
                  {TAB_LABELS[entry.tab]}
                  {entry.sectionId && entry.sectionId !== entry.id ? ` › ${sectionTitle(entry.sectionId)}` : ''}
                </span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
