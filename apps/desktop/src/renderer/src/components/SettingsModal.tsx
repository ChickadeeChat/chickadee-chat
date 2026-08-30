import { Fragment, useState, useEffect, useRef } from 'react';
import { User, Mic, Volume2, Sliders, X, Video, Monitor, MessageSquare, Search, Keyboard, Music2, Smile, Wifi } from 'lucide-react';
import { resetSettingsPatch, sanitizeUiAccentColor, type PersistedSettings } from '@chickadee/shared';

import { useSetting } from '../hooks/useSetting';
import { DEFAULT_UI_ACCENT, resolveOnAccent } from '../lib/userColors';
import { writeSetting } from '../lib/settings';
import type { SettingsModalProps, TabId } from './settings/types';
import { SUBSECTIONS, TAB_LABELS, getSearchResults } from './settings/searchIndex';

// Sidebar nav structure: two titled groups of tabs. Labels come from TAB_LABELS
// (also used by the search breadcrumbs) so the two can't drift apart.
const NAV_SECTIONS: { title: string; tabs: { id: TabId; icon: typeof User }[] }[] = [
  { title: 'User Settings', tabs: [{ id: 'profile', icon: User }] },
  {
    title: 'App Settings',
    tabs: [
      { id: 'audio', icon: Mic },
      { id: 'video', icon: Video },
      { id: 'sfx', icon: Volume2 },
      { id: 'soundboard', icon: Music2 },
      { id: 'chat', icon: MessageSquare },
      { id: 'reactions', icon: Smile },
      { id: 'keybindings', icon: Keyboard },
      { id: 'ui', icon: Monitor },
      { id: 'connection', icon: Wifi },
      { id: 'app', icon: Sliders },
    ],
  },
];
import { useSharedMicMeter } from './settings/MicMeter';
import { ProfileTab } from './settings/ProfileTab';
import { AudioTab } from './settings/AudioTab';
import { VideoTab } from './settings/VideoTab';
import { SfxTab } from './settings/SfxTab';
import { SoundboardTab } from './settings/SoundboardTab';
import { ChatTab } from './settings/ChatTab';
import { ReactionsTab } from './settings/ReactionsTab';
import { UiTab } from './settings/UiTab';
import { KeybindingsTab } from './settings/KeybindingsTab';
import { AppTab } from './settings/AppTab';
import { ConnectionTab } from './settings/ConnectionTab';

export type { SettingsModalProps } from './settings/types';

export function SettingsModal(props: SettingsModalProps): React.JSX.Element {
  const { displayName, initialTab, onClose, onChangeName, analyserNode } = props;

  const [name, setName] = useState(displayName);
  const [activeTab, setActiveTab] = useState<TabId>((initialTab as TabId) ?? 'profile');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const searchInputRef = useRef<HTMLInputElement>(null);

  /**
   * The section a jump is currently targeting. Handed to tabs so a collapsed
   * disclosure can open itself first — a search result pointing inside one
   * would otherwise scroll to an element that isn't rendered, and silently do
   * nothing. Set before the scroll: React commits the open state during this
   * click, and the setTimeout below runs as a later macrotask, by which point
   * the target exists.
   */
  const [pendingSectionId, setPendingSectionId] = useState<string | null>(null);

  /**
   * Settings always wears the user's OWN accent, never the Space's — the Space
   * styles the shell, not the window you configure yourself in. Applied as a
   * scoped override of the same two raw vars App.tsx sets on :root, with the
   * tokens derived from them re-declared by `.accent-scope` (theme.css).
   */
  const [ownUiAccentColor] = useSetting('uiAccentColor');
  const accent = sanitizeUiAccentColor(ownUiAccentColor) || DEFAULT_UI_ACCENT;

  function scrollToSection(id: string): void {
    setPendingSectionId(id);
    // Deferred, for BOTH callers: a collapsed disclosure only renders its
    // children once the state above commits, and a search jump also has to wait
    // for the tab switch. Scrolling synchronously here would find no element.
    setTimeout(() => {
      document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 0);
  }

  function handleSearchResultClick(entry: { tab: TabId; sectionId?: string }): void {
    setActiveTab(entry.tab);
    setSearchQuery('');
    setHighlightedIndex(-1);
    if (entry.sectionId) scrollToSection(entry.sectionId);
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



  // One shared analyser reader feeds every mic-level bar (see useSharedMicMeter).
  const micBars = useRef<Set<HTMLDivElement>>(new Set());
  useSharedMicMeter(activeTab === 'audio' ? analyserNode : null, micBars);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  function commitName(): void {
    const trimmed = name.trim();
    if (trimmed) onChangeName(trimmed);
  }

  function resetAppSettings(): void {
    // Derived from SETTING_RESET_POLICY rather than listed by hand: the list
    // this replaced had silently stopped resetting five preferences.
    for (const [key, value] of Object.entries(resetSettingsPatch())) {
      writeSetting(key as keyof PersistedSettings, value as never);
    }
  }

  const searchResults = getSearchResults(searchQuery);
  const showResults = searchFocused && searchQuery.trim().length > 0;

  return (
    <div
      className="backdrop backdrop--scrim backdrop--modal accent-scope"
      style={{ '--orange': accent, '--on-accent': resolveOnAccent(accent) } as React.CSSProperties}
      onClick={onClose}
    >
      <div className="settings-panel" onClick={(e) => e.stopPropagation()}>

        {/* Left Sidebar Menu */}
        <div className="settings-sidebar">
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
                className="search-field__clear"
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
                      key={`${entry.tab}-${entry.label}`}
                      className={`settings-sidebar__search-result${i === highlightedIndex ? ' settings-sidebar__search-result--highlighted' : ''}`}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => handleSearchResultClick(entry)}
                      onMouseEnter={() => setHighlightedIndex(i)}
                    >
                      <span className="settings-sidebar__search-result-label">{entry.label}</span>
                      <span className="settings-sidebar__search-result-breadcrumb">
                        {TAB_LABELS[entry.tab]}
                        {entry.sectionId
                          ? ` › ${SUBSECTIONS[entry.tab]?.find((s) => s.id === entry.sectionId)?.label ?? ''}`
                          : ''}
                      </span>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>
          <div className="settings-sidebar__nav">
          {NAV_SECTIONS.map((group) => (
            <Fragment key={group.title}>
              <div className="settings-sidebar__title">{group.title}</div>
              {group.tabs.map(({ id, icon: Icon }) => (
                <Fragment key={id}>
                  <button
                    className={`settings-sidebar__item${activeTab === id ? ' settings-sidebar__item--active' : ''}`}
                    onClick={() => setActiveTab(id)}
                  >
                    <Icon size={15} />
                    <span>{TAB_LABELS[id]}</span>
                  </button>
                  {activeTab === id && SUBSECTIONS[id] && (
                    <div className="settings-sidebar__sub-items">
                      {SUBSECTIONS[id]!.map((s) => (
                        <button key={s.id} className="settings-sidebar__sub-item" onClick={() => scrollToSection(s.id)}>{s.label}</button>
                      ))}
                    </div>
                  )}
                </Fragment>
              ))}
            </Fragment>
          ))}
          </div>

        </div>

        {/* Right Content Panel */}
        <div className="settings-content">
          <div className="settings-content__head">
            <h2 className="settings-content__title">{TAB_LABELS[activeTab]}</h2>
            <button className="icon-btn" onClick={onClose} aria-label="Close settings">
              <X size={18} />
            </button>
          </div>

          <div className="settings-content__body">
            {activeTab === 'profile' && (
              <ProfileTab {...props} name={name} setName={setName} commitName={commitName} />
            )}
            {activeTab === 'audio' && (
              <AudioTab {...props} micBars={micBars} />
            )}
            {activeTab === 'video' && <VideoTab {...props} />}
            {activeTab === 'sfx' && <SfxTab {...props} />}
            {activeTab === 'soundboard' && <SoundboardTab {...props} />}
            {activeTab === 'chat' && <ChatTab {...props} />}
            {activeTab === 'reactions' && <ReactionsTab />}
            {activeTab === 'ui' && <UiTab {...props} />}
            {activeTab === 'keybindings' && (
              <KeybindingsTab {...props} />
            )}
            {activeTab === 'connection' && <ConnectionTab {...props} openSectionId={pendingSectionId} />}
            {activeTab === 'app' && <AppTab {...props} onResetSettings={resetAppSettings} />}
          </div>

          <div className="settings-content__foot">
            <button className="btn btn--primary" onClick={() => { commitName(); onClose(); }}>
              Done
            </button>
          </div>
        </div>

      </div>
    </div>
  );
}
