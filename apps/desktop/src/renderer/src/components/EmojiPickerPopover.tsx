import { useState, useRef, useEffect, useMemo } from 'react';
import { Search, X } from 'lucide-react';
import { ChevronMenu } from './ChevronMenu';
import { GROUPS, searchEmojis } from '../lib/emojiData';
import { useSetting } from '../hooks/useSetting';
import { emojiListKey } from '../lib/reactions';

interface EmojiPickerPopoverProps {
  onSelectEmoji: (emoji: string) => void;
  onClose: () => void;
  anchorRect: DOMRect;
  selectedEmojis?: string[];
  placement?: 'above' | 'below' | 'left';
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
}

export function EmojiPickerPopover({
  onSelectEmoji,
  onClose,
  anchorRect,
  selectedEmojis,
  placement = 'above',
  onMouseEnter,
  onMouseLeave,
}: EmojiPickerPopoverProps): React.JSX.Element {
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [sharedEmojis] = useSetting('sharedEmojis');
  const [customEmojis] = useSetting(emojiListKey('customEmojis', sharedEmojis));
  const searchInputRef = useRef<HTMLInputElement>(null);
  const scrollableRef = useRef<HTMLDivElement>(null);
  const sectionRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  // Focus the search input automatically when expanded
  useEffect(() => {
    if (isSearchOpen) {
      searchInputRef.current?.focus();
    }
  }, [isSearchOpen]);

  const searchResults = useMemo(
    () => (searchQuery.trim() ? searchEmojis(searchQuery) : []),
    [searchQuery],
  );

  const displayGroups = useMemo(
    () => [
      ...(customEmojis.length > 0
        ? [{ id: 'favorites', name: 'Favorites', icon: '⭐', emojis: customEmojis }]
        : []),
      ...GROUPS,
    ],
    [customEmojis],
  );

  const jumpToGroup = (id: string): void => {
    const target = sectionRefs.current.get(id);
    if (target && scrollableRef.current) {
      const top = target.offsetTop - scrollableRef.current.offsetTop;
      scrollableRef.current.scrollTo({ top, behavior: 'smooth' });
    }
  };

  const handleCloseSearch = (): void => {
    setSearchQuery('');
    setIsSearchOpen(false);
  };

  const isSearching = isSearchOpen && Boolean(searchQuery.trim());

  return (
    <ChevronMenu
      anchorRect={anchorRect}
      onClose={onClose}
      width={272}
      placement={placement}
      className="emoji-picker-pop menu-surface menu-surface--frosted"
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
    >
      <div className="edge-fade">
        <div ref={scrollableRef} className="emoji-picker-pop__scrollable edge-fade__scroll">
          {isSearching ? (
            <div className="emoji-picker-pop__section">
              <div className="emoji-picker-pop__header">Search results</div>
              {searchResults.length > 0 ? (
                <div className="emoji-picker-pop__grid">
                  {searchResults.map((emoji, idx) => {
                    const isSelected = selectedEmojis?.includes(emoji);
                    return (
                      <button
                        key={`${emoji}-${idx}`}
                        type="button"
                        className={`emoji-picker-pop__btn${isSelected ? ' emoji-picker-pop__btn--selected' : ''}`}
                        onClick={() => onSelectEmoji(emoji)}
                        title={emoji}
                      >
                        <span className="emoji-picker-pop__glyph">{emoji}</span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="hint emoji-picker-pop__empty">No emojis found</div>
              )}
            </div>
          ) : (
            displayGroups.map((cat) =>
              cat.emojis.length > 0 ? (
                <div
                  key={cat.id}
                  ref={(el) => {
                    if (el) sectionRefs.current.set(cat.id, el);
                    else sectionRefs.current.delete(cat.id);
                  }}
                  className="emoji-picker-pop__section"
                >
                  <div className="emoji-picker-pop__header">{cat.name}</div>
                  <div className="emoji-picker-pop__grid">
                    {cat.emojis.map((emoji, idx) => {
                      const isSelected = selectedEmojis?.includes(emoji);
                      return (
                        <button
                          key={`${emoji}-${idx}`}
                          type="button"
                          className={`emoji-picker-pop__btn${isSelected ? ' emoji-picker-pop__btn--selected' : ''}`}
                          onClick={() => onSelectEmoji(emoji)}
                          title={emoji}
                        >
                          <span className="emoji-picker-pop__glyph">{emoji}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null,
            )
          )}
        </div>
      </div>

      <div className="emoji-picker-pop__footer">
        {isSearchOpen ? (
          <div className="emoji-picker-pop__search-wrap">
            <Search size={12} className="emoji-picker-pop__search-icon" />
            <input
              ref={searchInputRef}
              type="text"
              className="emoji-picker-pop__search-input"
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
              className="emoji-picker-pop__search-clear"
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleCloseSearch}
              title="Close search"
              aria-label="Close search"
            >
              <X size={12} />
            </button>
          </div>
        ) : (
          <>
            <button
              type="button"
              className="emoji-picker-pop__tab emoji-picker-pop__tab--search"
              title="Search emojis"
              aria-label="Search emojis"
              onClick={() => setIsSearchOpen(true)}
            >
              <Search size={13} className="emoji-picker-pop__tab-icon" />
            </button>
            {displayGroups.map((cat) => (
              <button
                key={cat.id}
                type="button"
                className="emoji-picker-pop__tab"
                title={cat.name}
                onClick={() => jumpToGroup(cat.id)}
              >
                <span className="emoji-picker-pop__tab-icon">{cat.icon}</span>
              </button>
            ))}
          </>
        )}
      </div>
    </ChevronMenu>
  );
}
