import { useState } from 'react';
import type { BannedUser, SpaceSwitch } from '@chickadee/shared';
import { ConfirmButton } from '../ConfirmButton';
import { CustomSelect } from '../CustomSelect';
import { SettingsRow } from '../settings/SettingsRow';
import { SettingsCard } from '../settings/SettingsCard';
import { Toggle } from '../settings/Toggle';
import type { TransferCandidate } from './types';

interface SpaceModerationTabProps {
  /** Moderation needs a live connection — the server is the authority. */
  isLive: boolean;
  spaceLocked: boolean;
  sharedFoldersOff: boolean;
  spaceChatOff: boolean;
  onSetSwitch: (name: SpaceSwitch, on: boolean) => void;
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
  sharedFoldersOff,
  spaceChatOff,
  onSetSwitch,
  onlineMembers,
  onTransferOwnership,
  bannedUsers,
  onUnban,
}: SpaceModerationTabProps): React.JSX.Element {
  const [transferTarget, setTransferTarget] = useState('');

  const target = onlineMembers.find((m) => m.userId === transferTarget);

  return (
    <>
      <SettingsCard id="space-section-access" title="Access">
        <SettingsRow
          label="Lock Space"
          hint={
            !isLive
              ? 'Connect to this Space to lock or unlock it.'
              : spaceLocked
                ? "Newcomers can't join with the invite code. Members already in the Space, and you, still can."
                : 'Anyone with the invite code can join.'
          }
          disabled={!isLive}
        >
          <Toggle on={spaceLocked} onClick={() => onSetSwitch('locked', !spaceLocked)} />
        </SettingsRow>

        <SettingsRow
          label="Allow shared folders"
          hint={
            !isLive
              ? 'Connect to this Space to change this.'
              : sharedFoldersOff
                ? "Nobody can browse anyone's shared folder here, and downloads stop when this turns off."
                : 'Members may let others here browse a folder they share.'
          }
          disabled={!isLive}
        >
          <Toggle on={!sharedFoldersOff} onClick={() => onSetSwitch('sharedFoldersOff', !sharedFoldersOff)} />
        </SettingsRow>

        <SettingsRow
          label="Space chat"
          hint={
            !isLive
              ? 'Connect to this Space to change this.'
              : spaceChatOff
                ? 'Nobody can post in the Space-wide chat here. Room chat is unaffected.'
                : 'Members may chat Space-wide.'
          }
          disabled={!isLive}
        >
          <Toggle on={!spaceChatOff} onClick={() => onSetSwitch('spaceChatOff', !spaceChatOff)} />
        </SettingsRow>
      </SettingsCard>

      <SettingsCard id="space-section-ownership" title="Ownership">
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
                setTransferTarget(v);
              }}
              options={[
                { value: '', label: 'Transfer ownership to…' },
                ...onlineMembers.map((m) => ({ value: m.userId, label: m.name })),
              ]}
            />
            <ConfirmButton
              key={transferTarget}
              className="seg-btn"
              disabled={!target}
              iconSize={13}
              confirmLabel="Confirm transfer?"
              onConfirm={() => {
                if (!target) return;
                onTransferOwnership(target.userId);
                setTransferTarget('');
              }}
            >
              Transfer
            </ConfirmButton>
          </div>
        </SettingsRow>
      </SettingsCard>

      <SettingsCard id="space-section-bans" title="Banned users" wide>
        {bannedUsers.length === 0 ? (
          <SettingsRow
            label="Nobody is banned"
            hint="Bans key on the user's ID, and survive a signaling server restart."
          />
        ) : (
          <div className="edge-fade settings-card__list">
            <div className="edge-fade__scroll settings-card__rows">
              {bannedUsers.map((b) => (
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
              ))}
            </div>
          </div>
        )}
      </SettingsCard>
    </>
  );
}
