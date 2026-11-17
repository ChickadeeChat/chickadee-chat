import { useEffect, useState } from 'react';
import { Check, CircleAlert } from 'lucide-react';
import { ownAddressUrl, signalingUrlError, withoutFingerprint } from '@chickadee/shared';
import { SettingsRow } from './SettingsRow';
import { HostErrorRow, HostReachRow, SignalingStatusRow, movedHint } from './ConnectionStatusRows';
import { ToggleRow } from './ToggleRow';
import { SettingsCard, SettingsCardTab, SettingsTabsCard } from './SettingsCard';
import { useDraft } from '../../hooks/useDraft';
import { usePresence } from '../../hooks/usePresence';
import { useSetting } from '../../hooks/useSetting';
import { copyText } from '../../lib/clipboard';
import { refreshLocalHost, useLocalHost } from '../../lib/localHost';
import { openModal } from '../../lib/modals';
import { checkNetwork, useNatVerdict, type NatVerdict } from '../../lib/natCheck';
import { setSpaceServer } from '../../lib/spaces';
import { ROWS } from './settingsRows';

const NAT_LABEL: Record<NatVerdict, string> = {
  open: 'Open',
  strict: 'Strict',
  blocked: 'Blocked',
  'no-stun': 'No STUN servers',
};

const NAT_HINT: Partial<Record<NatVerdict, string>> = {
  open: 'Direct connections should work on this network.',
  strict: 'Calls with some people may fail. Another network usually helps.',
  blocked: 'Direct connections are blocked on this network. Try another network.',
};

// The config never changes at run time.
const hasDefault = !!window.chickadee?.signalingUrl;

export function ConnectionTab(): React.JSX.Element {
  const signalingStatus = usePresence((p) => p.status);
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
  const [moved, setMoved] = useState<string | null>(null);
  // '' = back to the app default. A connection param, so the reconnect is immediate.
  const moveActiveSpace = (server: string): void => {
    if (!activeSpaceId) return;
    setSpaceServer(activeSpaceId, server);
    setMoved(movedHint(server));
  };
  const override = useDraft(activeSpaceSignalingUrl, moveActiveSpace, {
    allowEmpty: true,
    validate: signalingUrlError,
  });
  const host = useLocalHost();
  const activeHosted = !!activeSpace?.hosted;
  const hostedNames = spaces.filter((space) => space.hosted).map((space) => space.name);
  const [hostPort, setHostPort] = useSetting('hostPort');
  const portDraft = useDraft(hostPort ? String(hostPort) : '', (text) => setHostPort(Number(text)), {
    validate: (text) => (/^\d+$/.test(text) && Number(text) >= 1024 && Number(text) <= 65_535 ? null : 'Enter a port from 1024 to 65535'),
  });
  const [hostAddress, setHostAddress] = useSetting('hostAddress');
  const addressDraft = useDraft(hostAddress, setHostAddress, {
    allowEmpty: true,
    validate: (text) => (!text.trim() || ownAddressUrl(text, 1) ? null : 'Enter an address, e.g. myhome.example.com or wss://chat.example.com'),
  });
  const [copied, setCopied] = useState<string | null>(null);
  // Also filled by a check the app ran itself, at report time or after a link could not connect.
  const natVerdict = useNatVerdict();
  const [natChecking, setNatChecking] = useState(false);
  const runNatCheck = (): void => {
    setNatChecking(true);
    void checkNetwork(window.chickadee?.iceServers ?? []).finally(() => setNatChecking(false));
  };

  // The server lives in the main process and outlives this modal, so its state is re-read on open.
  useEffect(() => void refreshLocalHost(), []);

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
        <SignalingStatusRow />

        <SettingsRow row={ROWS.backupSignalingServers}>
          <span className="hint">
            {spaceFallbackCount > 0 ? `${spaceFallbackCount} configured` : 'None configured'}
          </span>
          {activeSpace && (
            <button className="seg-btn" onClick={() => openModal({ kind: 'spaceSettings', spaceId: activeSpace.id, tab: 'connection' })}>
              Open Space Settings
            </button>
          )}
        </SettingsRow>

        {sourceUrl && (
          <SettingsRow label="Server source" hint="The code this signaling server runs.">
            <a href={sourceUrl} target="_blank" rel="noreferrer">
              {sourceUrl.replace(/^https?:\/\//, '').replace(/\/$/, '')}
            </a>
          </SettingsRow>
        )}

        <SettingsRow row={ROWS.networkCheck} hint={natVerdict && NAT_HINT[natVerdict]}>
          {natVerdict && !natChecking && (
            <span className="hint">
              {natVerdict === 'open' ? <Check size={12} className="ok-mark" aria-hidden /> : <CircleAlert size={12} className="danger-mark" aria-hidden />}
              {NAT_LABEL[natVerdict]}
            </span>
          )}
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
              moved ??
              (!activeSpaceName
                ? 'Join a Space first to change which signaling server it uses.'
                : activeHosted
                  ? `"${activeSpaceName}" is hosted on this PC. Enter a server to move it there.`
                  : // A signaling server that stops responding (the person hosting it
                  // quit, or a temporary one was taken down) leaves the Space stuck
                  // pointing at nothing, with no obvious way back. Say the way back.
                  activeSpaceSignalingUrl && signalingStatus === 'error'
                  ? `"${activeSpaceName}" cannot reach this server.`
                  : activeSpaceSignalingUrl
                    ? `"${activeSpaceName}" uses a custom server.${hasDefault ? ' Clear it to use the community server.' : ''}`
                    : `Set an alternate signaling server for "${activeSpaceName}". All members must use the same server to connect.`
              )
            }
          >
            <input
              className="input"
              {...override.inputProps}
              placeholder={hasDefault ? 'Community server' : 'Signaling server address'}
              disabled={!activeSpaceName}
            />
            {hasDefault && activeSpaceSignalingUrl && signalingStatus === 'error' && (
              <button className="seg-btn" onClick={() => moveActiveSpace('')}>
                Use the community server
              </button>
            )}
          </SettingsRow>
        </SettingsCardTab>

        <SettingsCardTab id="section-connection-host">
          <SettingsRow row={ROWS.hostSignaling} hint={moved}>
            <span className="hint">{hostedNames.join(', ') || 'None'}</span>
            {activeSpace && !activeHosted && (
              <button className="seg-btn" onClick={() => moveActiveSpace('here')}>
                Host this Space here
              </button>
            )}
            {activeHosted && hasDefault && (
              <button className="seg-btn" onClick={() => moveActiveSpace('')}>
                Use the community server
              </button>
            )}
          </SettingsRow>

          <HostErrorRow />

          <SettingsRow row={ROWS.hostPort} hint={portDraft.error ?? undefined}>
            <input className="input" {...portDraft.inputProps} placeholder="Automatic" inputMode="numeric" />
          </SettingsRow>

          <ToggleRow row={ROWS.hostPortMapping} />

          <SettingsRow row={ROWS.hostAddress} hint={addressDraft.error ?? undefined}>
            <input className="input" {...addressDraft.inputProps} placeholder="myhome.example.com" />
          </SettingsRow>

          <HostReachRow />

          {host.running && host.ipv6 && (
            <SettingsRow label="IPv6">
              <span className="hint">Open</span>
            </SettingsRow>
          )}

          {host.running && (
            <SettingsRow
              label="Addresses"
              hint={
                host.urls.length > 0
                  ? 'Invite codes carry these, in this order · share the code'
                  : 'No network address found. Connect to a network.'
              }
            >
              {host.urls.length > 0 ? (
                <div className="mod-banlist">
                  {host.urls.map((url) => (
                    <div key={url} className="mod-row">
                      <span className="mod-row__label" title={withoutFingerprint(url)}>{withoutFingerprint(url)}</span>
                      <button className="seg-btn" onClick={() => copyUrl(url)}>
                        {copied === url ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                  ))}
                </div>
              ) : null}
            </SettingsRow>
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
