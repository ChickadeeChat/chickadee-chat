import { useState, useRef, useMemo } from 'react';
import { Search } from 'lucide-react';
import { ChevronMenu } from './ChevronMenu';
import { EmojiSearchField } from './EmojiSearchField';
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
  const scrollableRef = useRef<HTMLDivElement>(null);
  const sectionRefs = useRef<Map<string, HTMLDivElement>>(new Map());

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

  const cell = (emoji: string, idx: number): React.JSX.Element => (
    <button
      key={`${emoji}-${idx}`}
      type="button"
      className={`emoji-cell${selectedEmojis?.includes(emoji) ? ' emoji-cell--selected' : ''}`}
      onClick={() => onSelectEmoji(emoji)}
      title={emoji}
    >
      <span className="emoji-cell__glyph">{emoji}</span>
    </button>
  );

  return (
    <ChevronMenu
      anchorRect={anchorRect}
      onClose={onClose}
      width={272}
      placement={placement}
      className="emoji-picker-pop menu-surface"
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
    >
      <div className="scroll-host">
        <div ref={scrollableRef} className="emoji-picker-pop__scrollable">
          {isSearching ? (
            <div className="emoji-picker-pop__section">
              <div className="menu-label">Search results</div>
              {searchResults.length > 0 ? (
                <div className="emoji-picker-pop__grid">{searchResults.map(cell)}</div>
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
                  <div className="menu-label">{cat.name}</div>
                  <div className="emoji-picker-pop__grid">{cat.emojis.map(cell)}</div>
                </div>
              ) : null,
            )
          )}
        </div>
      </div>

      <div className="emoji-picker-pop__footer">
        {isSearchOpen ? (
          <EmojiSearchField query={searchQuery} onQuery={setSearchQuery} onClose={handleCloseSearch} />
        ) : (
          <>
            <button
              type="button"
              className="emoji-picker-pop__tab emoji-picker-pop__tab--search"
              title="Search emojis"
              aria-label="Search emojis"
              onClick={() => setIsSearchOpen(true)}
            >
              <Search size={14} className="emoji-picker-pop__tab-icon" />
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
