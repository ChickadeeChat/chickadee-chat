import { useState } from 'react';
import { enterInviteCode } from '../lib/spaceKey';

/** A one-line paste field for the full invite code; Enter hands it to the active Space, which toasts why it was not taken. */
export function InviteCodeField(): React.JSX.Element {
  const [code, setCode] = useState('');
  const [checking, setChecking] = useState(false);
  return (
    <input
      className="input"
      spellCheck={false}
      value={code}
      disabled={checking}
      aria-label="Invite code"
      placeholder="Paste the invite code and press Enter"
      onChange={(e) => setCode(e.target.value)}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' || !code.trim() || checking) return;
        setChecking(true);
        void enterInviteCode(code).then((taken) => {
          setChecking(false);
          if (taken) setCode('');
        });
      }}
    />
  );
}
