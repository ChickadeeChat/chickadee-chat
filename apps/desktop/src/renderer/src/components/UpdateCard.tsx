import { useMemo } from 'react';
import { ArrowBigDown, X } from 'lucide-react';
import { parseChangelog } from '../lib/changelog';
import { openModal } from '../lib/modals';
import { WHATS_NEW } from './AboutModal';
import { useAppUpdate } from '../hooks/useAppUpdate';

/**
 * Card (floating top-right, or docked in the compact sidebar footer) mirroring TransferTray's visual language, but a single card:
 * the update downloads in the background out of a room, so this card appears
 * only once it is ready, and its one click restarts into it.
 */
export function UpdateCard(): React.JSX.Element | null {
  const { cardShown, version, releaseNotes, install: onInstall, dismiss: onDismiss } = useAppUpdate();
  const hasNotes = useMemo(() => (parseChangelog(releaseNotes ?? '')[0]?.bullets.length ?? 0) > 0, [releaseNotes]);
  if (!cardShown) return null;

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
        <div className="transfer-card__foot">
          {hasNotes && (
            <button
              className="btn btn--ghost"
              onClick={() => {
                // The card sits above the modal layer, so it would float over About.
                onDismiss();
                openModal({ kind: 'about', tab: 'about', section: WHATS_NEW.id });
              }}
            >
              See changes
            </button>
          )}
          <button className="btn btn--primary update-card__action" onClick={onInstall}>
            Restart &amp; Update
          </button>
        </div>
      </div>
    </div>
  );
}
