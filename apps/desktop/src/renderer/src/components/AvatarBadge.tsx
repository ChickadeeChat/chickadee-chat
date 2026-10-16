import type { PresenceStatus } from '@chickadee/shared';
import { Avatar } from './Avatar';

/**
 * Avatar (image or initial fallback) with a presence dot in the corner — the
 * identical block previously inlined in the bar profile and `FriendRow`.
 */
export function AvatarBadge({
  avatarUrl,
  name,
  color,
  status,
  size,
}: {
  avatarUrl: string | null | undefined;
  name: string;
  color: string;
  status: PresenceStatus | 'offline';
  size?: 'sm' | 'md' | 'lg';
}): React.JSX.Element {
  return (
    <div className={`friend-row__avatar-wrap friend-row__avatar-wrap--${status}`}>
      <Avatar name={name} color={color} avatarUrl={avatarUrl} size={size} alt={name} />
      <span className={`presence-dot presence-dot--${status}`} />
    </div>
  );
}
