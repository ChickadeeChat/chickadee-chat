import { useState, useRef, useEffect, useMemo } from 'react';
import { Search, X } from 'lucide-react';
import { ChevronMenu } from './ChevronMenu';
import { reactionChoices } from '../lib/reactions';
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
  const [quickReactions] = useSetting('quickReactions');
  const [customEmojis] = useSetting('customEmojis');
  const [reactionsUseFavorites] = useSetting('reactionsUseFavorites');

  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isSearchOpen) {
      searchInputRef.current?.focus();
    }
  }, [isSearchOpen]);

  const query = searchQuery.trim();
  // reactionChoices reads the settings itself; they are deps so the row follows an edit.
  const displayedEmojis = useMemo(() => reactionChoices(query), [query, reactionsUseFavorites, customEmojis, quickReactions]);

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
        <div className="edge-fade edge-fade--x edge-fade--fill">
          <div ref={wheelRef} className="reaction-pop__scroll edge-fade__scroll">
            {displayedEmojis.length > 0 ? (
              displayedEmojis.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  className="reaction-pop__btn"
                  onClick={() => onReact(emoji)}
                  title={`Send ${emoji}`}
                >
                  <span className="reaction-pop__glyph">{emoji}</span>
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
