import { useState } from 'react';
import { Modal } from '../Modal';

const CONFIRM_WORD = 'DELETE';

interface DeleteSpaceDialogProps {
  spaceName: string;
  onDelete: () => void;
  onClose: () => void;
}

/** The owner's Delete Space confirms by typing a word: an arm-then-confirm double click is too easy to do by reflex. */
export function DeleteSpaceDialog({ spaceName, onDelete, onClose }: DeleteSpaceDialogProps): React.JSX.Element {
  const [typed, setTyped] = useState('');
  const confirmed = typed.trim() === CONFIRM_WORD;

  return (
    <Modal title="Delete Space" nested onClose={onClose}>
      <p>
        This removes <strong>{spaceName}</strong> from your Spaces on this device. Members who still have it keep it.
      </p>
      <label className="field">
        <span>Type {CONFIRM_WORD} to confirm</span>
        <input
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && confirmed && onDelete()}
          autoFocus
          spellCheck={false}
          autoComplete="off"
        />
      </label>
      <div style={{ display: 'flex', gap: 'var(--s-2)', justifyContent: 'flex-end' }}>
        <button type="button" className="btn btn--ghost" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="btn btn--danger" onClick={onDelete} disabled={!confirmed}>
          Delete Space
        </button>
      </div>
    </Modal>
  );
}
