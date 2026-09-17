import { useState } from 'react';
import { AlertTriangle, LogOut, Shield, Sliders, Trash2, Wifi } from 'lucide-react';
import { normalizeEndpoint, type SpaceInfo } from '@chickadee/shared';
import { useDismissTimeout } from '../hooks/useDismissTimeout';
import { SettingsShell } from './settings/SettingsShell';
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
  /** Commits the three batched text fields. Called per field on blur/Enter, so it must not close the modal. */
  onSave: (name: string, customSignalingUrl: string, joinSecret: string) => void;
  /** Owner-only: set/change/clear the Space banner. Live-sends immediately. */
  onSaveBanner: (spaceId: string, bannerDataUrl: string | null) => void;
  /** Owner-only: set/change/clear the Space UI accent color. Live-sends immediately. */
  onSaveUiAccent: (spaceId: string, uiAccentColor: string | null) => void;
  /** First-claim-wins ownership claim, offered while connected to a Space with no recorded owner. */
  onClaimOwnership: (spaceId: string) => void;
  onClose: () => void;
  /** Whether the app is live-connected to THIS space (moderation actions need the live socket). */
  isLive: boolean;
  /** Whether this Space is currently locked to newcomers (live value when connected, else persisted). */
  spaceLocked: boolean;
  /** Owner-only: lock/unlock the Space to newcomers. */
  onToggleSpaceLock: (locked: boolean) => void;
  /** Live value when connected, else persisted, like `spaceLocked`. */
  sharedFoldersOff: boolean;
  /** Owner-only. */
  onToggleSharedFoldersOff: (off: boolean) => void;
  /** Online space members (≠ self) offered as transfer targets. */
  onlineMembers: TransferCandidate[];
  /** Owner-only: hand ownership to an online member. */
  onTransferOwnership: (toUserId: string) => void;
  /** Owner-only: lift a ban. */
  onUnban: (userId: string) => void;
  /** The Space's synced backup signaling servers (owner-managed). */
  fallbackSignalingUrls: string[];
  /** Owner-only: live-send a new backup list to every member (not batched into onSave). */
  onSaveFallbacks: (urls: string[]) => void;
  onDeleteSpace: (spaceId: string) => void;
}

export function SpaceSettingsModal({
  space,
  myUserId,
  onSave,
  onSaveBanner,
  onSaveUiAccent,
  onClaimOwnership,
  onClose,
  isLive,
  spaceLocked,
  onToggleSpaceLock,
  sharedFoldersOff,
  onToggleSharedFoldersOff,
  onlineMembers,
  onTransferOwnership,
  onUnban,
  fallbackSignalingUrls,
  onSaveFallbacks,
  onDeleteSpace,
}: SpaceSettingsModalProps): React.JSX.Element {
  const [activeTab, setActiveTab] = useState<SpaceTabId>('general');
  const [name, setName] = useState(space.name);
  const [customSignalingUrl, setCustomSignalingUrl] = useState(space.customSignalingUrl ?? '');
  const [joinSecret, setJoinSecret] = useState(space.joinSecret ?? '');
  const [urlError, setUrlError] = useState<string | null>(null);
  const [deleteArmed, setDeleteArmed] = useState(false);
  const { arm: armDelete, cancel: cancelArmDelete } = useDismissTimeout(() => setDeleteArmed(false));

  const isOwner = space.ownerId === myUserId;

  function handleDeleteClick(): void {
    if (deleteArmed) {
      cancelArmDelete();
      setDeleteArmed(false);
      onDeleteSpace(space.id);
      onClose();
    } else {
      setDeleteArmed(true);
      armDelete(4000);
    }
  }

  // The three text fields commit together — `onSave` replaces all of them at
  // once — so they live here rather than in their tabs, and a draft survives a
  // tab switch. The drafts stay in place either way; a commit is what a blur
  // or Enter buys.
  function commit(): void {
    const trimmedName = name.trim() || space.name;
    const url = customSignalingUrl.trim();
    const secret = joinSecret.trim();

    // '' is meaningful (back to the app default), so only a non-empty value has
    // to parse. A refused URL leaves the bad draft on screen under its reason
    // and commits the OTHER two against the stored value, rather than pointing
    // the whole Space at an address that can't be reached.
    const urlOk = !url || Boolean(normalizeEndpoint(url));
    setUrlError(
      urlOk ? null : 'Enter a WebSocket address, e.g. ws://192.168.1.50:8080 or wss://example.com',
    );
    const nextUrl = urlOk ? url : space.customSignalingUrl ?? '';

    setName(trimmedName);
    if (
      trimmedName === space.name &&
      nextUrl === (space.customSignalingUrl ?? '') &&
      secret === (space.joinSecret ?? '')
    ) {
      return;
    }
    onSave(trimmedName, nextUrl, secret);
  }

  const tabs: { id: SpaceTabId; icon: typeof Sliders }[] = [
    { id: 'general', icon: Sliders },
    // Every control on it is owner-gated, so a non-owner gets no tab at all —
    // the same rule UserContextMenu follows for unauthorized moderation items.
    ...(isOwner ? [{ id: 'moderation' as const, icon: Shield }] : []),
    { id: 'connection', icon: Wifi },
  ];

  const sidebar = (
    <>
      <div className="settings-sidebar__nav">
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
      </div>

      <div className="settings-sidebar__footer">
        <button
          type="button"
          className="btn btn--danger btn--block"
          onClick={handleDeleteClick}
        >
          {deleteArmed ? (
            <>
              <AlertTriangle size={14} />
              <span>{isOwner ? 'Confirm delete?' : 'Confirm leave?'}</span>
            </>
          ) : (
            <>
              {isOwner ? <Trash2 size={14} /> : <LogOut size={14} />}
              <span>{isOwner ? 'Delete Space' : 'Leave Space'}</span>
            </>
          )}
        </button>
      </div>
    </>
  );

  return (
    <SettingsShell title={TAB_LABELS[activeTab]} onClose={onClose} sidebar={sidebar}>
      {activeTab === 'general' && (
        <SpaceGeneralTab
          space={space}
          isOwner={isOwner}
          isLive={isLive}
          name={name}
          setName={setName}
          commitName={commit}
          onSaveBanner={onSaveBanner}
          onSaveUiAccent={onSaveUiAccent}
          onClaimOwnership={onClaimOwnership}
        />
      )}
      {activeTab === 'moderation' && (
        <SpaceModerationTab
          isLive={isLive}
          spaceLocked={spaceLocked}
          onToggleSpaceLock={onToggleSpaceLock}
          sharedFoldersOff={sharedFoldersOff}
          onToggleSharedFoldersOff={onToggleSharedFoldersOff}
          onlineMembers={onlineMembers}
          onTransferOwnership={onTransferOwnership}
          bannedUsers={space.bannedUsers ?? []}
          onUnban={onUnban}
        />
      )}
      {activeTab === 'connection' && (
        <SpaceConnectionTab
          customSignalingUrl={customSignalingUrl}
          setCustomSignalingUrl={setCustomSignalingUrl}
          joinSecret={joinSecret}
          setJoinSecret={setJoinSecret}
          commit={commit}
          urlError={urlError}
          isOwner={isOwner}
          isLive={isLive}
          fallbackSignalingUrls={fallbackSignalingUrls}
          onSaveFallbacks={onSaveFallbacks}
        />
      )}
    </SettingsShell>
  );
}
