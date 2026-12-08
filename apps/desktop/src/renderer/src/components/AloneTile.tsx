import { Check, UserPlus } from 'lucide-react';
import type { SpaceInfo, SpaceRoom } from '@chickadee/shared';
import type { SpaceUser } from '../hooks/useSpacePresence';
import { useCopiedFlash } from '../hooks/useCopiedFlash';
import { useCurrentRoom } from '../hooks/useCurrentRoom';
import { clickRoom } from '../lib/currentRoom';
import { copyInviteCode } from '../lib/spaceKey';
import { showToast } from '../lib/toasts';
import { Avatar } from './Avatar';
import { RoomIcon } from './RoomIcon';

const MAX_ROOMS = 3;
const MAX_AVATARS = 3;

/** The next person's place while we are alone in the room: the rooms others are in, and the invite code. */
export function AloneTile({
  space,
  userId,
  rooms,
  users,
}: {
  space: SpaceInfo;
  userId: string;
  rooms: SpaceRoom[];
  /** Everyone else in the Space. */
  users: SpaceUser[];
}): React.JSX.Element {
  const { copied, flash } = useCopiedFlash();
  const roomId = useCurrentRoom();
  const elsewhere = rooms
    .filter((r) => r.id !== roomId)
    .map((room) => ({ room, here: users.filter((u) => u.roomId === room.id && u.status !== 'offline') }))
    .filter(({ here }) => here.length > 0)
    .slice(0, MAX_ROOMS);

  const join = (id: string): void => {
    const refused = clickRoom(id);
    if (refused) showToast(refused === 'room-full' ? 'That room is full.' : 'That room is locked.');
  };

  return (
    <li className="tile bento-tile alone-tile">
      <p className="alone-tile__title">Waiting for others</p>
      {elsewhere.length > 0 && (
        <div className="alone-tile__rooms">
          {elsewhere.map(({ room, here }) => (
            <button
              key={room.id}
              type="button"
              className="btn btn--secondary btn--compact alone-tile__room"
              onClick={() => join(room.id)}
              title={`Join ${room.label}`}
            >
              <RoomIcon name={room.icon} size={16} />
              <span className="alone-tile__room-name">{room.label}</span>
              <span className="alone-tile__avatars">
                {here.slice(0, MAX_AVATARS).map((u) => (
                  <Avatar key={u.id} name={u.name} color={u.color} avatarUrl={u.avatarUrl} size="sm" alt={u.name} />
                ))}
                {here.length > MAX_AVATARS && <span className="alone-tile__more">+{here.length - MAX_AVATARS}</span>}
              </span>
            </button>
          ))}
        </div>
      )}
      {!space.locked && (
        <button
          type="button"
          className="btn btn--secondary alone-tile__invite"
          title="Copy invite code"
          onClick={() => void flash(copyInviteCode(space, userId))}
        >
          {copied ? <Check size={14} /> : <UserPlus size={14} />}
          {copied ? 'Copied' : 'Invite'}
        </button>
      )}
    </li>
  );
}
