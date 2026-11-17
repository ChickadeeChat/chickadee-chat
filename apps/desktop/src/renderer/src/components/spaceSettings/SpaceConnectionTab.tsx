import { useState } from 'react';
import { endpointLabel, signalingUrlError, type SpaceInfo } from '@chickadee/shared';
import { useDraft } from '../../hooks/useDraft';
import type { SpaceEdit } from '../../lib/spaceSync';
import { FallbackServerList } from './FallbackServerList';
import { SegmentedGroup } from '../SegmentedGroup';
import { SettingsRow } from '../settings/SettingsRow';
import { SettingsCard } from '../settings/SettingsCard';
import { HostErrorRow, HostReachRow, SignalingStatusRow } from '../settings/ConnectionStatusRows';
import { openModal } from '../../lib/modals';

// The config never changes at run time.
const hasDefault = !!window.chickadee?.signalingUrl;

type Where = 'here' | 'community' | 'custom';
const FRESH_CODE_HINT = 'Members follow once they paste a fresh code.';
const COMMUNITY_HINT = 'Members follow once they pick Public community server too.';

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
}

/**
 * Space Settings → Connection: where this Space meets. Space-scoped rather than
 * per-user because every member has to walk the same list, and deliberately not
 * folded away behind a disclosure: it is how you move everyone somewhere else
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
}: SpaceConnectionTabProps): React.JSX.Element {
  const [customPicked, setCustomPicked] = useState(false);
  const [moved, setMoved] = useState<string | null>(null);
  const saved: Where = space.hosted ? 'here' : space.customSignalingUrl || !hasDefault ? 'custom' : 'community';
  const where = customPicked ? 'custom' : saved;

  const url = useDraft(
    space.customSignalingUrl ?? '',
    (next) => {
      onEdit({ customSignalingUrl: next });
      setMoved(next ? FRESH_CODE_HINT : hasDefault ? COMMUNITY_HINT : null);
    },
    { allowEmpty: true, validate: signalingUrlError },
  );
  const secret = useDraft(space.joinSecret ?? '', (next) => onEdit({ joinSecret: next }), { allowEmpty: true });

  const choose = (choice: Where): void => {
    if (choice === where) return;
    setCustomPicked(choice === 'custom');
    if (choice === 'custom' || choice === saved) return;
    onSetServer(choice === 'here' ? 'here' : '');
    setMoved(choice === 'here' ? FRESH_CODE_HINT : COMMUNITY_HINT);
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
              { value: 'here', label: 'Host on this PC' },
              ...(hasDefault ? [{ value: 'community' as const, label: 'Public community server' }] : []),
              { value: 'custom', label: 'Custom server' },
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
                : 'Anyone in the Space can change this, and it applies immediately without needing a working signaling server.')
            }
          >
            <input
              className="input"
              aria-label="Signaling server URL"
              {...url.inputProps}
              placeholder={hasDefault ? 'Default signaling server' : 'Signaling server address'}
            />
          </SettingsRow>
        )}

        {(where === 'custom' || !!space.joinSecret) && (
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

      <SettingsCard title="Backup servers">
        <FallbackServerList
          urls={space.fallbackSignalingUrls ?? []}
          onChange={onSaveFallbacks}
          canEdit={isOwner}
          isLive={isLive}
          onBackup={onBackup}
          managed={!!space.hosted}
        />
      </SettingsCard>
    </>
  );
}
