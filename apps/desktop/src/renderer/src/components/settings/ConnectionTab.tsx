import { useCallback, useEffect, useState } from 'react';
import { endpointLabel, normalizeEndpoint } from '@chickadee/shared';
import { SettingsDisclosure } from './SettingsDisclosure';
import { SettingsRow } from './SettingsRow';
import { SettingsSection } from './SettingsSection';
import { ToggleRow } from './ToggleRow';
import { usePresence } from '../../hooks/usePresence';
import { useSetting } from '../../hooks/useSetting';
import { copyText } from '../../lib/clipboard';
import { patchSpace } from '../../lib/spaceRecord';
import { ROWS } from './settingsRows';

interface HostStatus {
  running: boolean;
  port: number | null;
  urls: string[];
  error: string | null;
}

const HOST_IDLE: HostStatus = { running: false, port: null, urls: [], error: null };

interface ConnectionTabProps {
  /** Section settings search is jumping to, so a collapsed disclosure can open itself. */
  openSectionId: string | null;
}

/** Section ids that live inside the Advanced disclosure below. */
const ADVANCED_SECTIONS = ['section-connection-override', 'section-connection-host'] as const;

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

export function ConnectionTab({ openSectionId }: ConnectionTabProps): React.JSX.Element {
  const signalingStatus = usePresence((p) => p.status);
  // '' before the first attempt.
  const signalingEndpoint = usePresence((p) => p.endpoint);
  // Connected to something other than the first-choice endpoint.
  const signalingUsingFallback = usePresence((p) => p.usingFallback);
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
  const [override, setOverride] = useState(activeSpaceSignalingUrl);
  const [overrideError, setOverrideError] = useState<string | null>(null);
  const [host, setHost] = useState<HostStatus>(HOST_IDLE);
  const [hostBusy, setHostBusy] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);

  // Re-seed the draft when the underlying value changes elsewhere — switching
  // Space, or editing the same field in Space Settings. Without this the box
  // would keep showing a stale Space's server.
  useEffect(() => {
    setOverride(activeSpaceSignalingUrl);
    setOverrideError(null);
  }, [activeSpaceSignalingUrl]);

  // The server lives in the main process and outlives this modal, so its state
  // is read on open rather than assumed — reopening Settings, or a reload,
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

  const toggleHost = useCallback(
    async (on: boolean): Promise<void> => {
      const bridge = window.chickadee?.localSignaling;
      if (!bridge) return;
      setHostBusy(true);
      try {
        setHost(on ? await bridge.start() : await bridge.stop());
      } finally {
        setHostBusy(false);
      }
    },
    [],
  );

  const applyOverride = (): void => {
    const trimmed = override.trim();
    // '' is meaningful here (back to the app default), so only a non-empty
    // value has to parse.
    if (trimmed && !normalizeEndpoint(trimmed)) {
      setOverrideError('Enter a WebSocket address, e.g. ws://192.168.1.50:8080');
      return;
    }
    setOverrideError(null);
    onChangeActiveSpaceSignalingUrl(trimmed);
  };

  const applyHostedUrl = (url: string): void => {
    setOverride(url);
    setOverrideError(null);
    onChangeActiveSpaceSignalingUrl(url);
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
      <SettingsSection id="section-connection-status" />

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

      {/* Everything that CHANGES the connection is folded away: these are
          recovery tools, not day-to-day settings. Status above stays open,
          since it only reports state. */}
      <hr className="settings-divider" />

      <SettingsDisclosure
        label="Advanced Connection Settings"
        sectionIds={ADVANCED_SECTIONS}
        openSectionId={openSectionId}
      >
        <SettingsSection id="section-connection-override" />

        <SettingsRow
          row={ROWS.spaceSignalingServer}
          hint={
            overrideError ??
            (!activeSpaceName
              ? 'Join a Space first to change which signaling server it uses.'
              : // A signaling server that stops responding (the person hosting it
                // quit, or a temporary one was taken down) leaves the Space stuck
                // pointing at nothing, with no obvious way back. Say the way back.
                activeSpaceSignalingUrl && signalingStatus === 'error'
                ? `"${activeSpaceName}" cannot reach this server. Clear and save to restore the default.`
                : activeSpaceSignalingUrl
                  ? `"${activeSpaceName}" uses a custom server. Clear and save to restore the default.`
                  : `Set an alternate signaling server for "${activeSpaceName}". All members must use the same server to connect.`
            )
          }
        >
          <div style={{ display: 'flex', gap: 'var(--s-2)', alignItems: 'center' }}>
            <input
              className="input"
              value={override}
              placeholder="Default signaling server"
              disabled={!activeSpaceName}
              onChange={(e) => {
                setOverride(e.target.value);
                setOverrideError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') applyOverride();
              }}
            />
            <button
              className="btn"
              onClick={applyOverride}
              disabled={!activeSpaceName || override.trim() === activeSpaceSignalingUrl}
            >
              Save
            </button>
          </div>
        </SettingsRow>

        <hr className="settings-divider" />

        <SettingsSection id="section-connection-host" />

        <ToggleRow
          row={ROWS.hostSignaling}
          value={host.running}
          onChange={(on) => void toggleHost(on)}
          disabled={hostBusy}
        />

        {host.error && (
          <SettingsRow label="Couldn't start" hint="Nothing is hosting right now.">
            <span className="hint" style={{ color: 'var(--danger-fg)' }}>{host.error}</span>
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
                        onClick={() => applyHostedUrl(url)}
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

        {host.running && activeSpaceName && activeSpaceSignalingUrl !== '' && host.urls.includes(activeSpaceSignalingUrl) && (
          <SettingsRow
            label="While you're hosting"
            hint={`"${activeSpaceName}" is pointed here. Stopping hosting will disconnect connected peers.`}
          />
        )}

        {host.running && (
          <SettingsRow
            label="Windows Firewall"
            hint="If peers cannot connect, verify that Chickadee is allowed through Windows Defender Firewall."
          />
        )}
      </SettingsDisclosure>
    </>
  );
}
