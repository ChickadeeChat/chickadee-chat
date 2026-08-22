import { useState } from 'react';
import { MAX_SPACE_FALLBACKS, normalizeEndpoint } from '@chickadee/shared';

interface FallbackServerListProps {
  urls: string[];
  /** Live-sends to the signaling server; only called when `canEdit`. */
  onChange: (urls: string[]) => void;
  /** False for non-owners, who see the list read-only. */
  canEdit: boolean;
  /** False when the Space isn't currently connected — edits can't be broadcast. */
  isLive: boolean;
}

/**
 * Editor for a Space's backup signaling servers.
 *
 * Order is meaningful: every member walks this list top-down, so the group only
 * converges on the same server if they all see the same order — hence the
 * explicit up/down controls rather than leaving it to insertion order.
 */
export function FallbackServerList({
  urls,
  onChange,
  canEdit,
  isLive,
}: FallbackServerListProps): React.JSX.Element {
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);

  const editable = canEdit && isLive;
  const atCap = urls.length >= MAX_SPACE_FALLBACKS;

  const addUrl = (): void => {
    const normalized = normalizeEndpoint(draft);
    if (!normalized) {
      setError('Enter a WebSocket address, e.g. ws://192.168.1.50:8080 or wss://example.com');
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
    <div className="field" style={{ gap: 'var(--s-1)' }}>
      <label className="field-label" style={{ textAlign: 'left' }}>
        Backup Signaling Servers
      </label>

      {urls.length > 0 && (
        <div className="mod-banlist">
          {urls.map((url, i) => (
            <div key={url} className="mod-row">
              <span className="mod-row__label" title={url}>
                {i + 1}. {url}
              </span>
              {editable && (
                <>
                  <button className="seg-btn" disabled={i === 0} onClick={() => move(i, -1)}>
                    Up
                  </button>
                  <button
                    className="seg-btn"
                    disabled={i === urls.length - 1}
                    onClick={() => move(i, 1)}
                  >
                    Down
                  </button>
                  <button className="seg-btn" onClick={() => onChange(urls.filter((u) => u !== url))}>
                    Remove
                  </button>
                </>
              )}
            </div>
          ))}
        </div>
      )}

      {editable && !atCap && (
        <div style={{ display: 'flex', gap: 'var(--s-2)', alignItems: 'center' }}>
          <input
            className="input"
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

      <span className="hint" style={{ fontSize: 'var(--fs-0)', opacity: 0.85 }}>
        {error ??
          (!canEdit
            ? 'Tried in order if the signaling server above is unreachable. Only the Space Owner can change these.'
            : !isLive
              ? "Connect to this Space to change its backup signaling servers — they're shared through the signaling server itself, so they have to be set up in advance. To move everyone right now, change the signaling server above instead."
              : atCap
                ? `Tried in order if the signaling server above is unreachable. Limit of ${MAX_SPACE_FALLBACKS} reached.`
                : 'Tried in order if the signaling server above is unreachable. Shared with everyone in the Space, so you all end up in the same place.')}
      </span>
    </div>
  );
}
