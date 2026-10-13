import { contrastInk } from '../lib/userColors';

/**
 * Avatar (image or initial fallback) with a presence dot in the corner — the
 * identical block previously inlined in the bar profile and `FriendRow`.
 */
export function AvatarBadge({
  avatarUrl,
  name,
  initial,
  color,
  status,
  size,
}: {
  avatarUrl: string | null | undefined;
  name: string;
  initial: string;
  color: string;
  status: 'online' | 'away' | 'dnd' | 'offline';
  size?: 'sm' | 'md' | 'lg';
}): React.JSX.Element {
  return (
    <div className="friend-row__avatar-wrap">
      <div className={`avatar${size ? ` avatar--${size}` : ''}`} style={avatarUrl ? undefined : { background: color, color: contrastInk(color) }}>
        {avatarUrl ? <img src={avatarUrl} alt={name} /> : initial}
      </div>
      <span className={`presence-dot presence-dot--${status}`} />
    </div>
  );
}
