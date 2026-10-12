import { useEffect, useState, useRef } from 'react';
import { User, Mic, Volume2, Sliders, X, Video, Monitor, MessageSquare, Search, Keyboard, Music2, Smile, Wifi, Bell, FolderOpen } from 'lucide-react';
import { resetSettingsPatch } from '@chickadee/shared';

import { useSetting } from '../hooks/useSetting';
import { DEFAULT_UI_ACCENT } from '../lib/userColors';
import { writeSettings } from '../lib/settings';
import { SettingsShell, type NavTab } from './settings/SettingsShell';
import type { SettingsModalProps, TabId } from './settings/types';
import { SECTIONS, TAB_LABELS, getSearchResults, sectionTitle } from './settings/settingsRows';

const tab = (id: TabId, icon: NavTab<TabId>['icon']): NavTab<TabId> => ({ id, label: TAB_LABELS[id], icon, sections: SECTIONS[id] });

// Two titled groups of tabs; labels and sections come from the declarations search reads, so they can't drift apart.
const NAV = [
  { title: 'User settings', tabs: [tab('profile', User)] },
  {
    title: 'App settings',
    tabs: [
      tab('audio', Mic),
      tab('video', Video),
      tab('sfx', Volume2),
      tab('soundboard', Music2),
      tab('chat', MessageSquare),
      tab('reactions', Smile),
      tab('files', FolderOpen),
      tab('notifications', Bell),
      tab('keybindings', Keyboard),
      tab('ui', Monitor),
      tab('connection', Wifi),
      tab('app', Sliders),
    ],
  },
];
import { ProfileTab } from './settings/ProfileTab';
import { AudioTab } from './settings/AudioTab';
import { VideoTab } from './settings/VideoTab';
import { SfxTab } from './settings/SfxTab';
import { SoundboardTab } from './settings/SoundboardTab';
import { ChatTab } from './settings/ChatTab';
import { ReactionsTab } from './settings/ReactionsTab';
import { FilesTab } from './settings/FilesTab';
import { NotificationsTab } from './settings/NotificationsTab';
import { UiTab } from './settings/UiTab';
import { KeybindingsTab } from './settings/KeybindingsTab';
import { AppTab } from './settings/AppTab';
import { ConnectionTab } from './settings/ConnectionTab';

export type { SettingsModalProps } from './settings/types';

export function SettingsModal(props: SettingsModalProps): React.JSX.Element {
  const { initialTab, initialSectionId, onClose } = props;

  const [activeTab, setActiveTab] = useState<TabId>((initialTab as TabId) ?? 'profile');

  useEffect(() => {
    if (initialSectionId) {
      scrollToSection(initialSectionId);
    }
  }, [initialSectionId]);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [inView, setInView] = useState<string | null>(null);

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
  const accent = ownUiAccentColor || DEFAULT_UI_ACCENT;

  useEffect(() => {
    const ids: string[] = SECTIONS[activeTab].map((s) => s.id);
    const seen = new Map<string, boolean>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const e of entries) seen.set(e.target.id, e.isIntersecting);
        setInView(ids.find((id) => seen.get(id)) ?? null);
      },
      { rootMargin: '0px 0px -55% 0px' },
    );
    for (const id of ids) {
      const el = document.getElementById(id);
      if (el) observer.observe(el);
    }
    return () => {
      observer.disconnect();
      setInView(null);
    };
  }, [activeTab]);

  function scrollToSection(id: string): void {
    setPendingSectionId(id);
    // Deferred, for BOTH callers: a collapsed disclosure only renders its
    // children once the state above commits, and a search jump also has to wait
    // for the tab switch. Scrolling synchronously here would find no element.
    setTimeout(() => {
      document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      // Cleared once consumed, so a repeat jump to the same section is a change tabs react to.
      setPendingSectionId(null);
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

  function resetAppSettings(): void {
    // Derived from SETTING_RESET_POLICY rather than listed by hand: the list
    // this replaced had silently stopped resetting five preferences.
    writeSettings(resetSettingsPatch());
  }

  const searchResults = getSearchResults(searchQuery);
  const showResults = searchFocused && searchQuery.trim().length > 0;

  const searchBox = (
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

  return (
    <SettingsShell
      nav={NAV}
      active={activeTab}
      onSelect={setActiveTab}
      head={searchBox}
      onSection={scrollToSection}
      inView={inView}
      onClose={onClose}
      accent={accent}
    >
      {activeTab === 'profile' && (
        <ProfileTab isOwner={props.isOwner} />
      )}
      {activeTab === 'audio' && (
        <AudioTab {...props} />
      )}
      {activeTab === 'video' && <VideoTab {...props} openSectionId={pendingSectionId} />}
      {activeTab === 'sfx' && <SfxTab />}
      {activeTab === 'soundboard' && <SoundboardTab openSectionId={pendingSectionId} />}
      {activeTab === 'chat' && <ChatTab {...props} />}
      {activeTab === 'reactions' && <ReactionsTab />}
      {activeTab === 'files' && <FilesTab />}
      {activeTab === 'notifications' && <NotificationsTab />}
      {activeTab === 'ui' && <UiTab />}
      {activeTab === 'keybindings' && (
        <KeybindingsTab onJump={(tab, sectionId) => handleSearchResultClick({ tab, sectionId })} />
      )}
      {activeTab === 'connection' && <ConnectionTab openSectionId={pendingSectionId} />}
      {activeTab === 'app' && <AppTab {...props} onResetSettings={resetAppSettings} />}
    </SettingsShell>
  );
}
