import { useState } from 'react';
import { normalizeEndpoint, signalingUrlError, withoutFingerprint, type BackupListWriter } from '@chickadee/shared';
import { SettingsRow } from '../settings/SettingsRow';

// Below MAX_SPACE_FALLBACKS, which leaves room for hosts' own addresses: each typed entry is a possible dead end in every member's walk.
const MANUAL_LIMIT = 4;

interface FallbackServerListProps {
  urls: string[];
  /** Live-sends to the signaling server; only called when `canEdit`. */
  onChange: (urls: string[]) => void;
  /** False for non-owners, who see the list read-only. */
  canEdit: boolean;
  /** False when the Space isn't currently connected: edits can't be broadcast. */
  isLive: boolean;
  /** Who writes the list; only the owner's is edited here. */
  writer: BackupListWriter;
  /** Connected to a server that is not the Space's own host: every member drops a list edited there, so it is shown read-only. */
  onBackup?: boolean;
}

/**
 * Editor for a Space's backup signaling servers.
 *
 * Order is meaningful: every member walks this list top-down, so the group only
 * converges on the same server if they all see the same order: hence the
 * explicit up/down controls rather than leaving it to insertion order.
 */
export function FallbackServerList({
  urls,
  onChange,
  canEdit,
  isLive,
  writer,
  onBackup = false,
}: FallbackServerListProps): React.JSX.Element {
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);

  const editable = canEdit && isLive && writer === 'owner' && !onBackup;
  const atCap = urls.length >= MANUAL_LIMIT;
  const canAdd = editable && !atCap;

  const addUrl = (): void => {
    const normalized = normalizeEndpoint(draft);
    if (!normalized) {
      setError(signalingUrlError(draft));
      return;
    }
    if (urls.includes(normalized)) {
      setError('That signaling server is already in the list.');
      return;
    }
    onChange([...urls, normalized]);
    setDraft('');
    setError(null);
  };

  const move = (index: number, delta: number): void => {
    const next = [...urls];
    const target = index + delta;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next);
  };

  return (
    <>
      {urls.map((url, i) => (
        <SettingsRow key={url} label={<span title={withoutFingerprint(url)}>{i + 1}. {withoutFingerprint(url)}</span>}>
          {editable && (
            <div style={{ display: 'flex', gap: 'var(--s-2)', alignItems: 'center' }}>
              <button className="seg-btn" disabled={i === 0} onClick={() => move(i, -1)}>
                Up
              </button>
              <button className="seg-btn" disabled={i === urls.length - 1} onClick={() => move(i, 1)}>
                Down
              </button>
              <button className="seg-btn" onClick={() => onChange(urls.filter((u) => u !== url))}>
                Remove
              </button>
            </div>
          )}
        </SettingsRow>
      ))}

      <SettingsRow
        label={urls.length === 0 ? 'No backup servers' : writer === 'here' ? 'Hosted here' : writer === 'hosts' ? 'Set by the backup hosts' : canAdd ? 'Add a backup server' : 'Backup servers'}
        hint={
          error ??
          (writer === 'here'
            ? 'Managed while this PC hosts the Space · these are its addresses.'
            : writer === 'hosts'
            ? "Each backup host's own addresses, in rank order."
            : !canEdit
            ? "Tried in order if this Space's server is unreachable. Only the Space Owner can change these."
            : !isLive
              ? "Connect to this Space to change its backup servers. They're shared through the signaling server itself, so they have to be set up in advance. To move right now, change where it lives above instead."
              : onBackup
                ? "Connected to a backup server. Change these once back on this Space's server."
                : atCap
                  ? `Tried in order if this Space's server is unreachable. Limit of ${MANUAL_LIMIT} reached.`
                  : "Tried in order if this Space's server is unreachable. Shared with everyone in the Space, so you all end up in the same place.")
        }
      >
        {canAdd && (
          <div style={{ display: 'flex', gap: 'var(--s-2)', alignItems: 'center' }}>
            <input
              className="input"
              aria-label="Backup signaling server"
              value={draft}
              placeholder="wss://backup.example.com"
              onChange={(e) => {
                setDraft(e.target.value);
                setError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addUrl();
                }
              }}
            />
            <button className="btn" onClick={addUrl} disabled={!draft.trim()}>
              Add
            </button>
          </div>
        )}
      </SettingsRow>
    </>
  );
}
