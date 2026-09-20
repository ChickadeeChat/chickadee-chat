import { useState } from 'react';
import { Info, CircleHelp, Scale, Settings } from 'lucide-react';
import { Logo } from './Logo';
import { SettingsShell } from './settings/SettingsShell';
import { getAppVersion } from '../lib/appInfo';
import { parseChangelog } from '../lib/changelog';
import { LEGAL_NOTICES } from '../lib/legalNotices';
import type { UpdateStatus } from '../hooks/useAppUpdate';
// Six levels up to the repo root. Inlined into the renderer chunk at build time,
// so it ships under electron-builder's `files: [out/**]` with no runtime read.
import CHANGELOG from '../../../../../../CHANGELOG.md?raw';

const RELEASES = parseChangelog(CHANGELOG);

const TIPS: string[] = [
  'Push-to-talk and mute/deafen hotkeys work system-wide. Set them in Settings → Keybindings, and pick a key you’re not using in-game.',
  'Share a Space with friends using its invite code (Space banner → copy code). No signup needed.',
  'Only one screen or camera can be the spotlighted "stage" at a time; screen shares claim it automatically, or spotlight your own camera from its tile.',
  'Watching the stage or someone’s camera is opt-in. Click Watch to start receiving that video.',
  'Drag and drop a file onto someone’s name in the USERS list to send it directly, peer-to-peer.',
  'The Soundboard lets everyone in the room hear a clip instantly. Enable it in Settings → Soundboard.',
  'Right-click a name to adjust their volume, silence them, or (for Space Owners/Moderators) moderate them.',
  'Your Space Owner (gold crown) can lock the Space or rooms, ban, and transfer ownership; each room also has a temporary Moderator (silver crown).',
];

export type AboutTabId = 'about' | 'help' | 'legal';

const TAB_LABELS: Record<AboutTabId, string> = {
  about: 'About',
  help: 'Help',
  legal: 'Legal Information',
};

const TABS: { id: AboutTabId; icon: typeof Info }[] = [
  { id: 'about', icon: Info },
  { id: 'help', icon: CircleHelp },
  { id: 'legal', icon: Scale },
];

export interface AboutModalProps {
  onClose: () => void;
  updateStatus: UpdateStatus;
  updateVersion: string | null;
  updateError: string | null;
  onCheckForUpdates: () => void;
  onOpenSettings: () => void;
  initialTab?: AboutTabId;
}

/** One-line status under the version, for the manual "Check for Updates" click. */
function updateStatusLabel(status: UpdateStatus, version: string | null, error: string | null): string | null {
  switch (status) {
    case 'checking':
      return 'Checking for updates…';
    case 'not-available':
      return "You're up to date.";
    case 'available':
      return `Update available (v${version})`;
    case 'downloading':
      return 'Downloading update…';
    case 'downloaded':
      return `Update v${version} ready. Restart to install.`;
    case 'error':
      return `Couldn't check for updates${error ? `: ${error}` : ''}`;
    default:
      return null;
  }
}

export function AboutModal({
  onClose,
  updateStatus,
  updateVersion,
  updateError,
  onCheckForUpdates,
  onOpenSettings,
  initialTab = 'about',
}: AboutModalProps): React.JSX.Element {
  const [activeTab, setActiveTab] = useState<AboutTabId>(initialTab);
  const statusLabel = updateStatusLabel(updateStatus, updateVersion, updateError);
  const checking = updateStatus === 'checking';

  const sidebar = (
    <>
      <div className="settings-sidebar__nav">
        <div className="about-modal__sidebar-brand">
          <Logo size={18} staticLogo className="about-modal__sidebar-logo" />
          <span className="about-modal__sidebar-wordmark">CHICKADEE CHAT</span>
        </div>
        {TABS.map(({ id, icon: Icon }) => (
          <button
            key={id}
            className={`settings-sidebar__item${activeTab === id ? ' settings-sidebar__item--active' : ''}`}
            onClick={() => setActiveTab(id)}
          >
            <Icon size={15} />
            <span>{TAB_LABELS[id]}</span>
          </button>
        ))}
      </div>

      <div className="settings-sidebar__footer">
        <button
          type="button"
          className="settings-sidebar__item"
          onClick={() => {
            onClose();
            onOpenSettings();
          }}
        >
          <Settings size={15} />
          <span>Settings</span>
        </button>
      </div>
    </>
  );

  return (
    <SettingsShell title={TAB_LABELS[activeTab]} onClose={onClose} sidebar={sidebar}>
      {activeTab === 'about' && (
        <div className="about-modal">
          <Logo size={48} staticLogo />
          <div className="about-modal__name">Chickadee Chat</div>
          <div className="about-modal__version">Version {getAppVersion()}</div>
          <p className="about-modal__tagline">
            A lightweight peer-to-peer voice, video and file-sharing app.
          </p>
          <button
            className="btn btn--secondary btn--pill about-modal__check-btn"
            disabled={checking}
            onClick={onCheckForUpdates}
          >
            Check for Updates
          </button>
          {statusLabel && <p className="about-modal__update-status">{statusLabel}</p>}
          {RELEASES.length > 0 && (
            <div className="about-modal__notes">
              <h3 className="about-modal__notes-title">What's new</h3>
              {RELEASES.map((release) => (
                <div key={release.version}>
                  <div className="about-modal__release-head">
                    <span className="about-modal__release-version">{release.version}</span>
                    <span className="about-modal__release-date">{release.date}</span>
                  </div>
                  <ul className="about-modal__bullets">
                    {release.bullets.map((bullet) => (
                      <li key={bullet}>{bullet}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {activeTab === 'help' && (
        <ul className="help-modal__list">
          {TIPS.map((tip) => (
            <li key={tip}>{tip}</li>
          ))}
        </ul>
      )}

      {activeTab === 'legal' && (
        <>
          <p className="legal-modal__intro">
            Chickadee Chat is built with the following open-source software and assets.
          </p>
          <ul className="legal-modal__list">
            {LEGAL_NOTICES.map((entry) => (
              <li key={entry.name} className="legal-modal__entry">
                <div className="legal-modal__entry-head">
                  <span className="legal-modal__entry-name">{entry.name}</span>
                  <a href={entry.licenseUrl} target="_blank" rel="noreferrer">
                    {entry.license}
                  </a>
                </div>
                {entry.note && <p className="hint legal-modal__entry-note">{entry.note}</p>}
                {entry.sourceUrl && (
                  <a className="legal-modal__entry-source" href={entry.sourceUrl} target="_blank" rel="noreferrer">
                    Source
                  </a>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </SettingsShell>
  );
}
