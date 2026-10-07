import { useState } from 'react';
import { KeyRound } from 'lucide-react';

interface ChatKeyEntryProps {
  /** Why chat is locked, shown until the key button opens the field. */
  placeholder: string;
  /** Resolves whether the code was taken; a refused one stays in the field. */
  onSubmit: (code: string) => Promise<boolean>;
}

/** The composer of a Space whose key we lack: the key button opens the field for the full invite code. */
export function ChatKeyEntry({ placeholder, onSubmit }: ChatKeyEntryProps): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [checking, setChecking] = useState(false);
  return (
    <div className="chat-composer">
      <div className="chat-panel__input-row">
        <button
          type="button"
          className="emoji-trigger-btn"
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
              if (e.key === 'Escape') setOpen(false);
              if (e.key !== 'Enter') return;
              e.preventDefault();
              if (!code.trim() || checking) return;
              setChecking(true);
              void onSubmit(code).then((taken) => {
                setChecking(false);
                if (taken) setCode('');
              });
            }}
            placeholder="Paste the full invite code and press Enter"
          />
        ) : (
          <textarea disabled placeholder={placeholder} />
        )}
      </div>
    </div>
  );
}
