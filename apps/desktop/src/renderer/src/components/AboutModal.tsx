import { Modal } from './Modal';
import { Logo } from './Logo';
import { getAppVersion } from '../lib/appInfo';
import { parseChangelog } from '../lib/changelog';
import type { UpdateStatus } from '../hooks/useAppUpdate';
// Six levels up to the repo root. Inlined into the renderer chunk at build time,
// so it ships under electron-builder's `files: [out/**]` with no runtime read.
import CHANGELOG from '../../../../../../CHANGELOG.md?raw';

// Module scope: the bundled file cannot change while the app runs.
const RELEASES = parseChangelog(CHANGELOG);

interface AboutModalProps {
  onClose: () => void;
  updateStatus: UpdateStatus;
  updateVersion: string | null;
  updateError: string | null;
  onCheckForUpdates: () => void;
}

/** One-line status under the version, for the manual "Check for Updates" click. */
function updateStatusLabel(status: UpdateStatus, version: string | null, error: string | null): string | null {
  switch (status) {
    case 'checking':
      return 'Checking for updates…';
    case 'not-available':
      return "You're up to date.";
    case 'available':
      return `Update available — v${version}`;
    case 'downloading':
      return 'Downloading update…';
    case 'downloaded':
      return `Update v${version} ready — restart to install.`;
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
}: AboutModalProps): React.JSX.Element {
  const statusLabel = updateStatusLabel(updateStatus, updateVersion, updateError);
  const checking = updateStatus === 'checking';

  return (
    <Modal title="About" onClose={onClose}>
      <div className="about-modal">
        <Logo size={48} staticLogo />
        <div className="about-modal__name">Chickadee Chat</div>
        <div className="about-modal__version">Version {getAppVersion()}</div>
        <p className="about-modal__tagline">
          A lightweight peer-to-peer voice, video, and screen-share app.
        </p>
        <button className="btn btn--ghost" disabled={checking} onClick={onCheckForUpdates}>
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
    </Modal>
  );
}
