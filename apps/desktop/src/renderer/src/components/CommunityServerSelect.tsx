import { CircleAlert } from 'lucide-react';
import { endpointLabel, type CommunityServer } from '@chickadee/shared';
import { loadCommunityServers } from '../lib/communityServers';
import { CustomSelect } from './CustomSelect';

interface CommunityServerSelectProps {
  servers: CommunityServer[] | null | undefined;
  value: string;
  onChange: (url: string) => void;
  className?: string;
}

export function CommunityServerSelect({ servers, value, onChange, className }: CommunityServerSelectProps): React.JSX.Element {
  if (servers === undefined) return <p className="hint">Loading servers…</p>;
  if (servers === null) {
    return (
      <>
        <p className="hint">
          <CircleAlert size={12} className="danger-mark" aria-hidden />Couldn't load the list
        </p>
        <button className="seg-btn" onClick={loadCommunityServers}>
          Retry
        </button>
      </>
    );
  }
  if (!servers.length) return <p className="hint">No servers listed yet</p>;
  return (
    <CustomSelect
      value={value}
      onChange={onChange}
      className={className}
      options={[{ value: '', label: 'Pick a server' }, ...servers.map((s) => ({ value: s.url, label: s.name, detail: endpointLabel(s.url) }))]}
    />
  );
}
