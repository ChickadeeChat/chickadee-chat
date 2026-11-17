import { useEffect, useMemo, useState } from 'react';
import { CircleAlert } from 'lucide-react';
import {
  MAX_SHARED_FOLDER_FILES,
  type IncomingFilesPolicy,
  type PersistedSettings,
  type SharedFolderAudience,
} from '@chickadee/shared';
import type { DownloadFolderChoice, ShareRootRefusal, SharedFolderSkipCounts } from '../../../../ipc/channels';
import { usePresence } from '../../hooks/usePresence';
import { useSetting } from '../../hooks/useSetting';
import { useShareActivity } from '../../hooks/useShareActivity';
import { useSharedFolderStatus } from '../../hooks/useSharedFolderStatus';
import type { CatalogResult } from '../../hooks/useSharedFolderFetch';
import { LIMIT_CHOICES_MBPS, normalizeLimitMbps, type LimitDirection } from '../../lib/filePolicy';
import { trustedSenders, trustedViewers } from '../../lib/personLists';
import { parseCatalog, type Catalog } from '../../lib/sharedFolderCatalog';
import { audienceFor } from '../../lib/sharedFolderPolicy';
import { useShareHost } from '../../hooks/useSharedFolderHost';
import { resolveAccentColor } from '../../lib/userColors';
import { formatClock } from '../../lib/chatGrouping';
import { formatBytes } from '../../webrtc/fileTransferPolicy';
import { CustomSelect } from '../CustomSelect';
import { SegmentedGroup } from '../SegmentedGroup';
import { SharedFolderBrowser } from '../SharedFolderBrowser';
import { SegmentedRow } from './SegmentedRow';
import { SettingsRow } from './SettingsRow';
import { SettingsCard } from './SettingsCard';
import { ToggleRow } from './ToggleRow';
import { ROWS } from './settingsRows';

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

type DownloadProblem = Extract<DownloadFolderChoice, { ok: false }>['reason'];

const DANGER_MARK = <CircleAlert size={12} className="danger-mark" aria-hidden />;

const DOWNLOAD_PROBLEMS: Record<DownloadProblem, string> = {
  'overlap-share': 'That folder overlaps your shared folder, so files you receive would be shared as they arrive.',
  protected: 'Windows, program and app data folders cannot receive files.',
};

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

function PersonList({
  people,
  nameStyle,
  onRemove,
}: {
  people: PersistedSettings['autoAcceptUsers'];
  nameStyle: (userId: string) => React.CSSProperties;
  onRemove: (userId: string) => void;
}): React.JSX.Element {
  return (
    <div className="scroll-host settings-card__list">
      <div className="mod-banlist">
        {people.map((p) => (
          <div key={p.userId} className="mod-row">
            <span className="mod-row__label mod-row__who" style={nameStyle(p.userId)} title={p.userId}>
              {p.displayName || p.userId}
            </span>
            <button className="seg-btn" onClick={() => onRemove(p.userId)}>
              Remove
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

export function FilesTab(): React.JSX.Element {
  const spacePresence = usePresence((s) => s.spacePresence);
  const [incomingFiles] = useSetting('incomingFiles');
  const [autoAcceptUsers] = useSetting('autoAcceptUsers');
  const [downloadDirectory, setDownloadDirectory] = useSetting('downloadDirectory');
  const [sharedFolderEnabled] = useSetting('sharedFolderEnabled');
  const [sharedFolderPath, setSharedFolderPath] = useSetting('sharedFolderPath');
  const [sharedFolderSpaces, setSharedFolderSpaces] = useSetting('sharedFolderSpaces');
  const [viewers] = useSetting('trustedFolderViewers');
  const [spaces] = useSetting('spaces');
  const [uploadLimitMbps, setUploadLimitMbps] = useSetting('uploadLimitMbps');
  const [downloadLimitMbps, setDownloadLimitMbps] = useSetting('downloadLimitMbps');
  const uploadLimit = normalizeLimitMbps('upload', uploadLimitMbps);
  const downloadLimit = normalizeLimitMbps('download', downloadLimitMbps);
  const status = useSharedFolderStatus(true);
  const activity = useShareActivity();
  const [timeFormat] = useSetting('timeFormat');
  const [downloadProblem, setDownloadProblem] = useState<DownloadProblem | null>(null);
  const [folderProblem, setFolderProblem] = useState<ShareRootRefusal | 'unreadable' | null>(null);
  const [candidate, setCandidate] = useState<{ path: string; catalog: Catalog } | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const accents = useMemo(
    () => new Map(spacePresence.map((p) => [p.peer.userId, p.peer.accentColor])),
    [spacePresence],
  );
  // The USERS list's rule, so someone this Space has not seen gets the color it would give them.
  const nameStyle = (userId: string): React.CSSProperties =>
    ({ '--user-accent': resolveAccentColor(accents.get(userId), userId) }) as React.CSSProperties;
  // Green only while someone in this Space can browse, not merely while the folder is ready.
  const sharing = useShareHost((h) => h.audience !== undefined);
  // main saves to Downloads while the chosen folder is gone, so ask where files really land.
  const [savingTo, setSavingTo] = useState('');
  useEffect(() => {
    let live = true;
    void window.chickadee?.fileTransfer?.downloadDirectory?.()
      .then((dir) => {
        if (live) setSavingTo(dir);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [downloadDirectory]);

  // Reads the bridge directly rather than threading a prop through SettingsModal:
  // the picker is a picker, not a persistence round-trip (the SoundboardStorageRow precedent).
  const chooseDownloadFolder = (): void => {
    void window.chickadee?.fileTransfer?.chooseDownloadDirectory?.().then((choice) => {
      if (!choice) return;
      setDownloadProblem(choice.ok ? null : choice.reason);
      if (choice.ok) setDownloadDirectory(choice.path);
    });
  };

  const chooseSharedFolder = (): void => {
    void window.chickadee?.sharedFolder.choose().then((choice) => {
      if (!choice) return;
      if (!choice.ok) {
        setFolderProblem(choice.reason);
        return;
      }
      const catalog = parseCatalog(new TextDecoder().decode(choice.catalog));
      if (!catalog) {
        setFolderProblem('unreadable');
        return;
      }
      setFolderProblem(null);
      setCandidate({ path: choice.path, catalog });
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
    <>{DANGER_MARK}{FOLDER_PROBLEMS[folderProblem]}</>
  ) : !sharedFolderPath ? (
    'No folder chosen yet.'
  ) : (
    <>
      <strong className={sharing ? 'folder-path--live' : undefined}>{sharedFolderPath}</strong>
      <br />
      {status?.state === 'error' && status.error && <>{DANGER_MARK}{FOLDER_PROBLEMS[status.error]} </>}
      {scan
        ? `${scan.files.toLocaleString()} files, ${formatBytes(scan.bytes)}.${
            scan.truncated ? ` Only the first ${MAX_SHARED_FOLDER_FILES.toLocaleString()} are listed.` : ''
          }${skippedNote(scan.skipped)}`
        : ''}
      {status?.state === 'ready' && status.warning === 'broad' && (
        <>
          <br />
          {DANGER_MARK}This is a busy personal folder. A folder made just for sharing is safer.
        </>
      )}
    </>
  );

  return (
    <>
      <SettingsCard id="section-files-receiving">
        <SegmentedRow
          row={ROWS.incomingFiles}
          hint={INCOMING_HINTS[incomingFiles] ?? INCOMING_HINTS.everyone}
          options={[
            { value: 'everyone', label: 'Everyone' },
            { value: 'trusted', label: 'Trusted File Senders' },
            { value: 'nobody', label: 'Nobody' },
          ]}
        />

        <ToggleRow
          row={ROWS.autoAcceptEnabled}
          disabled={incomingFiles === 'nobody'}
        />

        <SettingsRow
          row={ROWS.downloadDirectory}
          hint={
            downloadProblem ? (
              <>{DANGER_MARK}{DOWNLOAD_PROBLEMS[downloadProblem]}</>
            ) : downloadDirectory && savingTo && savingTo !== downloadDirectory ? (
              <>
                {DANGER_MARK}{downloadDirectory} is missing, so received files go to{' '}
                <strong className="folder-path--live">{savingTo}</strong> until it is back.
              </>
            ) : (
              <><strong className="folder-path--live">{downloadDirectory || savingTo || 'Downloads'}</strong>. {ROWS.downloadDirectory.hint}</>
            )
          }
        >
          <div style={{ display: 'flex', gap: 'var(--s-2)', alignItems: 'center' }}>
            {downloadDirectory && (
              <button
                className="seg-btn"
                onClick={() => {
                  setDownloadProblem(null);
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
          row={ROWS.askWhereToSave}
        />

        <SettingsRow
          row={ROWS.autoAcceptUsers}
          hint={
            autoAcceptUsers.length > 0
              ? undefined
              : 'Tick "Always accept" on an incoming-file prompt, or right-click someone → File sharing → Trusted File Sender.'
          }
        >
          {autoAcceptUsers.length > 0 ? (
            <PersonList people={autoAcceptUsers} nameStyle={nameStyle} onRemove={trustedSenders.remove} />
          ) : null}
        </SettingsRow>
      </SettingsCard>

      <SettingsCard id="section-files-limits">
        <SettingsRow row={ROWS.uploadLimitMbps}>
          <CustomSelect
            value={String(uploadLimit)}
            onChange={(value) => setUploadLimitMbps(Number(value))}
            options={UPLOAD_OPTIONS}
            className="settings-select"
          />
        </SettingsRow>

        <SettingsRow row={ROWS.downloadLimitMbps}>
          <CustomSelect
            value={String(downloadLimit)}
            onChange={(value) => setDownloadLimitMbps(Number(value))}
            options={DOWNLOAD_OPTIONS}
            className="settings-select"
          />
        </SettingsRow>

        <SegmentedRow
          row={ROWS.transferLimitScope}
          options={[
            { value: 'room', label: 'While in a room' },
            { value: 'always', label: 'Always' },
          ]}
          disabled={uploadLimit === 0 && downloadLimit === 0}
        />

        {candidate && (
          <SharedFolderBrowser
            nested
            title="Share this folder?"
            load={async () => ({ catalog: candidate.catalog })}
            poll={false}
            onShare={() => {
              setFolderProblem(null);
              setSharedFolderPath(candidate.path);
              setCandidate(null);
            }}
            onClose={() => setCandidate(null)}
          />
        )}

        {previewOpen && (
          <SharedFolderBrowser
            nested
            title="Your shared folder"
            load={loadOwnCatalog}
            poll
            onClose={() => setPreviewOpen(false)}
          />
        )}
      </SettingsCard>

      <SettingsCard id="section-files-shared" wide>
        <ToggleRow
          row={ROWS.sharedFolderEnabled}
        />

        <SettingsRow row={ROWS.sharedFolderPath} hint={folderHint}>
          <div style={{ display: 'flex', gap: 'var(--s-2)', alignItems: 'center' }}>
            {sharedFolderEnabled && status?.state === 'ready' && (
              <button className="seg-btn" onClick={() => setPreviewOpen(true)}>
                Preview
              </button>
            )}
            {sharedFolderPath && (
              <button
                className="seg-btn"
                onClick={() => {
                  setFolderProblem(null);
                  setSharedFolderPath('');
                }}
              >
                Clear
              </button>
            )}
            <button className="seg-btn" onClick={chooseSharedFolder}>
              {sharedFolderPath ? 'Change…' : 'Choose…'}
            </button>
          </div>
        </SettingsRow>

        <ToggleRow
          row={ROWS.sharedFolderIncludeHidden}
          disabled={!sharedFolderEnabled}
        />

        <SettingsRow
          row={ROWS.sharedFolderSpaces}
          hint={spaces.length > 0 ? undefined : 'Join a Space to share your folder there.'}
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
          row={ROWS.trustedFolderViewers}
          hint={viewers.length > 0 ? undefined : 'Right-click someone → File sharing → Trusted Folder Viewer to add them.'}
        >
          {viewers.length > 0 ? <PersonList people={viewers} nameStyle={nameStyle} onRemove={trustedViewers.remove} /> : null}
        </SettingsRow>

        <SettingsRow
          row={ROWS.recentDownloads}
          hint={activity.length > 0 ? 'Since Chickadee started.' : 'Nobody has downloaded from your folder since Chickadee started.'}
        >
          {activity.length > 0 ? (
            <div className="scroll-host settings-card__list">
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
                      {formatClock(a.at, timeFormat)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </SettingsRow>
      </SettingsCard>
    </>
  );
}
