import { useState, useRef, useEffect, useMemo } from 'react';
import { Search, X } from 'lucide-react';
import { ChevronMenu } from './ChevronMenu';
import { emojiListKey, reactionChoices } from '../lib/reactions';
import { useSetting } from '../hooks/useSetting';
import { useWheelScrollX } from '../hooks/useWheelScrollX';

interface ReactionPopoverProps {
  onReact: (emoji: string) => void;
  onClose: () => void;
  anchorRect: DOMRect;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
}

export function ReactionPopover({
  onReact,
  onClose,
  anchorRect,
  onMouseEnter,
  onMouseLeave,
}: ReactionPopoverProps): React.JSX.Element {
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [sharedEmojis] = useSetting('sharedEmojis');
  const [quickReactions] = useSetting(emojiListKey('quickReactions', sharedEmojis));

  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isSearchOpen) {
      searchInputRef.current?.focus();
    }
  }, [isSearchOpen]);

  const query = searchQuery.trim();
  // reactionChoices reads the setting itself; the list is a dep so the row follows an edit.
  const displayedEmojis = useMemo(() => reactionChoices(query), [query, quickReactions]);

  function handleToggleSearch(): void {
    if (isSearchOpen) {
      setSearchQuery('');
      setIsSearchOpen(false);
    } else {
      setIsSearchOpen(true);
    }
  }

  function handleCloseSearch(): void {
    setSearchQuery('');
    setIsSearchOpen(false);
  }

  const wheelRef = useWheelScrollX();

  return (
    <ChevronMenu
      anchorRect={anchorRect}
      onClose={onClose}
      width={272}
      className="reaction-pop menu-surface"
      snapToControlBar={true}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
    >
      {isSearchOpen && (
        <div className="search-field__wrap">
          <Search size={12} className="search-field__icon" />
          <input
            ref={searchInputRef}
            type="text"
            className="search-field__input"
            placeholder="Search emojis…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation();
                handleCloseSearch();
              }
            }}
          />
          <button
            type="button"
            className="icon-btn icon-btn--20 search-field__clear"
            onMouseDown={(e) => e.preventDefault()}
            onClick={handleCloseSearch}
            title="Clear and close search"
            aria-label="Clear and close search"
          >
            <X size={12} />
          </button>
        </div>
      )}

      <div className="reaction-pop__row">
        <button
          type="button"
          className={`icon-btn icon-btn--32 reaction-pop__search-btn${isSearchOpen ? ' reaction-pop__search-btn--active' : ''}`}
          title={isSearchOpen ? 'Close search' : 'Search emojis'}
          aria-label={isSearchOpen ? 'Close search' : 'Search emojis'}
          onClick={handleToggleSearch}
        >
          <Search size={16} />
        </button>
        <div className="edge-fade edge-fade--x edge-fade--fill">
          <div ref={wheelRef} className="reaction-pop__scroll edge-fade__scroll">
            {displayedEmojis.length > 0 ? (
              displayedEmojis.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  className="emoji-cell"
                  onClick={() => onReact(emoji)}
                  title={`Send ${emoji}`}
                >
                  <span className="emoji-cell__glyph">{emoji}</span>
                </button>
              ))
            ) : (
              <div className="hint reaction-pop__empty">No emojis found</div>
            )}
          </div>
        </div>
      </div>
    </ChevronMenu>
  );
}
