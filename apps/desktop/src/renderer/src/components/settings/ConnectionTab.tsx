import { useEffect, useState } from 'react';
import { CircleAlert } from 'lucide-react';
import { endpointLabel, signalingUrlError } from '@chickadee/shared';
import { SettingsRow } from './SettingsRow';
import { SettingsCard, SettingsCardTab, SettingsTabsCard } from './SettingsCard';
import { Toggle } from './Toggle';
import { useDraft } from '../../hooks/useDraft';
import { usePresence } from '../../hooks/usePresence';
import { useSetting } from '../../hooks/useSetting';
import { copyText } from '../../lib/clipboard';
import { checkNetwork, useNatVerdict, type NatVerdict } from '../../lib/natCheck';
import { patchSpace } from '../../lib/spaceRecord';
import { ROWS } from './settingsRows';

const NAT_TEXT: Record<NatVerdict, string> = {
  open: 'Direct connections should work on this network.',
  strict: 'Strict network · calls with some people may fail. Another network usually helps.',
  blocked: 'Direct connections are blocked on this network.',
  'no-stun': 'No STUN servers configured.',
};

// The config never changes at run time.
const hasDefault = !!window.chickadee?.signalingUrl;

interface HostStatus {
  running: boolean;
  port: number | null;
  urls: string[];
  error: string | null;
}

const HOST_IDLE: HostStatus = { running: false, port: null, urls: [], error: null };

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

export function ConnectionTab(): React.JSX.Element {
  const signalingStatus = usePresence((p) => p.status);
  // '' before the first attempt.
  const signalingEndpoint = usePresence((p) => p.endpoint);
  // Connected to something other than the first-choice endpoint.
  const signalingUsingFallback = usePresence((p) => p.usingFallback);
  // '' when the connected server sent none.
  const sourceUrl = usePresence((p) => p.sourceUrl);
  const [spaces] = useSetting('spaces');
  const [activeSpaceId] = useSetting('activeSpaceId');
  const activeSpace = spaces.find((space) => space.id === activeSpaceId);
  const activeSpaceName = activeSpace?.name ?? '';
  // The backup list is edited in Space Settings (owner-managed and synced, so
  // the whole group fails over together); this tab only says whether one exists.
  const spaceFallbackCount = activeSpace?.fallbackSignalingUrls?.length ?? 0;
  // The same value Space Settings edits, here too because this is the screen
  // opened when the connection is broken, and a local write needs no server.
  const activeSpaceSignalingUrl = activeSpace?.customSignalingUrl || '';
  // '' = back to the app default. A connection param, so the reconnect is immediate.
  const onChangeActiveSpaceSignalingUrl = (url: string): void => {
    if (activeSpaceId) patchSpace(activeSpaceId, { customSignalingUrl: url.trim() });
  };
  const override = useDraft(activeSpaceSignalingUrl, onChangeActiveSpaceSignalingUrl, {
    allowEmpty: true,
    validate: signalingUrlError,
  });
  const [host, setHost] = useState<HostStatus>(HOST_IDLE);
  const [hostBusy, setHostBusy] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  // Also filled by a check the app ran itself, at report time or after a link could not connect.
  const natVerdict = useNatVerdict();
  const [natChecking, setNatChecking] = useState(false);
  const runNatCheck = (): void => {
    setNatChecking(true);
    void checkNetwork(window.chickadee?.iceServers ?? []).finally(() => setNatChecking(false));
  };

  // The server lives in the main process and outlives this modal, so its state
  // is read on open rather than assumed: reopening Settings, or a reload,
  // must show hosting that is actually still running.
  useEffect(() => {
    let cancelled = false;
    void window.chickadee?.localSignaling?.status().then((s) => {
      if (!cancelled) setHost(s);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const pinnedHere = activeSpaceSignalingUrl !== '' && host.urls.includes(activeSpaceSignalingUrl);

  const toggleHost = async (on: boolean): Promise<void> => {
    const bridge = window.chickadee?.localSignaling;
    if (!bridge) return;
    setHostBusy(true);
    try {
      const next = on ? await bridge.start() : await bridge.stop();
      setHost(next);
      // A pin to a server this PC no longer runs can only fail.
      if (!on && !next.running && pinnedHere) onChangeActiveSpaceSignalingUrl('');
    } finally {
      setHostBusy(false);
    }
  };

  const copyUrl = (url: string): void => {
    void copyText(url).then(() => {
      setCopied(url);
      window.setTimeout(() => setCopied((c) => (c === url ? null : c)), 1500);
    });
  };

  return (
    <>
      {/* Read-only state first, then the controls that change it. The current
          signaling server and its backups are one picture, so they sit together
          under Status rather than being separated by the actions. */}
      <SettingsCard id="section-connection-status" wide>
        <SettingsRow
          row={ROWS.signalingServer}
          hint={
            signalingUsingFallback
              ? "You're on a backup signaling server. People still on the main one won't see you, and rooms may look empty."
              : activeSpaceSignalingUrl
                ? 'Using a custom signaling server for this Space. Calls, video, and files stream directly between peers.'
                : undefined
          }
        >
          <span className="hint" style={signalingUsingFallback ? { color: 'var(--accent-ink)' } : undefined}>
            {statusText(signalingStatus, signalingEndpoint)}
          </span>
        </SettingsRow>

        <SettingsRow
          row={ROWS.backupSignalingServers}
          hint={spaceFallbackCount > 0 ? undefined : 'None configured. Space owners can configure backup servers in Space Settings.'}
        >
          <span className="hint">
            {spaceFallbackCount > 0 ? `${spaceFallbackCount} configured` : 'None configured'}
          </span>
        </SettingsRow>

        {sourceUrl && (
          <SettingsRow label="Server source" hint="The code this signaling server runs.">
            <a href={sourceUrl} target="_blank" rel="noreferrer">
              {sourceUrl.replace(/^https?:\/\//, '').replace(/\/$/, '')}
            </a>
          </SettingsRow>
        )}

        <SettingsRow row={ROWS.networkCheck} hint={natVerdict ? NAT_TEXT[natVerdict] : undefined}>
          <button className="seg-btn" onClick={runNatCheck} disabled={natChecking}>
            {natChecking ? 'Checking…' : 'Check'}
          </button>
        </SettingsRow>
      </SettingsCard>

      {/* Everything that CHANGES the connection sits in the tabs below: these are
          recovery tools, not day-to-day settings. Status above only reports state. */}
      <SettingsTabsCard wide>
        <SettingsCardTab id="section-connection-override">
          <SettingsRow
            row={ROWS.spaceSignalingServer}
            hint={
              override.error ??
              (!activeSpaceName
                ? 'Join a Space first to change which signaling server it uses.'
                : // A signaling server that stops responding (the person hosting it
                  // quit, or a temporary one was taken down) leaves the Space stuck
                  // pointing at nothing, with no obvious way back. Say the way back.
                  activeSpaceSignalingUrl && signalingStatus === 'error'
                  ? `"${activeSpaceName}" cannot reach this server.`
                  : activeSpaceSignalingUrl
                    ? `"${activeSpaceName}" uses a custom server.${hasDefault ? ' Clear it to restore the default.' : ''}`
                    : `Set an alternate signaling server for "${activeSpaceName}". All members must use the same server to connect.`
              )
            }
          >
            <input
              className="input"
              {...override.inputProps}
              placeholder={hasDefault ? 'Default signaling server' : 'Signaling server address'}
              disabled={!activeSpaceName}
            />
            {hasDefault && activeSpaceSignalingUrl && signalingStatus === 'error' && (
              <button className="seg-btn" onClick={() => onChangeActiveSpaceSignalingUrl('')}>
                Use default server
              </button>
            )}
          </SettingsRow>
        </SettingsCardTab>

        <SettingsCardTab id="section-connection-host">
          <SettingsRow row={ROWS.hostSignaling} disabled={hostBusy}>
            <Toggle on={host.running} onClick={() => void toggleHost(!host.running)} />
          </SettingsRow>

          {host.error && (
            <SettingsRow label="Couldn't start" hint="Nothing is hosting right now.">
              <span className="hint"><CircleAlert size={12} className="danger-mark" aria-hidden />{host.error}</span>
            </SettingsRow>
          )}

          {host.running && (
            <SettingsRow
              label="Share this address"
              hint={
                host.urls.length > 0
                  ? 'Share with peers on your local network. Internet connections require port forwarding.'
                  : 'No network address found. Connect to a network, or turn hosting off and on again.'
              }
            >
              {host.urls.length > 0 ? (
                <div className="mod-banlist">
                  {host.urls.map((url) => (
                    <div key={url} className="mod-row">
                      <span className="mod-row__label" title={url}>{url}</span>
                      <button className="seg-btn" onClick={() => copyUrl(url)}>
                        {copied === url ? 'Copied' : 'Copy'}
                      </button>
                      {activeSpaceName && (
                        <button
                          className="seg-btn"
                          onClick={() => onChangeActiveSpaceSignalingUrl(url)}
                          disabled={activeSpaceSignalingUrl === url}
                          title={`Point "${activeSpaceName}" at this signaling server`}
                        >
                          {activeSpaceSignalingUrl === url ? 'In use' : 'Use for this Space'}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              ) : null}
            </SettingsRow>
          )}

          {host.running && activeSpaceName && pinnedHere && (
            <SettingsRow
              label="While you're hosting"
              hint={`"${activeSpaceName}" is pointed here. ${hasDefault ? 'Stopping hosting switches it back to the default server and disconnects peers using yours.' : 'Stopping hosting disconnects it and peers using yours.'}`}
            />
          )}

          {host.running && (
            <SettingsRow
              label="Windows Firewall"
              hint="If peers cannot connect, verify that Chickadee is allowed through Windows Defender Firewall."
            />
          )}
        </SettingsCardTab>
      </SettingsTabsCard>
    </>
  );
}
