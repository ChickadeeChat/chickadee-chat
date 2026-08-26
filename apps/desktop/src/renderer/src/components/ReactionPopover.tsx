import { useState, useRef, useEffect, useMemo } from 'react';
import { Search, X } from 'lucide-react';
import { DEFAULT_QUICK_REACTIONS } from '@chickadee/shared';
import { ChevronMenu } from './ChevronMenu';
import { searchEmojis } from '../lib/emojiData';
import { store } from '../lib/settings';
import { usePersistedState } from '../hooks/usePersistedState';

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
  const [cooldown, setCooldown] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [quickReactions] = usePersistedState(store.getQuickReactions, store.setQuickReactions);
  const [customEmojis] = usePersistedState(store.getCustomEmojis, store.setCustomEmojis);
  const [reactionsUseFavorites] = usePersistedState(
    store.getReactionsUseFavorites,
    store.setReactionsUseFavorites,
  );

  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isSearchOpen) {
      searchInputRef.current?.focus();
    }
  }, [isSearchOpen]);

  const activeEmojis = useMemo(() => {
    const list = reactionsUseFavorites ? customEmojis : quickReactions;
    return list.length > 0 ? list : DEFAULT_QUICK_REACTIONS;
  }, [reactionsUseFavorites, customEmojis, quickReactions]);

  const searchResults = useMemo(
    () => (searchQuery.trim() ? searchEmojis(searchQuery) : []),
    [searchQuery],
  );

  const displayedEmojis = searchQuery.trim() ? searchResults : activeEmojis;

  function handleReact(emoji: string): void {
    if (cooldown) return;
    onReact(emoji);
    setCooldown(true);
    setTimeout(() => {
      setCooldown(false);
    }, 600);
  }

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

  function handleWheel(e: React.WheelEvent<HTMLDivElement>): void {
    if (e.deltaY !== 0) {
      e.currentTarget.scrollLeft += e.deltaY;
    }
  }

  return (
    <ChevronMenu
      anchorRect={anchorRect}
      onClose={onClose}
      width={272}
      className="reaction-pop menu-surface menu-surface--frosted"
      snapToControlBar={true}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
    >
      {isSearchOpen && (
        <div className="reaction-pop__search-wrap">
          <input
            ref={searchInputRef}
            type="text"
            className="reaction-pop__search-input"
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
            className="reaction-pop__search-clear"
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
          className={`reaction-pop__search-btn${isSearchOpen ? ' reaction-pop__search-btn--active' : ''}`}
          title={isSearchOpen ? 'Close search' : 'Search emojis'}
          aria-label={isSearchOpen ? 'Close search' : 'Search emojis'}
          onClick={handleToggleSearch}
        >
          <Search size={13} />
        </button>
        <div className="reaction-pop__scroll" onWheel={handleWheel}>
          {displayedEmojis.length > 0 ? (
            displayedEmojis.map((emoji, idx) => (
              <button
                key={`${emoji}-${idx}`}
                type="button"
                className={`reaction-pop__btn${cooldown ? ' reaction-pop__btn--cooldown' : ''}`}
                onClick={() => handleReact(emoji)}
                disabled={cooldown}
                title={cooldown ? 'Cooldown active...' : `Send ${emoji}`}
              >
                <span className="reaction-pop__glyph">{emoji}</span>
              </button>
            ))
          ) : (
            <div className="hint reaction-pop__empty">No emojis found</div>
          )}
        </div>
      </div>
    </ChevronMenu>
  );
}
