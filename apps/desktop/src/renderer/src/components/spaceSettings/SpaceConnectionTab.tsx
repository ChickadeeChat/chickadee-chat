import { signalingUrlError, type SpaceInfo } from '@chickadee/shared';
import { useDraft } from '../../hooks/useDraft';
import type { SpaceEdit } from '../../lib/spaceSync';
import { FallbackServerList } from './FallbackServerList';
import { SettingsRow } from '../settings/SettingsRow';
import { SettingsCard } from '../settings/SettingsCard';

// The config never changes at run time.
const hasDefault = !!window.chickadee?.signalingUrl;

interface SpaceConnectionTabProps {
  space: SpaceInfo;
  isOwner: boolean;
  isLive: boolean;
  /** Connected to a server that is not the Space's own host, whose backup list no member takes whole. */
  onBackup?: boolean;
  onEdit: (edit: SpaceEdit) => void;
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
  onBackup,
  onEdit,
  onSaveFallbacks,
}: SpaceConnectionTabProps): React.JSX.Element {
  const url = useDraft(space.customSignalingUrl ?? '', (next) => onEdit({ customSignalingUrl: next }), {
    allowEmpty: true,
    validate: signalingUrlError,
  });
  const secret = useDraft(space.joinSecret ?? '', (next) => onEdit({ joinSecret: next }), { allowEmpty: true });

  return (
    <>
      <SettingsCard title="Signaling">
        <SettingsRow
          label="Signaling server"
          hint={
            url.error ??
            (space.hosted
              ? 'Hosted on this PC. Enter a server to move it there.'
              : `${hasDefault ? 'Leave blank to use the default public server. ' : ''}Anyone in the Space can change this, and it applies immediately without needing a working signaling server.`)
          }
        >
          <input
            className="input"
            aria-label="Signaling server URL"
            {...url.inputProps}
            placeholder={hasDefault ? 'Default signaling server' : 'Signaling server address'}
          />
        </SettingsRow>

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
