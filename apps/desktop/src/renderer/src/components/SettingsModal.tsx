import { useState } from 'react';
import { User, Mic, Volume2, Sliders, Video, Monitor, MessageSquare, Keyboard, Music2, Smile, Wifi, Bell, FolderOpen } from 'lucide-react';
import { resetSettingsPatch } from '@chickadee/shared';

import { useSetting } from '../hooks/useSetting';
import { DEFAULT_UI_ACCENT } from '../lib/userColors';
import { writeSettings } from '../lib/settings';
import { SettingsShell, type NavTab } from './settings/SettingsShell';
import type { SettingsModalProps, TabId } from './settings/types';
import { SECTIONS, TAB_LABELS } from './settings/settingsRows';
import { SettingsSearch } from './settings/SettingsSearch';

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

  /**
   * Settings always wears the user's OWN accent, never the Space's — the Space
   * styles the shell, not the window you configure yourself in. Applied as a
   * scoped override of the same two raw vars App.tsx sets on :root, with the
   * tokens derived from them re-declared by `.accent-scope` (theme.css).
   */
  const [ownUiAccentColor] = useSetting('uiAccentColor');
  const accent = ownUiAccentColor || DEFAULT_UI_ACCENT;

  function resetAppSettings(): void {
    // Derived from SETTING_RESET_POLICY rather than listed by hand: the list
    // this replaced had silently stopped resetting five preferences.
    writeSettings(resetSettingsPatch());
  }

  return (
    <SettingsShell
      nav={NAV}
      active={activeTab}
      onSelect={setActiveTab}
      head={<SettingsSearch />}
      initialJump={initialSectionId ? { tab: activeTab, section: initialSectionId } : undefined}
      onClose={onClose}
      accent={accent}
    >
      {activeTab === 'profile' && (
        <ProfileTab isOwner={props.isOwner} />
      )}
      {activeTab === 'audio' && (
        <AudioTab {...props} />
      )}
      {activeTab === 'video' && <VideoTab {...props} />}
      {activeTab === 'sfx' && <SfxTab />}
      {activeTab === 'soundboard' && <SoundboardTab />}
      {activeTab === 'chat' && <ChatTab {...props} />}
      {activeTab === 'reactions' && <ReactionsTab />}
      {activeTab === 'files' && <FilesTab />}
      {activeTab === 'notifications' && <NotificationsTab />}
      {activeTab === 'ui' && <UiTab />}
      {activeTab === 'keybindings' && <KeybindingsTab />}
      {activeTab === 'connection' && <ConnectionTab />}
      {activeTab === 'app' && <AppTab {...props} onResetSettings={resetAppSettings} />}
    </SettingsShell>
  );
}
