import { useState } from 'react';
import { MAX_SPACE_HOSTS, endpointLabel, fingerprintOf, isIdentityKey, signalingUrlError, type SpaceInfo } from '@chickadee/shared';
import { useDraft } from '../../hooks/useDraft';
import { usePresence } from '../../hooks/usePresence';
import { readSetting, store } from '../../lib/settings';
import type { SpaceEdit } from '../../lib/spaceSync';
import { ConfirmButton } from '../ConfirmButton';
import { Toggle } from '../settings/Toggle';
import { FallbackServerList } from './FallbackServerList';
import { SegmentedGroup } from '../SegmentedGroup';
import { SettingsRow } from '../settings/SettingsRow';
import { SettingsCard } from '../settings/SettingsCard';
import {
  HostErrorRow,
  HostReachRow,
  SignalingStatusRow,
  WHERE_LABEL,
  movedHint,
  whereItLives,
  type Where,
} from '../settings/ConnectionStatusRows';
import { openModal } from '../../lib/modals';

// The config never changes at run time.
const hasDefault = !!window.chickadee?.signalingUrl;

interface SpaceConnectionTabProps {
  space: SpaceInfo;
  isOwner: boolean;
  isLive: boolean;
  /** The Space this window is connected to, so the live signaling status is about it. */
  isActive: boolean;
  /** Connected to a server that is not the Space's own host, whose backup list no member takes whole. */
  onBackup?: boolean;
  onEdit: (edit: SpaceEdit) => void;
  onSetServer: (server: 'here' | string) => void;
  onSaveFallbacks: (urls: string[]) => void;
  onSetBackupHost: (on: boolean) => void;
  onAllow: (userId: string, fp: string) => void;
  onRemove: (userId: string) => void;
}

/**
 * Space Settings → Connection: where this Space meets. The backup list is
 * Space-scoped rather than per-user because every member has to walk the same
 * list, and nothing here is folded behind a disclosure: it is where you repoint
 * while the usual signaling server is down.
 */
export function SpaceConnectionTab({
  space,
  isOwner,
  isLive,
  isActive,
  onBackup,
  onEdit,
  onSetServer,
  onSaveFallbacks,
  onSetBackupHost,
  onAllow,
  onRemove,
}: SpaceConnectionTabProps): React.JSX.Element {
  const [customPicked, setCustomPicked] = useState(false);
  const [moved, setMoved] = useState<string | null>(null);
  const saved = whereItLives(space);
  const where = customPicked ? 'custom' : saved;

  // No allowEmpty: clearing the field reverts, so Community is the one way back to the default.
  const url = useDraft(
    space.customSignalingUrl ?? '',
    (next) => {
      onEdit({ customSignalingUrl: next });
      setMoved(movedHint(next));
    },
    { validate: signalingUrlError },
  );
  const secret = useDraft(space.joinSecret ?? '', (next) => onEdit({ joinSecret: next }), { allowEmpty: true });

  const choose = (choice: Where): void => {
    if (choice === where) return;
    setCustomPicked(choice === 'custom');
    if (choice === 'custom' || choice === saved) return;
    const server = choice === 'here' ? 'here' : '';
    onSetServer(server);
    setMoved(movedHint(server));
  };

  return (
    <>
      {(isActive || space.hosted) && (
        <SettingsCard title="Status">
          {isActive && <SignalingStatusRow />}
          {space.hosted && (
            <>
              <HostErrorRow />
              <HostReachRow />
              <SettingsRow label="Hosting settings" hint="Shared by every Space this PC hosts.">
                <button
                  className="seg-btn"
                  onClick={() => openModal({ kind: 'settings', tab: 'connection', section: 'section-connection-host' })}
                >
                  Open
                </button>
              </SettingsRow>
            </>
          )}
        </SettingsCard>
      )}

      <SettingsCard title="Signaling">
        <SettingsRow
          label="Where it lives"
          hint={moved ?? (where === 'community' ? `Hosted by ${endpointLabel(window.chickadee!.signalingUrl)}.` : undefined)}
        >
          <SegmentedGroup
            value={where}
            onChange={choose}
            options={[
              { value: 'here', label: WHERE_LABEL.here },
              ...(hasDefault ? [{ value: 'community' as const, label: WHERE_LABEL.community }] : []),
              { value: 'custom', label: WHERE_LABEL.custom },
            ]}
          />
        </SettingsRow>

        {where === 'custom' && (
          <SettingsRow
            label="Signaling server"
            hint={
              url.error ??
              (space.hosted
                ? 'Hosted on this PC. Enter a server to move it there.'
                : 'Moves only you, and works even while the server is down.')
            }
          >
            <input
              className="input"
              aria-label="Signaling server URL"
              {...url.inputProps}
              placeholder="wss://chat.example.com"
            />
          </SettingsRow>
        )}

        {(where === 'custom' || !!space.joinSecret) && fingerprintOf(space.customSignalingUrl ?? '') === null && (
          <SettingsRow
            label="Join secret"
            hint="Only needed if whoever runs this signaling server set one."
          >
            <input
              className="input"
              type="password"
              aria-label="Join secret"
              {...secret.inputProps}
              placeholder="Leave blank for public servers"
            />
          </SettingsRow>
        )}
      </SettingsCard>

      <SettingsCard title={space.hosted ? "This PC's addresses" : 'Backup servers'}>
        <FallbackServerList
          urls={space.fallbackSignalingUrls ?? []}
          onChange={onSaveFallbacks}
          canEdit={isOwner}
          isLive={isLive}
          onBackup={onBackup}
          managed={!!space.hosted}
        />
      </SettingsCard>

      {isLive && isIdentityKey(space.ownerId) && (isOwner ? space.hosted : fingerprintOf(space.customSignalingUrl ?? '')) && (
        <BackupHostsCard space={space} isOwner={isOwner} onSetBackupHost={onSetBackupHost} onAllow={onAllow} onRemove={onRemove} />
      )}
    </>
  );
}

const FULL_HINT = 'At most 3 backup hosts';

function BackupHostsCard({
  space,
  isOwner,
  onSetBackupHost,
  onAllow,
  onRemove,
}: Pick<SpaceConnectionTabProps, 'space' | 'isOwner' | 'onSetBackupHost' | 'onAllow' | 'onRemove'>): React.JSX.Element {
  const spacePresence = usePresence((s) => s.spacePresence);
  const me = store.getUserId();
  const hosts = space.ledger?.hosts ?? [];

  if (!isOwner) {
    const granted = hosts.some((h) => 'userId' in h && h.userId === me && h.fp === readSetting('hostTls').fp);
    const on = !!space.backupHost;
    return (
      <SettingsCard title="Backup hosts">
        <SettingsRow
          label="Back up this Space here"
          hint={!on ? 'Your PC keeps it open while its host is away.' : granted ? 'Allowed · keep Chickadee running' : 'Waiting for the owner'}
        >
          <Toggle on={on} label="Back up this Space here" onClick={() => onSetBackupHost(!on)} />
        </SettingsRow>
      </SettingsCard>
    );
  }

  const grants = hosts.flatMap((h) => ('userId' in h && h.userId !== me ? [h] : []));
  const nameOf = (userId: string): string => {
    const peer = spacePresence.find((p) => p.peer.userId === userId)?.peer;
    return peer?.opened.name ? peer.displayName : 'Offline member';
  };
  // An offer naming a certificate already listed (this PC's own included) is no new host, so it is not offered.
  const taken = new Set([readSetting('hostTls').fp, ...hosts.flatMap((h) => ('userId' in h ? [h.fp] : []))]);
  const offers = spacePresence.flatMap((p) =>
    p.leftAt === undefined && p.peer.hostFp && p.peer.userId !== me && !grants.some((g) => g.userId === p.peer.userId) && !taken.has(p.peer.hostFp) ? [p.peer] : [],
  );
  const full = (hosts.some((h) => 'userId' in h && h.userId === me) ? hosts.length : hosts.length + 1) >= MAX_SPACE_HOSTS;

  return (
    <SettingsCard title="Backup hosts">
      <SettingsRow
        hint={
          grants.length + offers.length === 0
            ? 'Members can offer in their Space Settings.'
            : "Their PCs see members' addresses and rooms while they serve. One on your own network adds little."
        }
      />
      {grants.map((g) => (
        <SettingsRow key={g.userId} label={nameOf(g.userId)}>
          <ConfirmButton className="seg-btn" confirmLabel="Remove?" onConfirm={() => onRemove(g.userId)}>
            Remove
          </ConfirmButton>
        </SettingsRow>
      ))}
      {offers.map((peer) => (
        <SettingsRow key={peer.userId} label={peer.opened.name ? peer.displayName : 'Member'} hint={full ? FULL_HINT : undefined}>
          <ConfirmButton className="seg-btn" confirmLabel="Allow?" disabled={full} onConfirm={() => onAllow(peer.userId, peer.hostFp)}>
            Allow
          </ConfirmButton>
        </SettingsRow>
      ))}
    </SettingsCard>
  );
}
