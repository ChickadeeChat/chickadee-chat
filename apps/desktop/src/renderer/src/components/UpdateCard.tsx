import { useMemo } from 'react';
import { CircleAlert, X } from 'lucide-react';
import { parseChangelog } from '../lib/changelog';
import type { AppUpdateState } from '../hooks/useAppUpdate';

interface UpdateCardProps extends AppUpdateState {
  onDownload: () => void;
  onInstall: () => void;
  onDismiss: () => void;
}

/**
 * Floating card mirroring TransferTray's visual language, but a single card:
 * an update never downloads without the user clicking Download here first.
 * Renders nothing outside the available/downloading/downloaded states: the
 * silent background check (idle/checking/not-available/error) stays invisible.
 */
export function UpdateCard({
  status,
  version,
  percent,
  error,
  releaseNotes,
  onDownload,
  onInstall,
  onDismiss,
}: UpdateCardProps): React.JSX.Element | null {
  // One section, so the first entry is the whole of it. Empty for any release
  // published before the pipeline started writing a body.
  const bullets = useMemo(() => parseChangelog(releaseNotes ?? '')[0]?.bullets ?? [], [releaseNotes]);

  if (status !== 'available' && status !== 'downloading' && status !== 'downloaded') return null;

  return (
    <div className="update-card-tray">
      <div className="transfer-card overlay-card update-card">
        <div className="transfer-card__head">
          <span className="transfer-card__name">
            {status === 'downloaded' ? 'Update ready' : 'Update available'}
            {version ? ` (v${version})` : ''}
          </span>
          {status !== 'downloading' && (
            <button
              className="icon-btn"
              title="Dismiss"
              aria-label="Dismiss"
              onClick={onDismiss}
            >
              <X size={14} />
            </button>
          )}
        </div>
        {bullets.length > 0 && (
          <div className="update-card__frame scroll-host">
            <ul className="update-card__notes">
              {bullets.map((bullet) => (
                <li key={bullet}>{bullet}</li>
              ))}
            </ul>
          </div>
        )}
        {status === 'available' && error && (
          <p className="field-error">
            <CircleAlert size={12} className="danger-mark" aria-hidden />
            Download failed · Try again
          </p>
        )}
        {status === 'downloading' && (
          <div className="transfer-card__track">
            <div className="transfer-card__fill" style={{ transform: `translateX(${percent - 100}%)` }} />
          </div>
        )}
        <div className="transfer-card__foot">
          {status === 'available' && (
            <button className="btn btn--primary update-card__action" onClick={onDownload}>
              Download
            </button>
          )}
          {status === 'downloading' && <span>{Math.round(percent)}%</span>}
          {status === 'downloaded' && (
            <button className="btn btn--primary update-card__action" onClick={onInstall}>
              Restart &amp; Update
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
