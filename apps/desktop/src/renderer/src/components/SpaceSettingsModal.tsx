import { useState } from 'react';
import { LogOut, Shield, Sliders, Trash2, Wifi } from 'lucide-react';
import { ConfirmButton } from './ConfirmButton';
import { writeGrant, writePrimary, writeRevoke } from '../lib/spaceLedger';
import { claimOwnership, deleteSpace, editSpace, homeOf, saveSpaceFallbacks, setBackupHost, setSpaceServer, setSpaceSwitch, transferOwnership, unbanUser } from '../lib/spaces';
import { ownsSpace } from '../lib/spaceRecord';
import { onOwnHost } from '../lib/spaceSync';
import { moveSpace } from '../lib/spaceMove';
import { useSetting } from '../hooks/useSetting';
import { usePresence } from '../hooks/usePresence';
import { SettingsShell, type NavTab } from './settings/SettingsShell';
import { SpaceGeneralTab } from './spaceSettings/SpaceGeneralTab';
import { SpaceModerationTab } from './spaceSettings/SpaceModerationTab';
import { SpaceConnectionTab } from './spaceSettings/SpaceConnectionTab';
import { DeleteSpaceDialog } from './spaceSettings/DeleteSpaceDialog';
import type { SpaceTabId } from './spaceSettings/types';

const TAB_LABELS: Record<SpaceTabId, string> = {
  general: 'General',
  moderation: 'Moderation',
  connection: 'Connection',
};

interface SpaceSettingsModalProps {
  spaceId: string;
  initialTab?: SpaceTabId;
  onClose: () => void;
}

export function SpaceSettingsModal({ spaceId, initialTab = 'general', onClose }: SpaceSettingsModalProps): React.JSX.Element | null {
  const [activeTab, setActiveTab] = useState<SpaceTabId>(initialTab);
  const [deleting, setDeleting] = useState(false);
  const [spaces] = useSetting('spaces');
  const [myUserId] = useSetting('userId');
  const [activeSpaceId] = useSetting('activeSpaceId');
  // Moderation actions ride the live socket, so they're only actionable for the space we're connected to.
  const isLive = usePresence((s) => s.status === 'connected') && activeSpaceId === spaceId;
  const endpoint = usePresence((s) => s.endpoint);
  const canMove = usePresence((s) => s.spaceMove);
  const spacePresence = usePresence((s) => s.spacePresence);
  const space = spaces.find((s) => s.id === spaceId);
  if (!space) return null;

  const onlineMembers = isLive
    ? spacePresence
        .filter((p) => p.leftAt === undefined && p.peer.opened.name && p.peer.userId !== myUserId)
        .map((p) => ({ userId: p.peer.userId, name: p.peer.displayName }))
    : [];
  const isOwner = ownsSpace(space);
  const removeSpace = (): void => {
    deleteSpace(spaceId);
    onClose();
  };

  const tabs: NavTab<SpaceTabId>[] = [
    { id: 'general', label: TAB_LABELS.general, icon: Sliders },
    // Every control on it is owner-gated, so a non-owner gets no tab at all:
    // the same rule UserContextMenu follows for unauthorized moderation items.
    ...(isOwner ? [{ id: 'moderation' as const, label: TAB_LABELS.moderation, icon: Shield }] : []),
    { id: 'connection', label: TAB_LABELS.connection, icon: Wifi },
  ];

  return (
    <SettingsShell
      nav={[{ title: space.name, tabs }]}
      active={activeTab}
      onSelect={setActiveTab}
      onClose={onClose}
      footer={
        isOwner ? (
          <button type="button" className="btn btn--danger-soft btn--block" onClick={() => setDeleting(true)}>
            <Trash2 size={16} />
            <span>Delete Space</span>
          </button>
        ) : (
          <ConfirmButton
            type="button"
            className="btn btn--danger-soft btn--block"
            icon={LogOut}
            iconSize={16}
            confirmLabel="Confirm leave?"
            onConfirm={removeSpace}
          >
            Leave Space
          </ConfirmButton>
        )
      }
    >
      {deleting && <DeleteSpaceDialog spaceName={space.name} onDelete={removeSpace} onClose={() => setDeleting(false)} />}
      {activeTab === 'general' && (
        <SpaceGeneralTab
          space={space}
          isOwner={isOwner}
          isLive={isLive}
          onEdit={(edit) => editSpace(spaceId, edit)}
          onClaimOwnership={claimOwnership}
        />
      )}
      {activeTab === 'moderation' && (
        <SpaceModerationTab
          space={space}
          isLive={isLive}
          onSetSwitch={setSpaceSwitch}
          onlineMembers={onlineMembers}
          onTransferOwnership={transferOwnership}
          onUnban={unbanUser}
          canMove={canMove}
          onMove={(name) => void moveSpace(name)}
        />
      )}
      {activeTab === 'connection' && (
        <SpaceConnectionTab
          space={space}
          isOwner={isOwner}
          isLive={isLive}
          isActive={activeSpaceId === spaceId}
          onBackup={isLive && !onOwnHost(homeOf(space), endpoint)}
          onEdit={(edit) => editSpace(spaceId, edit)}
          onSetServer={(server, backups) => setSpaceServer(spaceId, server, backups)}
          onSaveFallbacks={saveSpaceFallbacks}
          onSetBackupHost={(on) => setBackupHost(spaceId, on)}
          onAllow={writeGrant}
          onMakePrimary={writePrimary}
          onRemove={writeRevoke}
        />
      )}
    </SettingsShell>
  );
}
