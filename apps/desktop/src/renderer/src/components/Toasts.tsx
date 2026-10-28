import { useSyncExternalStore } from 'react';
import { Download, Info, TriangleAlert, WifiOff, WifiSync, type LucideIcon } from 'lucide-react';
import { usePresence } from '../hooks/usePresence';
import { readToasts, subscribeToasts } from '../lib/toasts';

function ToastBody({ text, Icon }: { text: string; Icon: LucideIcon }) {
  return (
    <>
      <Icon className="toast__icon" size={16} />
      <span className="toast__text">{text}</span>
    </>
  );
}

export function Toasts({ onReconnect, onUpdate, hideConnection = false }: { onReconnect: () => void; onUpdate: () => void; hideConnection?: boolean }) {
  const toasts = useSyncExternalStore(subscribeToasts, readToasts);
  const status = usePresence((s) => s.status);
  const error = usePresence((s) => s.error);
  const updateRequired = usePresence((s) => s.updateRequired);
  const showReconnecting = status === 'reconnecting';
  const showConnError = !hideConnection && (status === 'error' || status === 'kicked') && !!error;
  if (toasts.length === 0 && !showReconnecting && !showConnError) return null;

  // title carries the text in the mini rail, where a toast is only its icon.
  return (
    <div className="toasts">
      {showConnError && (
        <div className="toast overlay-card toast--conn" title={error}>
          <ToastBody text={error} Icon={WifiOff} />
          {status === 'error' && (
            <button type="button" className="btn toast__action" onClick={onReconnect} aria-label="Reconnect" title="Reconnect">
              <WifiSync size={20} />
              <span>Reconnect</span>
            </button>
          )}
          {updateRequired && (
            <button type="button" className="btn toast__action" onClick={onUpdate} aria-label="Update" title="Update">
              <Download size={20} />
              <span>Update</span>
            </button>
          )}
        </div>
      )}
      {showReconnecting && (
        <div className="toast overlay-card toast--info" title="Reconnecting…">
          <ToastBody text="Reconnecting…" Icon={WifiOff} />
        </div>
      )}
      {toasts.map((t) => (
        <div key={t.text} className={t.info ? 'toast overlay-card toast--info' : 'toast overlay-card'} title={t.text}>
          <ToastBody text={t.text} Icon={t.icon ?? (t.info ? Info : TriangleAlert)} />
          {t.action && (
            <button type="button" className="btn toast__action" onClick={t.action.run} aria-label={t.action.label}>
              <t.action.icon size={20} />
              <span>{t.action.label}</span>
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
