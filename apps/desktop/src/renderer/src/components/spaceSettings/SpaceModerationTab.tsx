import { useState } from 'react';
import { SPACE_SWITCH_NAMES, type BannedUser, type SpaceInfo, type SpaceSwitch } from '@chickadee/shared';
import { useOpenedNames } from '../../lib/spaceCipher';
import { ConfirmButton } from '../ConfirmButton';
import { CustomSelect } from '../CustomSelect';
import { SettingsRow } from '../settings/SettingsRow';
import { SettingsCard } from '../settings/SettingsCard';
import { Toggle } from '../settings/Toggle';
import { MoveSpaceDialog } from './MoveSpaceDialog';
import type { TransferCandidate } from './types';

interface SpaceModerationTabProps {
  space: SpaceInfo;
  /** Moderation needs a live connection: the server is the authority. */
  isLive: boolean;
  onSetSwitch: (name: SpaceSwitch, on: boolean) => void;
  onlineMembers: TransferCandidate[];
  onTransferOwnership: (toUserId: string) => void;
  onUnban: (userId: string) => void;
  /** The live server relays a Space move; unknown while not live. */
  canMove: boolean;
  onMove: (name: string) => void;
}

interface SwitchRow {
  label: string;
  /** The toggle shows the switch itself, or its inverse for a switch that turns a feature off. */
  showsSwitch: boolean;
  offline: string;
  /** The hint while the switch is on, and while it is off. */
  on: string;
  off: string;
}

// `satisfies` fails the typecheck for a switch added to SPACE_SWITCH_NAMES without a row here.
const SWITCH_ROWS = {
  locked: {
    label: 'Lock Space',
    showsSwitch: true,
    offline: 'Connect to this Space to lock or unlock it.',
    on: "Newcomers can't join with the invite code. Members already in the Space, and you, still can.",
    off: 'Anyone with the invite code can join.',
  },
  sharedFoldersOff: {
    label: 'Allow shared folders',
    showsSwitch: false,
    offline: 'Connect to this Space to change this.',
    on: "Nobody can browse anyone's shared folder here, and downloads stop when this turns off.",
    off: 'Members may let others here browse a folder they share.',
  },
  spaceChatOff: {
    label: 'Space chat',
    showsSwitch: false,
    offline: 'Connect to this Space to change this.',
    on: 'Nobody can post in the Space-wide chat here. Room chat is unaffected.',
    off: 'Members may chat Space-wide.',
  },
} satisfies Record<SpaceSwitch, SwitchRow>;

/**
 * Space Settings → Moderation, owner-only: the space lock, the shared-folder
 * and Space chat switches, ownership transfer, the move and the ban list. A disabled SettingsRow is `pointer-events: none`, so every
 * row here states the offline reason in its own hint rather than a tooltip.
 */
const NO_BANS: BannedUser[] = [];

export function SpaceModerationTab({
  space,
  isLive,
  onSetSwitch,
  onlineMembers,
  onTransferOwnership,
  onUnban,
  canMove,
  onMove,
}: SpaceModerationTabProps): React.JSX.Element {
  const [transferTarget, setTransferTarget] = useState('');
  const [moving, setMoving] = useState(false);

  const target = onlineMembers.find((m) => m.userId === transferTarget);
  const bannedUsers = space.bannedUsers ?? NO_BANS;
  const banNames = useOpenedNames(space.id, bannedUsers);

  return (
    <>
      <SettingsCard title="Access">
        {SPACE_SWITCH_NAMES.map((name) => {
          const row = SWITCH_ROWS[name];
          const on = space[name] ?? false;
          return (
            <SettingsRow key={name} label={row.label} hint={!isLive ? row.offline : on ? row.on : row.off} disabled={!isLive}>
              <Toggle on={row.showsSwitch ? on : !on} label={row.label} onClick={() => onSetSwitch(name, !on)} />
            </SettingsRow>
          );
        })}
      </SettingsCard>

      <SettingsCard title="Ownership">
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
              className="seg-btn btn--danger-soft"
              disabled={!target}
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
        {/* The move is sealed with the Space key, and an older server would drop it while we moved alone. */}
        {space.spaceKey && (!isLive || canMove) && (
          <SettingsRow
            label="Move to a new Space"
            hint={!isLive ? 'Connect to this Space to move it.' : 'Everyone online moves with you to a new invite code.'}
            disabled={!isLive}
          >
            <button className="seg-btn" onClick={() => setMoving(true)}>
              Move
            </button>
          </SettingsRow>
        )}
      </SettingsCard>
      {moving && (
        <MoveSpaceDialog
          spaceName={space.name}
          onMove={(name) => {
            setMoving(false);
            onMove(name);
          }}
          onClose={() => setMoving(false)}
        />
      )}

      <SettingsCard title="Banned users" wide>
        {bannedUsers.length === 0 ? (
          <SettingsRow
            label="Nobody is banned"
            hint="Bans key on the user's ID, and survive a signaling server restart."
          />
        ) : (
          <div className="scroll-host settings-card__list">
            <div className="settings-card__rows">
              {bannedUsers.map((b) => (
                <SettingsRow
                  key={b.userId}
                  label={banNames.get(b.userId) ?? b.userId}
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
