import type { IncomingFilesPolicy } from '@chickadee/shared';

import { useSetting } from '../../hooks/useSetting';
import { UPLOAD_LIMIT_CHOICES_MBPS, normalizeUploadLimitMbps } from '../../lib/filePolicy';
import { store } from '../../lib/settings';
import { SegmentedRow } from './SegmentedRow';
import { SelectRow } from './SelectRow';
import { SettingsRow } from './SettingsRow';
import { SettingsSection } from './SettingsSection';
import { ToggleRow } from './ToggleRow';

const INCOMING_HINTS: Record<IncomingFilesPolicy, string> = {
  everyone: 'Anyone in the Space can offer you a file, and you decide on each one.',
  trusted: 'Offers from anyone who is not a trusted sender are declined without a prompt.',
  nobody: 'Every offer is declined without a prompt.',
};

const LIMIT_OPTIONS = UPLOAD_LIMIT_CHOICES_MBPS.map((mbps) => ({
  value: String(mbps),
  label: mbps === 0 ? 'Unlimited' : `${mbps} Mbps`,
}));

export function FilesTab(): React.JSX.Element {
  const [incomingFiles, setIncomingFiles] = useSetting('incomingFiles');
  const [autoAcceptEnabled, setAutoAcceptEnabled] = useSetting('autoAcceptEnabled');
  const [autoAcceptUsers] = useSetting('autoAcceptUsers');
  const [downloadDirectory, setDownloadDirectory] = useSetting('downloadDirectory');
  const [uploadLimitMbps, setUploadLimitMbps] = useSetting('uploadLimitMbps');
  const [uploadLimitScope, setUploadLimitScope] = useSetting('uploadLimitScope');
  const limit = normalizeUploadLimitMbps(uploadLimitMbps);

  // Reads the bridge directly rather than threading a prop through SettingsModal:
  // the picker is a picker, not a persistence round-trip (the SoundboardStorageRow precedent).
  const chooseDownloadFolder = (): void => {
    void window.chickadee?.fileTransfer?.chooseDownloadDirectory?.().then((dir) => {
      if (dir) setDownloadDirectory(dir);
    });
  };

  return (
    <>
      <SettingsSection id="section-files-receiving" title="Receiving Files" />

      <SegmentedRow
        label="Who can send you files"
        hint={INCOMING_HINTS[incomingFiles] ?? INCOMING_HINTS.everyone}
        value={incomingFiles}
        onChange={setIncomingFiles}
        options={[
          { value: 'everyone', label: 'Everyone' },
          { value: 'trusted', label: 'Trusted senders' },
          { value: 'nobody', label: 'Nobody' },
        ]}
      />

      <ToggleRow
        label="Auto-accept files from trusted senders"
        hint="Their files skip the prompt and save straight to the folder below."
        value={autoAcceptEnabled}
        onChange={setAutoAcceptEnabled}
        disabled={incomingFiles === 'nobody'}
      />

      <SettingsRow
        label="Save received files to"
        hint={
          downloadDirectory ? (
            <><strong>{downloadDirectory}</strong>. Location for received files and default folder for save dialogs.</>
          ) : (
            'Your Downloads folder. Location for received files and default folder for save dialogs.'
          )
        }
      >
        <div style={{ display: 'flex', gap: 'var(--s-2)', alignItems: 'center' }}>
          {downloadDirectory && (
            <button className="seg-btn" onClick={() => setDownloadDirectory('')}>
              Use Downloads
            </button>
          )}
          <button className="seg-btn" onClick={chooseDownloadFolder}>
            Change…
          </button>
        </div>
      </SettingsRow>

      <SettingsRow
        label="Trusted senders"
        hint={
          autoAcceptUsers.length > 0
            ? 'Files from these people are accepted automatically while auto-accept is on.'
            : 'Tick "Always accept" on an incoming-file prompt, or right-click someone, to trust them.'
        }
      >
        {autoAcceptUsers.length > 0 ? (
          <div className="mod-banlist">
            {autoAcceptUsers.map((u) => (
              <div key={u.userId} className="mod-row">
                <span className="mod-row__label" title={u.userId}>
                  {u.displayName || u.userId}
                </span>
                <button className="seg-btn" onClick={() => store.removeAutoAcceptUser(u.userId)}>
                  Remove
                </button>
              </div>
            ))}
          </div>
        ) : null}
      </SettingsRow>

      <hr className="settings-divider" />
      <SettingsSection id="section-files-uploads" title="Uploads" />

      <SelectRow
        label="Upload speed limit"
        hint="One budget shared by every file you send, however many are going at once."
        value={String(limit)}
        onChange={(value) => setUploadLimitMbps(Number(value))}
        options={LIMIT_OPTIONS}
      />

      <SegmentedRow
        label="Apply the limit"
        hint="While in a room keeps uploads from crowding your call, and lets them run at full speed otherwise."
        value={uploadLimitScope}
        onChange={setUploadLimitScope}
        options={[
          { value: 'room', label: 'While in a room' },
          { value: 'always', label: 'Always' },
        ]}
        disabled={limit === 0}
      />
    </>
  );
}
