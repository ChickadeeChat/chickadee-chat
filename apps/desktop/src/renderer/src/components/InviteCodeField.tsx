import { useState } from 'react';
import { Check, KeyRound } from 'lucide-react';
import { readSetting } from '../lib/settings';
import { awaitingVouch, enterInviteCode } from '../lib/spaceKey';

/** The locked Space's invite-code field, in its chat and on the welcome card: Enter hands the full code to the active Space, which toasts why it was not taken. */
export function InviteCodeField(): React.JSX.Element {
  const [code, setCode] = useState('');
  const [focused, setFocused] = useState(false);
  const [state, setState] = useState<'idle' | 'checking' | 'taken'>('idle');
  return (
    <label className="chat-panel__input-row invite-code-field">
      {state === 'taken' ? <Check size={16} className="ok-mark" aria-hidden /> : <KeyRound size={16} className="danger-mark" aria-hidden />}
      <textarea
        rows={1}
        spellCheck={false}
        aria-label="Invite code"
        value={code}
        readOnly={state !== 'idle'}
        placeholder={
          focused
            ? 'Paste the full invite code and press Enter'
            : awaitingVouch(readSetting('activeSpaceId') ?? '')
              ? 'Chat and calls unlock once a member with this invite code is online'
              : 'Ask the Space owner for a new invite code'
        }
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onChange={(e) => setCode(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            // Kept from the window, or the shell's Escape would also leave fill screen.
            e.stopPropagation();
            e.currentTarget.blur();
            return;
          }
          if (e.key !== 'Enter') return;
          e.preventDefault();
          if (!code.trim() || state !== 'idle') return;
          setState('checking');
          void enterInviteCode(code).then((taken) => setState(taken ? 'taken' : 'idle'));
        }}
      />
    </label>
  );
}
