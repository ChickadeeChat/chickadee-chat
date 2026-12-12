import { useMemo, useState } from 'react';
import { Info, Bug, CircleHelp, FileText, RefreshCw, Scale, Settings, ShieldCheck } from 'lucide-react';
import { SOURCE_URL } from '@chickadee/shared';
import { Logo } from './Logo';
import { HelpTab, HELP_SECTIONS } from './HelpTab';
import { PrivacyTab, PRIVACY_SECTIONS } from './PrivacyTab';
import { SettingsShell, type NavTab } from './settings/SettingsShell';
import { SettingsCard } from './settings/SettingsCard';
import { getAppVersion } from '../lib/appInfo';
import { openModal } from '../lib/modals';
import { parseChangelog } from '../lib/changelog';
import { LEGAL_NOTICES } from '../lib/legalNotices';
import type { UpdateStatus } from '../hooks/useAppUpdate';
// Six levels up to the repo root. Inlined into the renderer chunk at build time,
// so it ships under electron-builder's `files: [out/**]` with no runtime read.
import CHANGELOG from '../../../../../../CHANGELOG.md?raw';

const RELEASES = parseChangelog(CHANGELOG);

export type AboutTabId = 'about' | 'help' | 'privacy' | 'legal';

const TAB_LABELS: Record<AboutTabId, string> = {
  about: 'About',
  help: 'Help',
  privacy: 'Privacy',
  legal: 'Legal',
};

const VERSION = { id: 'about-version', title: 'Version & updates' };
export const WHATS_NEW = { id: 'about-whats-new', title: "What's new" };
const LICENCE = { id: 'legal-licence', title: 'Chickadee Chat' };
const OPEN_SOURCE = { id: 'legal-open-source', title: 'Open-source software' };

const TABS: NavTab<AboutTabId>[] = [
  { id: 'about', label: TAB_LABELS.about, icon: Info, sections: RELEASES.length > 0 ? [VERSION, WHATS_NEW] : [VERSION] },
  { id: 'help', label: TAB_LABELS.help, icon: CircleHelp, sections: HELP_SECTIONS },
  { id: 'privacy', label: TAB_LABELS.privacy, icon: ShieldCheck, sections: PRIVACY_SECTIONS },
  { id: 'legal', label: TAB_LABELS.legal, icon: Scale, sections: [LICENCE, OPEN_SOURCE] },
];

export interface AboutModalProps {
  onClose: () => void;
  updateStatus: UpdateStatus;
  updateVersion: string | null;
  updateError: string | null;
  onCheckForUpdates: () => void;
  onDownload: () => void;
  onInstall: () => void;
  releaseNotes: string | null;
  initialTab?: AboutTabId;
  initialSection?: string;
}

/** One-line status under the version, for the manual "Check for Updates" click. */
function updateStatusLabel(status: UpdateStatus, version: string | null, error: string | null): string | null {
  switch (status) {
    case 'checking':
      return 'Checking for updates…';
    case 'not-available':
      return "You're up to date.";
    case 'available':
      return `Update available · v${version}`;
    case 'downloading':
      return 'Downloading update…';
    case 'downloaded':
      return `Update ready · v${version}`;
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
  onDownload,
  onInstall,
  releaseNotes,
  initialTab = 'about',
  initialSection,
}: AboutModalProps): React.JSX.Element {
  const [activeTab, setActiveTab] = useState<AboutTabId>(initialTab);
  const pending = useMemo(
    () => (updateStatus === 'downloaded' ? parseChangelog(releaseNotes ?? '')[0] : undefined),
    [updateStatus, releaseNotes],
  );
  const statusLabel = updateStatusLabel(updateStatus, updateVersion, updateError);
  const checking = updateStatus === 'checking';

  return (
    <SettingsShell
      nav={[{ tabs: TABS }]}
      active={activeTab}
      onSelect={setActiveTab}
      onClose={onClose}
      initialSection={initialSection}
      head={
        <div className="about-modal__sidebar-brand">
          <Logo size={18} staticLogo className="about-modal__sidebar-logo" />
          <span className="about-modal__sidebar-wordmark">CHICKADEE CHAT</span>
        </div>
      }
      footer={
        <button
          type="button"
          className="btn btn--secondary btn--block"
          onClick={() => openModal({ kind: 'settings', tab: 'profile' })}
        >
          <Settings size={16} />
          <span>Settings</span>
        </button>
      }
    >
      {activeTab === 'about' && (
        <>
          <SettingsCard id={VERSION.id} title={VERSION.title} wide>
            <div className="about-modal">
              <Logo size={48} staticLogo />
              <div className="dialog-title">Chickadee Chat</div>
              <div className="about-modal__version">Version {getAppVersion()}</div>
              <p className="about-modal__tagline">
                A lightweight peer-to-peer chat app for friends.
              </p>
              {window.chickadee?.updateHost && (
                <button
                  className="btn btn--secondary btn--compact about-modal__check-btn"
                  disabled={checking}
                  onClick={onCheckForUpdates}
                >
                  <RefreshCw size={16} />
                  Check for Updates
                </button>
              )}
              <button className="btn btn--secondary btn--compact" onClick={() => openModal({ kind: 'report' })}>
                <Bug size={16} />
                Report a problem
              </button>
              {statusLabel && <p className="about-modal__update-status">{statusLabel}</p>}
              {updateStatus === 'available' && (
                <button className="btn btn--primary btn--compact" onClick={onDownload}>
                  Download now
                </button>
              )}
              {updateStatus === 'downloaded' && (
                <button className="btn btn--primary btn--compact" onClick={onInstall}>
                  Restart &amp; Update
                </button>
              )}
            </div>
          </SettingsCard>

          {RELEASES.length > 0 && (
            <SettingsCard id={WHATS_NEW.id} title={WHATS_NEW.title} wide>
              <div className="about-modal__notes">
                {(pending && pending.bullets.length > 0 ? [{ ...pending, date: 'Ready to install' }, ...RELEASES] : RELEASES).map((release) => (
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
            </SettingsCard>
          )}
        </>
      )}

      {activeTab === 'help' && <HelpTab />}

      {activeTab === 'privacy' && <PrivacyTab />}

      {activeTab === 'legal' && (
        <>
          <SettingsCard id={LICENCE.id} title={LICENCE.title} wide>
            <p className="legal-modal__intro">© 2026 The Chickadee Chat contributors. Licensed under the GNU AGPL, version 3 only; provided as is, without warranty.</p>
            <a className="legal-modal__entry-source" href={SOURCE_URL} target="_blank" rel="noreferrer">
              Source
            </a>
          </SettingsCard>
          <SettingsCard
            id={OPEN_SOURCE.id}
            title={OPEN_SOURCE.title}
            wide
            action={
              <button type="button" className="btn btn--secondary btn--compact" onClick={() => window.chickadee.openNotices()}>
                <FileText size={16} />
                Open full notices
              </button>
            }
          >
            <p className="legal-modal__intro">
              Chickadee Chat is built with the following open-source software and assets. Their full licence texts are in THIRD_PARTY_NOTICES.txt in Chickadee's install folder.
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
          </SettingsCard>
        </>
      )}
    </SettingsShell>
  );
}
