import { useState } from 'react';
import { KeyRound } from 'lucide-react';
import { readSetting } from '../../lib/settings';
import { awaitingVouch, enterInviteCode } from '../../lib/spaceKey';

/** The composer of a Space whose key we lack: the key button opens the field for the full invite code. */
export function ChatKeyEntry(): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [checking, setChecking] = useState(false);
  return (
    <div className="chat-composer">
      <div className="chat-panel__input-row">
        <button
          type="button"
          className="icon-btn emoji-trigger-btn"
          onClick={() => setOpen(!open)}
          aria-label="Enter invite code"
          title="Enter the full invite code"
        >
          <KeyRound size={16} />
        </button>
        {open ? (
          <textarea
            autoFocus
            spellCheck={false}
            value={code}
            readOnly={checking}
            onChange={(e) => setCode(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                // Kept from the window, or the shell's Escape would also leave fill screen.
                e.stopPropagation();
                setOpen(false);
              }
              if (e.key !== 'Enter') return;
              e.preventDefault();
              if (!code.trim() || checking) return;
              setChecking(true);
              void enterInviteCode(code).then((taken) => {
                setChecking(false);
                if (taken) setCode('');
              });
            }}
            placeholder="Paste the full invite code and press Enter"
          />
        ) : (
          <textarea
            disabled
            placeholder={
              awaitingVouch(readSetting('activeSpaceId') ?? '')
                ? 'Chat and calls unlock once a member with this invite code is online'
                : 'Ask the Space owner for a new invite code'
            }
          />
        )}
      </div>
    </div>
  );
}
