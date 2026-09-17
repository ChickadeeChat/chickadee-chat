import { useMemo, useState } from 'react';
import {
  MAX_SHARED_FOLDER_FILES,
  type IncomingFilesPolicy,
  type SharedFolderAudience,
  type SpacePresence,
} from '@chickadee/shared';
import type { ShareRootRefusal, SharedFolderSkipCounts } from '../../../../ipc/channels';
import { useSetting } from '../../hooks/useSetting';
import { useShareActivity } from '../../hooks/useShareActivity';
import { useSharedFolderStatus } from '../../hooks/useSharedFolderStatus';
import type { CatalogResult } from '../../hooks/useSharedFolderFetch';
import { LIMIT_CHOICES_MBPS, normalizeLimitMbps, type LimitDirection } from '../../lib/filePolicy';
import { store } from '../../lib/settings';
import { parseCatalog } from '../../lib/sharedFolderCatalog';
import { audienceFor } from '../../lib/sharedFolderPolicy';
import { resolveAccentColor } from '../../lib/userColors';
import { formatBytes } from '../../webrtc/fileTransferPolicy';
import { SegmentedGroup } from '../SegmentedGroup';
import { SharedFolderBrowser } from '../SharedFolderBrowser';
import { SegmentedRow } from './SegmentedRow';
import { SelectRow } from './SelectRow';
import { SettingsRow } from './SettingsRow';
import { SettingsSection } from './SettingsSection';
import { ToggleRow } from './ToggleRow';

const INCOMING_HINTS: Record<IncomingFilesPolicy, string> = {
  everyone: 'Anyone in the Space can offer you a file, and you decide on each one.',
  trusted: 'Offers from anyone who is not a Trusted File Sender are declined without a prompt.',
  nobody: 'Every offer is declined without a prompt.',
};

const limitOptions = (direction: LimitDirection) =>
  LIMIT_CHOICES_MBPS[direction].map((mbps) => ({
    value: String(mbps),
    label: mbps === 0 ? 'Unlimited' : `${mbps} Mbps`,
  }));
const UPLOAD_OPTIONS = limitOptions('upload');
const DOWNLOAD_OPTIONS = limitOptions('download');

const FOLDER_PROBLEMS: Record<ShareRootRefusal | 'missing' | 'unreadable', string> = {
  'not-absolute': 'That folder cannot be shared.',
  'drive-root': 'A whole drive cannot be shared. Choose a folder inside it.',
  home: 'Your whole user folder cannot be shared. Choose a folder inside it.',
  system: 'Windows and program folders cannot be shared.',
  'app-data': 'App data folders cannot be shared.',
  'overlap-downloads':
    'It overlaps your download folder, so files you receive would be shared as they arrive. Choose another folder, or change the download folder.',
  missing: 'That folder no longer exists.',
  unreadable: 'That folder could not be read.',
};

const AUDIENCE_HINTS: Record<SharedFolderAudience | 'off', string> = {
  off: 'Nobody here can see your folder.',
  everyone: 'Everyone in this Space can browse it while you are online.',
  trusted: 'Only your Trusted Folder Viewers can browse it, and nobody else here can tell you share one.',
};

const AUDIENCE_OPTIONS: { value: SharedFolderAudience | 'off'; label: string }[] = [
  { value: 'off', label: 'Off' },
  { value: 'everyone', label: 'Everyone' },
  { value: 'trusted', label: 'Trusted Folder Viewers' },
];

const SKIPPED_LABELS: [keyof SharedFolderSkipCounts, string][] = [
  ['hidden', 'hidden'],
  ['links', 'links'],
  ['system', 'system or temporary'],
  ['cloud', 'online-only'],
  ['invalid', 'unlistable'],
];

function skippedNote(skipped: SharedFolderSkipCounts): string {
  const parts = SKIPPED_LABELS.filter(([key]) => skipped[key] > 0).map(([key, label]) => `${skipped[key]} ${label}`);
  return parts.length > 0 ? ` Left out: ${parts.join(', ')}.` : '';
}

async function loadOwnCatalog(): Promise<CatalogResult> {
  const result = await window.chickadee?.sharedFolder.catalog().catch(() => null);
  if (!result || !('bytes' in result)) return { error: 'unavailable' };
  // Parsed the way a requester parses it, so the preview shows what they would see.
  const catalog = parseCatalog(new TextDecoder().decode(result.bytes));
  return catalog ? { catalog } : { error: 'failed' };
}

export function FilesTab({ spacePresence }: { spacePresence: SpacePresence[] }): React.JSX.Element {
  const [incomingFiles, setIncomingFiles] = useSetting('incomingFiles');
  const [autoAcceptEnabled, setAutoAcceptEnabled] = useSetting('autoAcceptEnabled');
  const [autoAcceptUsers] = useSetting('autoAcceptUsers');
  const [downloadDirectory, setDownloadDirectory] = useSetting('downloadDirectory');
  const [askWhereToSave, setAskWhereToSave] = useSetting('askWhereToSave');
  const [sharedFolderEnabled, setSharedFolderEnabled] = useSetting('sharedFolderEnabled');
  const [sharedFolderPath, setSharedFolderPath] = useSetting('sharedFolderPath');
  const [includeHidden, setIncludeHidden] = useSetting('sharedFolderIncludeHidden');
  const [sharedFolderSpaces, setSharedFolderSpaces] = useSetting('sharedFolderSpaces');
  const [trustedFolderViewers, setTrustedFolderViewers] = useSetting('trustedFolderViewers');
  const [spaces] = useSetting('spaces');
  const [uploadLimitMbps, setUploadLimitMbps] = useSetting('uploadLimitMbps');
  const [downloadLimitMbps, setDownloadLimitMbps] = useSetting('downloadLimitMbps');
  const [transferLimitScope, setTransferLimitScope] = useSetting('transferLimitScope');
  const uploadLimit = normalizeLimitMbps('upload', uploadLimitMbps);
  const downloadLimit = normalizeLimitMbps('download', downloadLimitMbps);
  const status = useSharedFolderStatus(true);
  const activity = useShareActivity();
  const [downloadProblem, setDownloadProblem] = useState(false);
  const [folderProblem, setFolderProblem] = useState<ShareRootRefusal | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const viewers = Array.isArray(trustedFolderViewers) ? trustedFolderViewers : [];
  const accents = useMemo(
    () => new Map(spacePresence.map((p) => [p.peer.userId, p.peer.accentColor])),
    [spacePresence],
  );
  // The USERS list's rule, so someone this Space has not seen gets the color it would give them.
  const nameStyle = (userId: string): React.CSSProperties =>
    ({ '--user-accent': resolveAccentColor(accents.get(userId), userId) }) as React.CSSProperties;
  const sharing = sharedFolderEnabled && status?.state === 'ready';

  // Reads the bridge directly rather than threading a prop through SettingsModal:
  // the picker is a picker, not a persistence round-trip (the SoundboardStorageRow precedent).
  const chooseDownloadFolder = (): void => {
    void window.chickadee?.fileTransfer?.chooseDownloadDirectory?.().then((choice) => {
      if (!choice) return;
      setDownloadProblem(!choice.ok);
      if (choice.ok) setDownloadDirectory(choice.path);
    });
  };

  const chooseSharedFolder = (): void => {
    void window.chickadee?.sharedFolder.choose().then((choice) => {
      if (!choice) return;
      setFolderProblem(choice.ok ? null : choice.reason);
      if (choice.ok) setSharedFolderPath(choice.path);
    });
  };

  const setAudience = (spaceId: string, audience: SharedFolderAudience | 'off'): void => {
    const next: Record<string, SharedFolderAudience> = { ...sharedFolderSpaces };
    if (audience === 'off') delete next[spaceId];
    else next[spaceId] = audience;
    setSharedFolderSpaces(next);
  };

  const scan = status?.state === 'ready' ? status.scan : undefined;
  const folderHint = folderProblem ? (
    FOLDER_PROBLEMS[folderProblem]
  ) : !sharedFolderPath ? (
    'No folder chosen yet.'
  ) : (
    <>
      <strong className={sharing ? 'share-path--live' : undefined}>{sharedFolderPath}</strong>.
      {status?.state === 'error' && status.error ? ` ${FOLDER_PROBLEMS[status.error]}` : ''}
      {scan
        ? ` ${scan.files.toLocaleString()} files, ${formatBytes(scan.bytes)}.${
            scan.truncated ? ` Only the first ${MAX_SHARED_FOLDER_FILES.toLocaleString()} are listed.` : ''
          }${skippedNote(scan.skipped)}`
        : ''}
      {status?.state === 'ready' && status.warning === 'broad'
        ? ' This is a busy personal folder. A folder made just for sharing is safer.'
        : ''}
    </>
  );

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
          { value: 'trusted', label: 'Trusted File Senders' },
          { value: 'nobody', label: 'Nobody' },
        ]}
      />

      <ToggleRow
        label="Auto-accept files from Trusted File Senders"
        hint="Their files skip the prompt and save straight to the folder below."
        value={autoAcceptEnabled}
        onChange={setAutoAcceptEnabled}
        disabled={incomingFiles === 'nobody'}
      />

      <SettingsRow
        label="Save received files to"
        hint={
          downloadProblem ? (
            'That folder overlaps your shared folder, so files you receive would be shared as they arrive.'
          ) : downloadDirectory ? (
            <><strong>{downloadDirectory}</strong>. Location for received files and default folder for save dialogs.</>
          ) : (
            'Your Downloads folder. Location for received files and default folder for save dialogs.'
          )
        }
      >
        <div style={{ display: 'flex', gap: 'var(--s-2)', alignItems: 'center' }}>
          {downloadDirectory && (
            <button
              className="seg-btn"
              onClick={() => {
                setDownloadProblem(false);
                setDownloadDirectory('');
              }}
            >
              Use Downloads
            </button>
          )}
          <button className="seg-btn" onClick={chooseDownloadFolder}>
            Change…
          </button>
        </div>
      </SettingsRow>

      <ToggleRow
        label="Always ask where to save"
        hint="Downloads from someone's shared folder ask for a folder each time instead of saving to the one above."
        value={askWhereToSave}
        onChange={setAskWhereToSave}
      />

      <SettingsRow
        label="Trusted File Senders"
        hint={
          autoAcceptUsers.length > 0
            ? 'Files from these people are accepted automatically while auto-accept is on.'
            : 'Tick "Always accept" on an incoming-file prompt, or right-click someone and switch on Trusted File Sender.'
        }
      >
        {autoAcceptUsers.length > 0 ? (
          <div className="mod-banlist">
            {autoAcceptUsers.map((u) => (
              <div key={u.userId} className="mod-row">
                <span className="mod-row__label mod-row__who" style={nameStyle(u.userId)} title={u.userId}>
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
      <SettingsSection id="section-files-shared" title="Shared Folder" />

      <ToggleRow
        label="Share a folder"
        hint="People you allow can browse it and download from it, straight from this computer, while you are online. Nothing is uploaded anywhere else."
        value={sharedFolderEnabled}
        onChange={setSharedFolderEnabled}
      />

      <SettingsRow label="Folder" hint={folderHint}>
        <div style={{ display: 'flex', gap: 'var(--s-2)', alignItems: 'center' }}>
          {sharedFolderEnabled && status?.state === 'ready' && (
            <button className="seg-btn" onClick={() => setPreviewOpen(true)}>
              Preview
            </button>
          )}
          <button className="seg-btn" onClick={chooseSharedFolder}>
            {sharedFolderPath ? 'Change…' : 'Choose…'}
          </button>
        </div>
      </SettingsRow>

      <ToggleRow
        label="Include hidden files"
        hint="Files and folders whose names start with a dot, like .git or .env, are left out unless this is on."
        value={includeHidden}
        onChange={setIncludeHidden}
        disabled={!sharedFolderEnabled}
      />

      <SettingsRow
        label="Who can browse it"
        hint={spaces.length > 0 ? 'Set for each Space. At most two people download at once.' : 'Join a Space to share your folder there.'}
        disabled={!sharedFolderEnabled}
      />
      {spaces.map((space) => {
        const audience = audienceFor(sharedFolderSpaces, space.id) ?? 'off';
        return (
          <SettingsRow
            key={space.id}
            nested
            label={space.name}
            hint={space.sharedFoldersOff ? "This Space's owner has switched shared folders off." : AUDIENCE_HINTS[audience]}
            disabled={!sharedFolderEnabled || space.sharedFoldersOff === true}
          >
            <SegmentedGroup value={audience} onChange={(value) => setAudience(space.id, value)} options={AUDIENCE_OPTIONS} />
          </SettingsRow>
        );
      })}

      <SettingsRow
        label="Trusted Folder Viewers"
        hint={
          viewers.length > 0
            ? 'In Spaces set to Trusted Folder Viewers, only these people can browse your folder.'
            : 'Right-click someone and switch on Trusted Folder Viewer to add them.'
        }
      >
        {viewers.length > 0 ? (
          <div className="mod-banlist">
            {viewers.map((v) => (
              <div key={v.userId} className="mod-row">
                <span className="mod-row__label mod-row__who" style={nameStyle(v.userId)} title={v.userId}>
                  {v.displayName || v.userId}
                </span>
                <button
                  className="seg-btn"
                  onClick={() => setTrustedFolderViewers(viewers.filter((other) => other.userId !== v.userId))}
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
        ) : null}
      </SettingsRow>

      <SettingsRow
        label="Recent downloads"
        hint={activity.length > 0 ? 'Since Chickadee started.' : 'Nobody has downloaded from your folder since Chickadee started.'}
      >
        {activity.length > 0 ? (
          <div className="mod-banlist share-log">
            {activity.map((a) => (
              <div key={a.id} className="mod-row">
                <span className="mod-row__label">
                  <span className="mod-row__who" style={nameStyle(a.userId)}>
                    {a.who}
                  </span>
                  : {a.files > 1 ? `${a.what} and ${a.files - 1} more` : a.what}
                </span>
                <span className="hint">
                  {a.outcome === 'done' ? formatBytes(a.bytes) : 'Stopped'},{' '}
                  {new Date(a.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </span>
              </div>
            ))}
          </div>
        ) : null}
      </SettingsRow>

      <hr className="settings-divider" />
      <SettingsSection id="section-files-limits" title="Speed Limits" />

      <SelectRow
        label="Upload speed limit"
        hint="One budget shared by everything you upload, downloads from your shared folder included."
        value={String(uploadLimit)}
        onChange={(value) => setUploadLimitMbps(Number(value))}
        options={UPLOAD_OPTIONS}
      />

      <SelectRow
        label="Download speed limit"
        hint="Files sent to you and downloads from shared folders arrive no faster than this. The sender does the slowing down."
        value={String(downloadLimit)}
        onChange={(value) => setDownloadLimitMbps(Number(value))}
        options={DOWNLOAD_OPTIONS}
      />

      <SegmentedRow
        label="Apply the limits"
        hint="While in a room keeps transfers from crowding your call, and lets them run at full speed otherwise."
        value={transferLimitScope}
        onChange={setTransferLimitScope}
        options={[
          { value: 'room', label: 'While in a room' },
          { value: 'always', label: 'Always' },
        ]}
        disabled={uploadLimit === 0 && downloadLimit === 0}
      />

      {previewOpen && (
        <SharedFolderBrowser
          nested
          title="Your shared folder"
          load={loadOwnCatalog}
          poll
          onClose={() => setPreviewOpen(false)}
        />
      )}
    </>
  );
}
