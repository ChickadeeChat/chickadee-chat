interface AdvancedConnectionSettingsProps {
  customSignalingUrl: string;
  setCustomSignalingUrl: (url: string) => void;
  joinSecret: string;
  setJoinSecret: (secret: string) => void;
  advancedOpen: boolean;
  setAdvancedOpen: (open: boolean) => void;
  onEnterKeyDown?: () => void;
}

export function AdvancedConnectionSettings({
  customSignalingUrl,
  setCustomSignalingUrl,
  joinSecret,
  setJoinSecret,
  advancedOpen,
  setAdvancedOpen,
  onEnterKeyDown,
}: AdvancedConnectionSettingsProps): React.JSX.Element {
  return (
    <div style={{ marginTop: 'var(--s-3)' }}>
      <button
        type="button"
        style={{
          background: 'transparent',
          border: 'none',
          color: 'var(--dim)',
          textAlign: 'left',
          padding: '0',
          fontSize: 'var(--fs-1)',
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          gap: 'var(--s-1)',
          cursor: 'pointer',
        }}
        onClick={() => setAdvancedOpen(!advancedOpen)}
      >
        {advancedOpen ? '▼ Hide' : '► Show'} Advanced Connection Settings
      </button>
      {advancedOpen && (
        <div
          style={{
            marginTop: 'var(--s-2)',
            padding: 'var(--s-2) var(--s-3)',
            background: 'var(--veil-1)',
            borderRadius: 'var(--r-2)',
            display: 'flex',
            flexDirection: 'column',
            gap: 'var(--s-2)',
          }}
        >
          <div className="field" style={{ gap: 'var(--s-1)' }}>
            <label className="field-label" style={{ textAlign: 'left' }}>
              Signaling Server URL
            </label>
            <input
              className="input"
              value={customSignalingUrl}
              onChange={(e) => setCustomSignalingUrl(e.target.value)}
              placeholder="e.g. wss://chickadee.example.com"
              onKeyDown={(e) => {
                if (e.key === 'Enter' && onEnterKeyDown) onEnterKeyDown();
              }}
            />
            <span className="hint" style={{ opacity: 0.85 }}>
              {window.chickadee?.signalingUrl ? 'Leave blank to use the default public signaling server. ' : ''}
              Anyone in the Space can change this, and it applies immediately without needing a working signaling
              server. Use this to move everyone somewhere else if the current server is down.{' '}
              <a
                href="https://github.com/AshesX/chickadee-chat/blob/main/docs/self-hosting-signaling-server.md"
                target="_blank"
                rel="noreferrer"
                style={{ color: 'var(--accent-ink)' }}
              >
                How to host your own server
              </a>
            </span>
          </div>
          <div className="field" style={{ gap: 'var(--s-1)' }}>
            <label className="field-label" style={{ textAlign: 'left' }}>
              Join Secret / Password
            </label>
            <input
              className="input"
              type="password"
              value={joinSecret}
              onChange={(e) => setJoinSecret(e.target.value)}
              placeholder="Leave blank for public servers"
              onKeyDown={(e) => {
                if (e.key === 'Enter' && onEnterKeyDown) onEnterKeyDown();
              }}
            />
            <span className="hint" style={{ opacity: 0.85 }}>
              Only needed if whoever runs this signaling server set one.
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
