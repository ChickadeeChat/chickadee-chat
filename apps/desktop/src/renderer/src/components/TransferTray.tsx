import { useSyncExternalStore } from 'react';
import { ArrowDown, ArrowUp, FolderOpen, RotateCw, X } from 'lucide-react';
import { formatBytes, formatRate, isTerminalStatus } from '../webrtc/fileTransferPolicy';
import type { TransferCard, TransferList } from '../hooks/useTransferCards';

interface TransferTrayProps {
  cards: TransferList;
  onCancel: (id: string) => void;
  onDismiss: (id: string) => void;
  onShowInFolder: (id: string) => void;
  onRetry: (id: string) => void;
}

/** One-line status for the settled / pre-transfer phases. */
function statusLabel(t: TransferCard): string | null {
  switch (t.status) {
    case 'awaiting-accept':
      return 'Waiting for accept…';
    case 'queued':
      return 'Waiting…';
    case 'connecting':
      return 'Connecting…';
    case 'finishing':
      return 'Finishing…';
    case 'done':
      return t.direction === 'send' ? 'Sent' : 'Received';
    case 'declined':
      return 'Declined';
    case 'cancelled':
      return 'Cancelled';
    case 'error':
      return t.error ?? 'Failed';
    default:
      return null;
  }
}

/** Foot line: "2/5 · 1.2 GB / 3.4 GB · 8 MB/s" while moving, status text otherwise. */
function footText(t: TransferCard, terminal: boolean, label: string | null): string {
  const chip = t.fileCount ? `${Math.min((t.fileIndex ?? 0) + 1, t.fileCount)}/${t.fileCount}` : null;
  if (t.status === 'transferring') {
    const rate = t.rateBps > 0 ? ` · ${formatRate(t.rateBps)}` : '';
    return `${chip ? `${chip} · ` : ''}${formatBytes(t.bytesDone)} / ${formatBytes(t.size)}${rate}`;
  }
  if (t.status === 'done' && t.fileCount) {
    // Skipped files are ones the sender no longer had, so fewer arrived than were asked for.
    const got = t.fileCount - (t.skipped ?? 0);
    return `${got === t.fileCount ? got : `${got} of ${t.fileCount}`} files · ${label}`;
  }
  if (!terminal && chip) return `${chip} · ${label}`;
  return label ?? '';
}

/**
 * Floating bottom-right stack of file-transfer cards: direction, filename
 * (batches show the active file + an i/N chip), peer, progress bar, live
 * rate, and cancel/dismiss. Terminal receive cards offer "Show in folder".
 * Renders nothing while no transfers exist.
 */
export function TransferTray({
  cards,
  onCancel,
  onDismiss,
  onShowInFolder,
  onRetry,
}: TransferTrayProps): React.JSX.Element | null {
  const transfers = useSyncExternalStore(cards.subscribe, cards.read);
  if (transfers.length === 0) return null;
  return (
    <div className="transfer-tray scroll-host">
      <div className="transfer-tray__list">
        {transfers.map((t) => {
          const terminal = isTerminalStatus(t.status);
          const pct = t.size > 0 ? Math.min(100, (t.bytesDone / t.size) * 100) : t.status === 'done' ? 100 : 0;
          const label = statusLabel(t);
          return (
            <div key={t.id} className="transfer-card overlay-card">
              <div className="transfer-card__head">
                <span className="transfer-card__dir">
                  {t.direction === 'send' ? <ArrowUp size={14} /> : <ArrowDown size={14} />}
                </span>
                <span className="transfer-card__name" title={t.fileName}>
                  {t.fileName}
                </span>
                <button
                  className="icon-btn"
                  title={terminal ? 'Dismiss' : 'Cancel transfer'}
                  aria-label={terminal ? 'Dismiss' : 'Cancel transfer'}
                  onClick={() => (terminal ? onDismiss(t.id) : onCancel(t.id))}
                >
                  <X size={14} />
                </button>
              </div>
              <div className="transfer-card__peer">
                {t.direction === 'send' ? 'to' : 'from'} {t.peerName}
              </div>
              <div className="transfer-card__track">
                <div
                  className={`transfer-card__fill${t.status === 'error' || t.status === 'cancelled' || t.status === 'declined' ? ' transfer-card__fill--error' : ''}`}
                  style={{ transform: `translateX(${pct - 100}%)` }}
                />
              </div>
              <div className="transfer-card__foot">
                <span>{footText(t, terminal, label)}</span>
                {t.canReveal && t.status === 'done' && (
                  <button className="transfer-card__reveal" onClick={() => onShowInFolder(t.id)}>
                    <FolderOpen size={12} />
                    Show in folder
                  </button>
                )}
                {t.canRetry && t.status === 'error' && (
                  <button className="transfer-card__retry" onClick={() => onRetry(t.id)}>
                    <RotateCw size={12} />
                    Retry
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
