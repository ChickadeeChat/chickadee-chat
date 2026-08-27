import { useCallback, useEffect, useState } from 'react';
import { endpointLabel, normalizeEndpoint } from '@chickadee/shared';
import { SettingsDisclosure } from './SettingsDisclosure';
import { SettingsRow } from './SettingsRow';
import { SettingsSection } from './SettingsSection';
import { ToggleRow } from './ToggleRow';
import type { SettingsModalProps } from './types';

interface HostStatus {
  running: boolean;
  port: number | null;
  urls: string[];
  error: string | null;
}

const HOST_IDLE: HostStatus = { running: false, port: null, urls: [], error: null };

type ConnectionTabProps = Pick<
  SettingsModalProps,
  | 'signalingStatus'
  | 'signalingEndpoint'
  | 'signalingUsingFallback'
  | 'spaceFallbackCount'
  | 'activeSpaceName'
  | 'activeSpaceSignalingUrl'
  | 'onChangeActiveSpaceSignalingUrl'
> & {
  /** Section settings search is jumping to, so a collapsed disclosure can open itself. */
  openSectionId: string | null;
};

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

export function ConnectionTab({
  signalingStatus,
  signalingEndpoint,
  signalingUsingFallback,
  spaceFallbackCount,
  activeSpaceName,
  activeSpaceSignalingUrl,
  onChangeActiveSpaceSignalingUrl,
  openSectionId,
}: ConnectionTabProps): React.JSX.Element {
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
    void navigator.clipboard?.writeText(url).then(() => {
      setCopied(url);
      window.setTimeout(() => setCopied((c) => (c === url ? null : c)), 1500);
    });
  };

  return (
    <>
      {/* Read-only state first, then the controls that change it. The current
          signaling server and its backups are one picture, so they sit together
          under Status rather than being separated by the actions. */}
      <SettingsSection id="section-connection-status" title="Status" />

      <SettingsRow
        label="Signaling server"
        hint={
          signalingUsingFallback
            ? "You're on a backup signaling server. People still on the main one won't see you, and rooms may look empty."
            : activeSpaceSignalingUrl
              ? 'This Space uses a signaling server you set, not the default one. The signaling server is only used to find each other - calls, video and files always flow directly between you.'
              : 'Only used to find each other - calls, video and files always flow directly between you.'
        }
      >
        <span className="hint" style={signalingUsingFallback ? { color: 'var(--accent-ink)' } : undefined}>
          {statusText(signalingStatus, signalingEndpoint)}
        </span>
      </SettingsRow>

      <SettingsRow
        label="Backup signaling servers"
        hint={
          spaceFallbackCount > 0
            ? "Tried automatically if the one above can't be reached. Set for the whole Space, so everyone ends up in the same place. The Space Owner edits them in the Space's settings."
            : "None set for this Space. These have to be arranged in advance - they're shared through the signaling server itself, so they can't be added once it's already down. To recover right now, set a different signaling server under Advanced Connection Settings."
        }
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
        <SettingsSection id="section-connection-override" title="Use a different signaling server" />

        <SettingsRow
          // Deliberately NOT "Signaling server for {name}": this is a per-Space
          // setting, so the Space has to be identified, but a bare name in the
          // label reads as an acronym rather than as the Space's name. The label
          // stays stable and the name goes into the hint, where a sentence gives
          // it context.
          label="Signaling server for this Space"
          hint={
            overrideError ??
            (!activeSpaceName
              ? 'Join a Space first to change which signaling server it uses.'
              : // A signaling server that stops responding (the person hosting it
                // quit, or a temporary one was taken down) leaves the Space stuck
                // pointing at nothing, with no obvious way back. Say the way back.
                activeSpaceSignalingUrl && signalingStatus === 'error'
                ? `"${activeSpaceName}" is pointed at a signaling server that isn't responding. Clear the box and save to go back to the default one.`
                : activeSpaceSignalingUrl
                  ? `"${activeSpaceName}" uses this signaling server instead of the default one. Everyone in the Space needs the same one set. Clear it to go back to the default.`
                  : `"${activeSpaceName}" uses the default signaling server. Enter another one - a friend hosting one, or a temporary one you've been given - to move just this Space to it. Applies as soon as you save, and works even when nothing is reachable. Everyone in the Space needs to set the same one.`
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

        <SettingsSection id="section-connection-host" title="Host a signaling server" />

        <ToggleRow
          label="Host a signaling server on this PC"
          hint="Runs one on this machine so your group has somewhere to meet when the usual signaling server is down. It only brokers the handshake - calls still go directly between you."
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
                ? 'Send this to the others so they can set it as their signaling server too. Works for people on your network; over the internet it needs a port forward on your router.'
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
            hint={`"${activeSpaceName}" is pointed at this PC. If you turn hosting off, everyone pointed here loses the Space until they change signaling server again - so tell them before you stop.`}
          />
        )}

        {host.running && (
          <SettingsRow
            label="Windows Firewall"
            hint="The first time you host, Windows asks whether to allow Chickadee on your network. If nobody can connect, that prompt was probably dismissed - re-allow it in Windows Defender Firewall settings."
          />
        )}
      </SettingsDisclosure>
    </>
  );
}
