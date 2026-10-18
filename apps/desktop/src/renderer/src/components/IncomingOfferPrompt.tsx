import { useState } from 'react';
import { Modal } from './Modal';
import type { FileTransfers, IncomingOffer } from '../hooks/useFileTransfers';
import { trustedSenders } from '../lib/personLists';
import { formatBytes } from '../webrtc/fileTransferPolicy';

interface IncomingOfferPromptProps {
  offer: IncomingOffer;
  accept: FileTransfers['acceptIncoming'];
  decline: () => void;
}

/** One prompt per offer: mount it keyed by the transfer id so the trust box resets. */
export function IncomingOfferPrompt({ offer, accept, decline }: IncomingOfferPromptProps): React.JSX.Element {
  // "Always accept files from X".
  const [trustSender, setTrustSender] = useState(false);

  return (
    <Modal title={offer.files ? 'Incoming files' : 'Incoming file'} onClose={decline} dockWidth={0}>
      <p className="incoming-text" style={{ marginBottom: offer.files ? 'var(--s-2)' : 'var(--s-4)' }}>
        {offer.fromName} wants to send you{' '}
        {offer.files ? (
          <>
            <strong>{offer.files.length} files</strong> ({formatBytes(offer.size)}).
          </>
        ) : (
          <>
            <strong>{offer.name}</strong> ({formatBytes(offer.size)}).
          </>
        )}
      </p>
      {offer.files && (
        <div className="incoming-files__fade edge-fade">
          <ul className="incoming-files edge-fade__scroll">
            {offer.files.slice(0, 5).map((f, i) => (
              <li key={i}>
                <span className="incoming-files__name">{f.name}</span>
                <span className="incoming-files__size">{formatBytes(f.size)}</span>
              </li>
            ))}
            {offer.files.length > 5 && <li className="incoming-files__more">+{offer.files.length - 5} more</li>}
          </ul>
        </div>
      )}
      {offer.fromUserId !== '' && (
        <label className="incoming-trust">
          <input type="checkbox" checked={trustSender} onChange={(e) => setTrustSender(e.target.checked)} />
          Always accept files from {offer.fromName}
        </label>
      )}
      <div style={{ display: 'flex', gap: 'var(--s-2)', justifyContent: 'flex-end' }}>
        <button className="btn btn--ghost" onClick={decline}>Decline</button>
        {/* Trust lands only with a receive: a cancelled Save As declines the offer, and must not trust its sender. */}
        <button
          className="btn btn--primary"
          onClick={() =>
            accept(
              trustSender
                ? (o) => {
                    if (o.fromUserId) trustedSenders.add(o.fromUserId, o.fromName);
                  }
                : undefined,
            )
          }
        >
          Accept
        </button>
      </div>
    </Modal>
  );
}
