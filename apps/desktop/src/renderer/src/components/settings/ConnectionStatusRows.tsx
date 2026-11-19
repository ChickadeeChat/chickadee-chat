import { Check, CircleAlert } from 'lucide-react';
import { endpointLabel, fingerprintOf, normalizeEndpoint, type CommunityServer, type SpaceInfo } from '@chickadee/shared';
import { useCommunityServers } from '../../lib/communityServers';
import { onBackupHost } from '../../lib/presence';
import { SettingsRow } from './SettingsRow';
import { usePresence } from '../../hooks/usePresence';
import { useSetting } from '../../hooks/useSetting';
import { useLocalHost } from '../../lib/localHost';
import { ROWS } from './settingsRows';
import type { HostReach } from '../../../../ipc/channels';

// Rows and copy shared by Settings → Connection and Space Settings → Connection, so both word it alike.

/** After this PC moves a Space to `server` ('here', an address, or '' for the default): how the other members follow. */
export function movedHint(server: string): string | null {
  if (server) return 'Members follow once they paste a fresh code.';
  // A code for a Space on the default server names no server, so pasting it moves nobody.
  return window.chickadee?.signalingUrl ? 'Members follow once they pick Community too.' : null;
}

export type Where = 'here' | 'community' | 'custom';

export const WHERE_LABEL: Record<Where, string> = { here: 'This PC', community: 'Community', custom: 'Custom' };

export function whereItLives(space: SpaceInfo, servers?: readonly CommunityServer[] | null): Where {
  if (space.hosted) return 'here';
  // An unpinned Space is on this build's default until main pins it.
  if (!space.customSignalingUrl) return window.chickadee?.signalingUrl ? 'community' : 'custom';
  return servers?.some((s) => s.url === normalizeEndpoint(space.customSignalingUrl!)) ? 'community' : 'custom';
}

const REACH_TEXT: Record<HostReach, string> = {
  internet: 'Reachable from the internet',
  lan: 'LAN only',
  off: 'LAN only',
  unmapped: 'Port mapping unavailable',
  checking: 'Checking…',
};

/** Human-readable connection state for the status row. */
function statusText(status: string, endpoint: string): string {
  if (!endpoint) return 'Not connected to a Space.';
  switch (status) {
    case 'connected':
      return `Connected to ${endpointLabel(endpoint)}`;
    case 'connecting':
      return `Connecting to ${endpointLabel(endpoint)}...`;
    case 'reconnecting':
      return `Reconnecting to ${endpointLabel(endpoint)}...`;
    case 'error':
      return `Can't reach ${endpointLabel(endpoint)}`;
    default:
      return `Last used ${endpointLabel(endpoint)}`;
  }
}

export function SignalingStatusRow(): React.JSX.Element {
  const signalingStatus = usePresence((p) => p.status);
  // '' before the first attempt.
  const signalingEndpoint = usePresence((p) => p.endpoint);
  // Connected to something other than the first-choice endpoint.
  const signalingUsingFallback = usePresence((p) => p.usingFallback);
  const backupHost = usePresence(onBackupHost);
  const [spaces] = useSetting('spaces');
  const [activeSpaceId] = useSetting('activeSpaceId');
  const activeSpace = spaces.find((space) => space.id === activeSpaceId);
  const activeHosted = !!activeSpace?.hosted;
  const activeSpaceSignalingUrl = activeSpace?.customSignalingUrl || '';
  const servers = useCommunityServers();
  const where = activeSpace && whereItLives(activeSpace, servers);
  const fp = fingerprintOf(signalingEndpoint);
  const hostUserId = activeSpace?.ledger?.hosts.flatMap((h) => ('fp' in h && h.fp === fp ? [h.userId] : []))[0];
  const hostName = usePresence((p) => p.spacePresence.find((m) => m.peer.userId === hostUserId)?.peer.displayName);
  return (
    <SettingsRow
      row={ROWS.signalingServer}
      hint={
        backupHost
          ? `On backup host · ${hostName ?? 'a member'}`
          : signalingUsingFallback
          ? "You're on a backup signaling server. People still on the main one won't see you, and rooms may look empty."
          : activeHosted
            ? 'Hosted on this PC. Calls, video, and files stream directly between peers.'
            : where === 'custom' && activeSpaceSignalingUrl
            ? 'Using a custom signaling server for this Space. Calls, video, and files stream directly between peers.'
            : undefined
      }
    >
      <span className="hint" style={signalingUsingFallback ? { color: 'var(--accent-ink)' } : undefined}>
        {signalingEndpoint && signalingStatus === 'error' && <CircleAlert size={12} className="danger-mark" aria-hidden />}
        {statusText(signalingStatus, signalingEndpoint)}
      </span>
    </SettingsRow>
  );
}

export function HostErrorRow(): React.JSX.Element | null {
  const host = useLocalHost();
  if (!host.error) return null;
  return (
    <SettingsRow label="Couldn't start" hint="Nothing is hosting right now.">
      <span className="hint"><CircleAlert size={12} className="danger-mark" aria-hidden />{host.error}</span>
    </SettingsRow>
  );
}

export function HostReachRow(): React.JSX.Element | null {
  const host = useLocalHost();
  const [hostAddress] = useSetting('hostAddress');
  if (!host.running) return null;
  return (
    <SettingsRow
      label="Reachability"
      hint={
        host.outsideJoin
          ? 'Confirmed · a friend joined from outside your network'
          : host.reach === 'lan'
            ? 'Your router is behind another router or a shared address, so a forwarded port does not reach the internet.'
            : hostAddress && host.urls[0]
              ? `Codes lead with ${endpointLabel(host.urls[0])} · not checked`
              : host.reach === 'unmapped'
                ? `Turn on UPnP in your router, or forward TCP port ${host.port} to this PC and enter your public address under ${ROWS.hostAddress.label}.`
                : host.reach === 'off'
                  ? `Forward TCP port ${host.port} to this PC and enter your public address under ${ROWS.hostAddress.label}.`
                  : undefined
      }
    >
      {/* Its own line whatever the text, so a short "Checking…" doesn't jump down when the longer result lands. */}
      <span className="hint" style={{ flexBasis: '100%' }}>
        {host.reach === 'internet' ? (
          <Check size={12} className="ok-mark" aria-hidden />
        ) : (
          (host.reach === 'lan' || host.reach === 'unmapped') && <CircleAlert size={12} className="danger-mark" aria-hidden />
        )}
        {REACH_TEXT[host.reach]}
      </span>
    </SettingsRow>
  );
}
