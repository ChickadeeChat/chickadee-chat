import { useMemo } from 'react';
import { ArrowBigDown, X } from 'lucide-react';
import { parseChangelog } from '../lib/changelog';
import type { AppUpdateState } from '../hooks/useAppUpdate';

interface UpdateCardProps extends Pick<AppUpdateState, 'status' | 'version' | 'releaseNotes'> {
  onInstall: () => void;
  onDismiss: () => void;
}

/**
 * Card (floating top-right, or docked in the compact sidebar footer) mirroring TransferTray's visual language, but a single card:
 * the update downloads in the background out of a room, so this card appears
 * only once it is ready, and its one click restarts into it.
 */
export function UpdateCard({
  status,
  version,
  releaseNotes,
  onInstall,
  onDismiss,
}: UpdateCardProps): React.JSX.Element | null {
  // One section, so the first entry is the whole of it. Empty for any release
  // published before the pipeline started writing a body.
  const bullets = useMemo(() => parseChangelog(releaseNotes ?? '')[0]?.bullets ?? [], [releaseNotes]);

  if (status !== 'downloaded') return null;

  return (
    <div className="update-card-tray">
      <div className="transfer-card overlay-card update-card">
        <div className="transfer-card__head">
          <ArrowBigDown size={16} className="update-card__mark" aria-hidden />
          <span className="transfer-card__name">
            Update ready
            {version ? ` · v${version}` : ''}
          </span>
          <button className="icon-btn" title="Later · installs when you quit" aria-label="Later" onClick={onDismiss}>
            <X size={14} />
          </button>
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
        <div className="transfer-card__foot">
          <button className="btn btn--primary update-card__action" onClick={onInstall}>
            Restart &amp; Update
          </button>
        </div>
      </div>
    </div>
  );
}
