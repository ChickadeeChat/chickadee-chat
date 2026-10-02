import { useSyncExternalStore } from 'react';
import { usePresence } from '../hooks/usePresence';
import { readToasts, subscribeToasts } from '../lib/toasts';

export function Toasts({ anchor, onReconnect }: { anchor: DOMRect | undefined; onReconnect: () => void }) {
  const toasts = useSyncExternalStore(subscribeToasts, readToasts);
  const status = usePresence((s) => s.status);
  const error = usePresence((s) => s.error);
  const showReconnecting = status === 'reconnecting';
  const showConnError = (status === 'error' || status === 'kicked') && !!error;
  if (toasts.length === 0 && !showReconnecting && !showConnError) return null;

  return (
    <div className="toasts" style={anchor ? { left: `${anchor.left + anchor.width / 2}px` } : undefined}>
      {showConnError && (
        <div className="toast toast--conn">
          <span>{error}</span>
          {status === 'error' && (
            <button type="button" className="btn btn--primary toast__action" onClick={onReconnect}>
              Reconnect
            </button>
          )}
        </div>
      )}
      {showReconnecting && <div className="toast toast--info">Reconnecting…</div>}
      {toasts.map((t) => (
        <div key={t.text} className={t.info ? 'toast toast--info' : 'toast'}>
          {t.text}
        </div>
      ))}
    </div>
  );
}
