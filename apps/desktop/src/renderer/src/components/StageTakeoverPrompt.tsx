import { useLocalCapture } from '../lib/localCapture';
import { cancelTakeover, confirmTakeover, usePendingTakeover } from '../lib/stageSlot';
import { Modal } from './Modal';

export function StageTakeoverPrompt() {
  const pendingTakeover = usePendingTakeover();
  const sharingSelf = useLocalCapture((s) => s.screen != null);
  if (!pendingTakeover) return null;
  return (
    <Modal title="Stage in use" onClose={cancelTakeover}>
      <p style={{ marginBottom: 'var(--s-4)' }}>
        {pendingTakeover.holderName} is streaming on the stage. Take it over?
      </p>
      <div style={{ display: 'flex', gap: 'var(--s-2)', justifyContent: 'flex-end' }}>
        <button className="btn btn--ghost" onClick={cancelTakeover}>
          {pendingTakeover.kind === 'screen' && sharingSelf ? 'Stop sharing' : 'Cancel'}
        </button>
        <button className="btn btn--primary" onClick={confirmTakeover}>Take over</button>
      </div>
    </Modal>
  );
}
