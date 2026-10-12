import { useState } from 'react';
import { LogOut, Shield, Sliders, Trash2, Wifi } from 'lucide-react';
import type { SpaceInfo, SpaceSwitch } from '@chickadee/shared';
import { ConfirmButton } from './ConfirmButton';
import type { SpaceEdit } from '../lib/spaceSync';
import { SettingsNav, SettingsShell } from './settings/SettingsShell';
import { SpaceGeneralTab } from './spaceSettings/SpaceGeneralTab';
import { SpaceModerationTab } from './spaceSettings/SpaceModerationTab';
import { SpaceConnectionTab } from './spaceSettings/SpaceConnectionTab';
import type { SpaceTabId, TransferCandidate } from './spaceSettings/types';

export type { TransferCandidate } from './spaceSettings/types';

const TAB_LABELS: Record<SpaceTabId, string> = {
  general: 'General',
  moderation: 'Moderation',
  connection: 'Connection',
};

interface SpaceSettingsModalProps {
  space: SpaceInfo;
  /** Stable userId of the current user, to check against `space.ownerId`. */
  myUserId: string;
  /**
   * Commits an edit to this Space's record, which decides what reaches the
   * server and when. The text fields commit per field on blur/Enter, so it must
   * not close the modal.
   */
  onEdit: (edit: SpaceEdit) => void;
  /** First-claim-wins ownership claim, offered while connected to a Space with no recorded owner. */
  onClaimOwnership: (spaceId: string) => void;
  onClose: () => void;
  /** Whether the app is live-connected to THIS space (moderation actions need the live socket). */
  isLive: boolean;
  /** Owner-only: the Space lock, shared folders and Space chat. */
  onSetSwitch: (name: SpaceSwitch, on: boolean) => void;
  /** Online space members (≠ self) offered as transfer targets. */
  onlineMembers: TransferCandidate[];
  /** Owner-only: hand ownership to an online member. */
  onTransferOwnership: (toUserId: string) => void;
  /** Owner-only: lift a ban. */
  onUnban: (userId: string) => void;
  /** Owner-only: live-send a new backup list to every member (not batched into onSave). */
  onSaveFallbacks: (urls: string[]) => void;
  onDeleteSpace: (spaceId: string) => void;
}

export function SpaceSettingsModal({
  space,
  myUserId,
  onEdit,
  onClaimOwnership,
  onClose,
  isLive,
  onSetSwitch,
  onlineMembers,
  onTransferOwnership,
  onUnban,
  onSaveFallbacks,
  onDeleteSpace,
}: SpaceSettingsModalProps): React.JSX.Element {
  const [activeTab, setActiveTab] = useState<SpaceTabId>('general');
  const isOwner = space.ownerId === myUserId;

  const tabs: { id: SpaceTabId; icon: typeof Sliders }[] = [
    { id: 'general', icon: Sliders },
    // Every control on it is owner-gated, so a non-owner gets no tab at all —
    // the same rule UserContextMenu follows for unauthorized moderation items.
    ...(isOwner ? [{ id: 'moderation' as const, icon: Shield }] : []),
    { id: 'connection', icon: Wifi },
  ];

  const sidebar = (
    <>
      <SettingsNav>
        <div className="settings-sidebar__title settings-sidebar__title--name" title={space.name}>
          {space.name}
        </div>
        {tabs.map(({ id, icon: Icon }) => (
          <button
            key={id}
            className={`settings-sidebar__item${activeTab === id ? ' settings-sidebar__item--active' : ''}`}
            onClick={() => setActiveTab(id)}
          >
            <Icon size={15} />
            <span>{TAB_LABELS[id]}</span>
          </button>
        ))}
      </SettingsNav>

      <div className="settings-sidebar__footer">
        <ConfirmButton
          type="button"
          className="btn btn--danger-soft btn--block"
          icon={isOwner ? Trash2 : LogOut}
          confirmLabel={isOwner ? 'Confirm delete?' : 'Confirm leave?'}
          onConfirm={() => {
            onDeleteSpace(space.id);
            onClose();
          }}
        >
          {isOwner ? 'Delete Space' : 'Leave Space'}
        </ConfirmButton>
      </div>
    </>
  );

  return (
    <SettingsShell title={TAB_LABELS[activeTab]} crumb={space.name} onClose={onClose} sidebar={sidebar}>
      {activeTab === 'general' && (
        <SpaceGeneralTab
          space={space}
          isOwner={isOwner}
          isLive={isLive}
          onEdit={onEdit}
          onClaimOwnership={onClaimOwnership}
        />
      )}
      {activeTab === 'moderation' && (
        <SpaceModerationTab
          isLive={isLive}
          spaceLocked={space.locked ?? false}
          sharedFoldersOff={space.sharedFoldersOff ?? false}
          spaceChatOff={space.spaceChatOff ?? false}
          onSetSwitch={onSetSwitch}
          onlineMembers={onlineMembers}
          onTransferOwnership={onTransferOwnership}
          bannedUsers={space.bannedUsers ?? []}
          onUnban={onUnban}
        />
      )}
      {activeTab === 'connection' && (
        <SpaceConnectionTab
          space={space}
          isOwner={isOwner}
          isLive={isLive}
          onEdit={onEdit}
          onSaveFallbacks={onSaveFallbacks}
        />
      )}
    </SettingsShell>
  );
}
