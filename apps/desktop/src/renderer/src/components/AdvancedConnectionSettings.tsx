import { ChevronDown, ChevronRight } from 'lucide-react';

interface ServerFieldsProps {
  customSignalingUrl: string;
  setCustomSignalingUrl: (url: string) => void;
  joinSecret: string;
  setJoinSecret: (secret: string) => void;
  onEnterKeyDown?: () => void;
  /** Before the self-hosting link under the address field. */
  hint?: string;
}

interface AdvancedConnectionSettingsProps extends Omit<ServerFieldsProps, 'hint'> {
  advancedOpen: boolean;
  setAdvancedOpen: (open: boolean) => void;
}

/** The signaling server address and join secret: Create's Custom choice shows them, Join keeps them under Advanced. */
export function ServerFields({
  customSignalingUrl,
  setCustomSignalingUrl,
  joinSecret,
  setJoinSecret,
  onEnterKeyDown,
  hint,
}: ServerFieldsProps): React.JSX.Element {
  return (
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
          {hint && <>{hint}<br /></>}
          <a
            href="https://github.com/ChickadeeChat/chickadee-chat/blob/main/docs/self-hosting-signaling-server.md"
            target="_blank"
            rel="noreferrer"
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
  );
}

export function AdvancedConnectionSettings({
  advancedOpen,
  setAdvancedOpen,
  ...fields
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
        {advancedOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        {advancedOpen ? 'Hide' : 'Show'} Advanced Connection Settings
      </button>
      {advancedOpen && <ServerFields {...fields} hint="Leave blank unless you were given a server address." />}
    </div>
  );
}
