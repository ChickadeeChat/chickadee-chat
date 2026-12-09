import { useEffect, useState } from 'react';
import { Check, CircleAlert } from 'lucide-react';
import { endpointLabel, isPrimaryHost, ownAddressUrl, servesSpace, withoutFingerprint, type SpaceInfo } from '@chickadee/shared';
import { SettingsRow } from './SettingsRow';
import { HostErrorRow, HostReachRow, SignalingStatusRow } from './ConnectionStatusRows';
import { ToggleRow } from './ToggleRow';
import { SettingsCard } from './SettingsCard';
import { useWhereItLives } from '../../lib/communityServers';
import { useDraft } from '../../hooks/useDraft';
import { usePresence } from '../../hooks/usePresence';
import { useSetting } from '../../hooks/useSetting';
import { copyText } from '../../lib/clipboard';
import { refreshLocalHost, useLocalHost } from '../../lib/localHost';
import { openModal } from '../../lib/modals';
import { WHERE_LABEL } from '../../lib/spaces';
import { checkNetwork, useNatVerdict, type NatVerdict } from '../../lib/natCheck';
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

export function ConnectionTab(): React.JSX.Element {
  // '' when the connected server sent none.
  const sourceUrl = usePresence((p) => p.sourceUrl);
  const [spaces] = useSetting('spaces');
  const [activeSpaceId] = useSetting('activeSpaceId');
  const activeSpace = spaces.find((space) => space.id === activeSpaceId);
  const where = useWhereItLives(activeSpace);
  const addr = activeSpace?.customSignalingUrl;
  const backupCount = activeSpace?.fallbackSignalingUrls?.length ?? 0;
  const host = useLocalHost();
  const [userId] = useSetting('userId');
  const [hostTls] = useSetting('hostTls');
  const served = (space: SpaceInfo): string => (isPrimaryHost(space.ledger, !!space.hosted, userId, hostTls.fp) ? space.name : `${space.name} (backup)`);
  const hostedNames = spaces.filter((space) => servesSpace(space, userId, hostTls.fp)).map(served);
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
      <SettingsCard id="section-connection-status" wide>
        <SignalingStatusRow />

        {activeSpace && (
          <SettingsRow
            row={ROWS.spaceWhere}
            hint={`${backupCount || 'No'} backup server${backupCount === 1 ? '' : 's'} · set in Space Settings`}
          >
            <span className="hint">
              {where === undefined
                ? endpointLabel(addr ?? '')
                : where !== 'here' && addr
                  ? `${WHERE_LABEL[where]} · ${endpointLabel(addr)}`
                  : WHERE_LABEL[where]}
            </span>
            <button className="seg-btn" onClick={() => openModal({ kind: 'spaceSettings', spaceId: activeSpace.id, tab: 'connection' })}>
              Open Space Settings
            </button>
          </SettingsRow>
        )}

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

        <ToggleRow row={ROWS.weakLinkWarnings} />
      </SettingsCard>

      <SettingsCard id="section-connection-host" wide>
        <SettingsRow row={ROWS.hostSignaling}>
          <span className="hint">{hostedNames.join(', ') || 'None'}</span>
        </SettingsRow>

        <ToggleRow row={ROWS.hostOnly} />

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
      </SettingsCard>
    </>
  );
}
