import { useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import type { BannedUser } from '@chickadee/shared';
import { useDismissTimeout } from '../hooks/useDismissTimeout';
import type { TransferCandidate } from './SpaceSettingsModal';

interface SpaceModerationSectionProps {
  /** Moderation needs a live connection — the server is the authority. */
  isLive: boolean;
  spaceLocked: boolean;
  onToggleSpaceLock: (locked: boolean) => void;
  onlineMembers: TransferCandidate[];
  onTransferOwnership: (toUserId: string) => void;
  bannedUsers: BannedUser[];
  onUnban: (userId: string) => void;
}

/**
 * The owner-only half of Space Settings: the space lock, ownership transfer and
 * the ban list. Split out because it owns its own arm-then-confirm state and is
 * gated on ownership, so nothing above it needs to know these exist.
 */
export function SpaceModerationSection({
  isLive,
  spaceLocked,
  onToggleSpaceLock,
  onlineMembers,
  onTransferOwnership,
  bannedUsers,
  onUnban,
}: SpaceModerationSectionProps): React.JSX.Element {
  const [transferTarget, setTransferTarget] = useState('');
  const [transferArmed, setTransferArmed] = useState(false);
  const { arm: armTransfer, cancel: cancelArmTransfer } = useDismissTimeout(() => setTransferArmed(false));

  function disarmTransfer(): void {
    cancelArmTransfer();
    setTransferArmed(false);
  }

  // Arm-then-confirm (mirrors the sidebar's Delete/Leave Space button): one
  // click grows Transfer into a labeled danger state instead of a native
  // window.confirm(); a second click (or the timeout lapsing) resolves it.
  function handleTransferClick(): void {
    const target = onlineMembers.find((m) => m.userId === transferTarget);
    if (!target) return;
    if (transferArmed) {
      disarmTransfer();
      onTransferOwnership(target.userId);
      setTransferTarget('');
    } else {
      setTransferArmed(true);
      armTransfer(4000);
    }
  }

  return (
    <div className="field">
      <label className="field-label">Moderation</label>
      {!isLive && (
        <span className="hint" style={{ display: 'block', marginBottom: 'var(--s-2)' }}>
          Connect to this Space to change moderation settings.
        </span>
      )}

      <div className="mod-row">
        <span className="mod-row__label">
          {spaceLocked ? 'Space is locked — newcomers can’t join.' : 'Space is open to anyone with the invite code.'}
        </span>
        <button className="seg-btn" disabled={!isLive} onClick={() => onToggleSpaceLock(!spaceLocked)}>
          {spaceLocked ? 'Unlock Space' : 'Lock Space'}
        </button>
      </div>

      <div className="mod-row">
        <select
          className="input mod-row__select"
          value={transferTarget}
          disabled={!isLive || onlineMembers.length === 0}
          onChange={(e) => {
            // A stale armed confirmation for the PREVIOUS target would be
            // surprising to resolve against a newly-picked one — require
            // a fresh click-to-arm whenever the selection changes.
            if (transferArmed) disarmTransfer();
            setTransferTarget(e.target.value);
          }}
        >
          <option value="">
            {onlineMembers.length === 0 ? 'No online members to transfer to' : 'Transfer ownership to…'}
          </option>
          {onlineMembers.map((m) => (
            <option key={m.userId} value={m.userId}>
              {m.name}
            </option>
          ))}
        </select>
        <button
          className={`seg-btn${transferArmed ? ' seg-btn--armed-danger' : ''}`}
          disabled={!isLive || !transferTarget}
          title={transferArmed ? undefined : 'You will lose owner powers.'}
          onClick={handleTransferClick}
        >
          {transferArmed ? (
            <>
              <AlertTriangle size={12} />
              <span>Confirm transfer?</span>
            </>
          ) : (
            'Transfer'
          )}
        </button>
      </div>

      {bannedUsers.length > 0 && (
        <div className="mod-banlist">
          {bannedUsers.map((b) => (
            <div key={b.userId} className="mod-row">
              <span className="mod-row__label" title={b.userId}>
                {b.displayName || b.userId}
              </span>
              <button className="seg-btn" disabled={!isLive} onClick={() => onUnban(b.userId)}>
                Unban
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
