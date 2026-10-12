import { FallbackServerList } from './FallbackServerList';
import { SettingsRow } from '../settings/SettingsRow';
import { SettingsCard } from '../settings/SettingsCard';

interface SpaceConnectionTabProps {
  customSignalingUrl: string;
  setCustomSignalingUrl: (url: string) => void;
  joinSecret: string;
  setJoinSecret: (secret: string) => void;
  /** Commits the drafts on blur / Enter. */
  commit: () => void;
  /** Why the last commit refused the URL draft, if it did. */
  urlError: string | null;
  isOwner: boolean;
  isLive: boolean;
  fallbackSignalingUrls: string[];
  onSaveFallbacks: (urls: string[]) => void;
}

/**
 * Space Settings → Connection: where this Space meets. Space-scoped rather than
 * per-user because every member has to walk the same list, and deliberately not
 * folded away behind a disclosure — it is how you move everyone somewhere else
 * while the usual signaling server is down.
 */
export function SpaceConnectionTab({
  customSignalingUrl,
  setCustomSignalingUrl,
  joinSecret,
  setJoinSecret,
  commit,
  urlError,
  isOwner,
  isLive,
  fallbackSignalingUrls,
  onSaveFallbacks,
}: SpaceConnectionTabProps): React.JSX.Element {
  return (
    <>
      <SettingsCard id="space-section-signaling" title="Signaling">
        <SettingsRow
          label="Signaling server"
          hint={
            urlError ??
            'Leave blank to use the default public server. Anyone in the Space can change this, and it applies immediately without needing a working signaling server.'
          }
        >
          <input
            className="input"
            aria-label="Signaling server URL"
            value={customSignalingUrl}
            placeholder="Default signaling server"
            onChange={(e) => setCustomSignalingUrl(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => e.key === 'Enter' && commit()}
          />
        </SettingsRow>

        <SettingsRow
          label="Join secret"
          hint="Required only if the signaling server has a CHICKADEE_JOIN_SECRET configured."
        >
          <input
            className="input"
            type="password"
            aria-label="Join secret"
            value={joinSecret}
            placeholder="Leave blank for public servers"
            onChange={(e) => setJoinSecret(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => e.key === 'Enter' && commit()}
          />
        </SettingsRow>
      </SettingsCard>

      <SettingsCard id="space-section-backups" title="Backup servers">
        <FallbackServerList
          urls={fallbackSignalingUrls}
          onChange={onSaveFallbacks}
          canEdit={isOwner}
          isLive={isLive}
        />
      </SettingsCard>
    </>
  );
}
