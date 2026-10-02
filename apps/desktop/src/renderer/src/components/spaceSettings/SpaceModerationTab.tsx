import { useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import type { BannedUser } from '@chickadee/shared';
import { useArmThenConfirm } from '../../hooks/useArmThenConfirm';
import { CustomSelect } from '../CustomSelect';
import { SettingsRow } from '../settings/SettingsRow';
import { SettingsSection } from '../settings/SettingsSection';
import { ToggleRow } from '../settings/ToggleRow';
import type { TransferCandidate } from './types';

interface SpaceModerationTabProps {
  /** Moderation needs a live connection — the server is the authority. */
  isLive: boolean;
  spaceLocked: boolean;
  onToggleSpaceLock: (locked: boolean) => void;
  sharedFoldersOff: boolean;
  onToggleSharedFoldersOff: (off: boolean) => void;
  spaceChatOff: boolean;
  onToggleSpaceChatOff: (off: boolean) => void;
  onlineMembers: TransferCandidate[];
  onTransferOwnership: (toUserId: string) => void;
  bannedUsers: BannedUser[];
  onUnban: (userId: string) => void;
}

/**
 * Space Settings → Moderation, owner-only: the space lock, the shared-folder
 * and Space chat switches, ownership transfer and the ban list. A disabled SettingsRow is `pointer-events: none`, so every
 * row here states the offline reason in its own hint rather than a tooltip.
 */
export function SpaceModerationTab({
  isLive,
  spaceLocked,
  onToggleSpaceLock,
  sharedFoldersOff,
  onToggleSharedFoldersOff,
  spaceChatOff,
  onToggleSpaceChatOff,
  onlineMembers,
  onTransferOwnership,
  bannedUsers,
  onUnban,
}: SpaceModerationTabProps): React.JSX.Element {
  const [transferTarget, setTransferTarget] = useState('');
  const transfer = useArmThenConfirm();

  // Arm-then-confirm (mirrors the sidebar's Delete/Leave Space button): one
  // click grows Transfer into a labeled danger state instead of a native
  // window.confirm(); a second click (or the timeout lapsing) resolves it.
  function handleTransferClick(): void {
    const target = onlineMembers.find((m) => m.userId === transferTarget);
    if (!target) return;
    transfer.press(() => {
      onTransferOwnership(target.userId);
      setTransferTarget('');
    });
  }

  return (
    <>
      <SettingsSection id="space-section-access" title="Access" />

      <ToggleRow
        label="Lock Space"
        hint={
          !isLive
            ? 'Connect to this Space to lock or unlock it.'
            : spaceLocked
              ? "Newcomers can't join with the invite code. Members already in the Space, and you, still can."
              : 'Anyone with the invite code can join.'
        }
        value={spaceLocked}
        onChange={onToggleSpaceLock}
        disabled={!isLive}
      />

      <ToggleRow
        label="Allow shared folders"
        hint={
          !isLive
            ? 'Connect to this Space to change this.'
            : sharedFoldersOff
              ? "Nobody can browse anyone's shared folder here, and downloads stop when this turns off."
              : 'Members may let others here browse a folder they share.'
        }
        value={!sharedFoldersOff}
        onChange={(allowed) => onToggleSharedFoldersOff(!allowed)}
        disabled={!isLive}
      />

      <ToggleRow
        label="Space chat"
        hint={
          !isLive
            ? 'Connect to this Space to change this.'
            : spaceChatOff
              ? 'Nobody can post in the Space-wide chat here. Room chat is unaffected.'
              : 'Members may chat Space-wide.'
        }
        value={!spaceChatOff}
        onChange={(allowed) => onToggleSpaceChatOff(!allowed)}
        disabled={!isLive}
      />

      <hr className="settings-divider" />
      <SettingsSection id="space-section-ownership" title="Ownership" />

      <SettingsRow
        label="Transfer ownership"
        hint={
          !isLive
            ? 'Connect to this Space to transfer ownership.'
            : onlineMembers.length === 0
              ? 'Nobody else is online in this Space right now.'
              : 'Hands the gold crown over. You lose owner powers immediately.'
        }
        disabled={!isLive || onlineMembers.length === 0}
      >
        <div style={{ display: 'flex', gap: 'var(--s-2)', alignItems: 'center' }}>
          <CustomSelect
            className="settings-select"
            value={transferTarget}
            onChange={(v) => {
              // A stale armed confirmation for the PREVIOUS target would be
              // surprising to resolve against a newly-picked one — require
              // a fresh click-to-arm whenever the selection changes.
              transfer.disarm();
              setTransferTarget(v);
            }}
            options={[
              { value: '', label: 'Transfer ownership to…' },
              ...onlineMembers.map((m) => ({ value: m.userId, label: m.name })),
            ]}
          />
          <button
            className={`seg-btn${transfer.armed ? ' seg-btn--armed-danger' : ''}`}
            disabled={!transferTarget}
            onClick={handleTransferClick}
          >
            {transfer.armed ? (
              <>
                <AlertTriangle size={12} />
                <span>Confirm transfer?</span>
              </>
            ) : (
              'Transfer'
            )}
          </button>
        </div>
      </SettingsRow>

      <hr className="settings-divider" />
      <SettingsSection id="space-section-bans" title="Banned Users" />

      {bannedUsers.length === 0 ? (
        <SettingsRow
          label="Nobody is banned"
          hint="Bans key on the user's ID, and survive a signaling server restart."
        />
      ) : (
        bannedUsers.map((b) => (
          <SettingsRow
            key={b.userId}
            label={b.displayName || b.userId}
            hint={!isLive ? 'Connect to this Space to lift bans.' : b.userId}
            disabled={!isLive}
          >
            <button className="seg-btn" onClick={() => onUnban(b.userId)}>
              Unban
            </button>
          </SettingsRow>
        ))
      )}
    </>
  );
}
