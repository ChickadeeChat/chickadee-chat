import { useState } from 'react';
import { MAX_DISPLAY_NAME_LEN } from '@chickadee/shared';
import { Modal } from '../Modal';

interface MoveSpaceDialogProps {
  spaceName: string;
  onMove: (name: string) => void;
  onClose: () => void;
}

/** A plain confirm: nobody who moves loses anything, so it needs no typed word like Delete Space. */
export function MoveSpaceDialog({ spaceName, onMove, onClose }: MoveSpaceDialogProps): React.JSX.Element {
  const [name, setName] = useState(spaceName);
  const valid = name.trim() !== '';
  const move = (): void => {
    if (valid) onMove(name);
  };

  return (
    <Modal title="Move to a new Space" nested onClose={onClose}>
      <p>Everyone online moves with you to a new invite code. Members offline now will need the new code.</p>
      <label className="field">
        <span>Name</span>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && move()}
          maxLength={MAX_DISPLAY_NAME_LEN}
          autoFocus
          spellCheck={false}
          autoComplete="off"
        />
      </label>
      <div style={{ display: 'flex', gap: 'var(--s-2)', justifyContent: 'flex-end' }}>
        <button type="button" className="btn btn--ghost" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="btn btn--primary" onClick={move} disabled={!valid}>
          Move
        </button>
      </div>
    </Modal>
  );
}
