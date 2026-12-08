import { useSyncExternalStore } from 'react';
import { ArrowBigDown, Info, RefreshCw, TriangleAlert, WifiOff, WifiSync, type LucideIcon } from 'lucide-react';
import { useCantConnect, usePresence } from '../hooks/usePresence';
import { readToasts, subscribeToasts } from '../lib/toasts';

function ToastBody({ text, Icon }: { text: string; Icon: LucideIcon }) {
  return (
    <>
      <Icon className="toast__icon" size={16} />
      <span className="toast__text">{text}</span>
    </>
  );
}

export function Toasts({ onReconnect, onUpdate, updateReady, hideConnection = false }: { onReconnect: () => void; onUpdate: () => void; updateReady: boolean; hideConnection?: boolean }) {
  const updateLabel = updateReady ? 'Restart & Update' : 'Update';
  const toasts = useSyncExternalStore(subscribeToasts, readToasts);
  const status = usePresence((s) => s.status);
  const cant = useCantConnect();
  const showReconnecting = status === 'reconnecting';
  const showConnError = !hideConnection && cant;
  if (toasts.length === 0 && !showReconnecting && !showConnError) return null;

  // title carries the text in the mini rail, where a toast is only its icon.
  return (
    <div className="toasts" role="status">
      {showConnError && (
        <div className="toast overlay-card toast--conn" title={cant.words}>
          <ToastBody text={cant.words} Icon={WifiOff} />
          {cant.remedy === 'reconnect' && (
            <button type="button" className="btn toast__action" onClick={onReconnect} aria-label="Reconnect" title="Reconnect">
              <WifiSync size={20} />
              <span>Reconnect</span>
            </button>
          )}
          {cant.remedy === 'update' && (
            <button type="button" className="btn toast__action" onClick={onUpdate} aria-label={updateLabel} title={updateLabel}>
              {updateReady ? <ArrowBigDown size={20} /> : <RefreshCw size={20} />}
              <span>{updateLabel}</span>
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
