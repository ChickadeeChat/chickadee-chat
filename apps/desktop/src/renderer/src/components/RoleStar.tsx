import { Crown } from 'lucide-react';

interface RoleStarProps {
  /** 'owner' = permanent Space Owner (gold), 'moderator' = temporary room mod (silver). */
  role: 'owner' | 'moderator';
}

/**
 * The authority badge shown beside a user's name: a golden crown for the Space
 * Owner, a silver crown for the current room's temporary moderator. Purely
 * presentational — authority is enforced server-side.
 */
export function RoleStar({ role }: RoleStarProps): React.JSX.Element {
  const owner = role === 'owner';
  return (
    <span
      className={`role-star ${owner ? 'role-star--owner' : 'role-star--mod'}`}
      title={owner ? 'Space Owner' : 'Room Moderator'}
      aria-label={owner ? 'Space Owner' : 'Room Moderator'}
    >
      <Crown size={11} strokeWidth={2.5} fill="currentColor" />
    </span>
  );
}
