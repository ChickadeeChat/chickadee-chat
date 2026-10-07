import { useState } from 'react';
import { VolumeX, Lock, Settings } from 'lucide-react';
import { roomCapacity, type Room } from '@chickadee/shared';
import type { RoomRefusal } from '../../lib/currentRoom';
import type { SpaceUser } from '../../hooks/useSpacePresence';
import { usePresence } from '../../hooks/usePresence';
import { useTransmitting } from '../../hooks/useTransmitting';
import { RoomIcon } from '../RoomIcon';
import { contextMenuAnchor } from '../ContextMenu';
import { ROOM_FEATURE_INFO } from '../../lib/roomFeatures';

interface RoomRowProps {
  room: Room;
  currentRoomId: string | null;
  users: SpaceUser[];
  selfName: string;
  selfInitial: string;
  selfColor: string;
  selfStatus: 'online' | 'idle' | 'dnd';
  selfAvatarUrl?: string | null;
  mutedUserIds: Set<string>;
  onTogglePeerMute: (userId: string) => void;
  /** The user menu, from an avatar: clicking one already mutes, so right-click is where people look for the rest. */
  onUserContextMenu?: (userId: string, name: string, x: number, y: number) => void;
  onSelectRoom: (id: string) => RoomRefusal | undefined;
  onContextMenu: (room: Room, x: number, y: number) => void;
  onRoomSettings: (roomId: string) => void;
  /** Whether this room is currently locked to new entrants (moderation). */
  locked?: boolean;
  /** The mini rail: an icon tile, its name and count in the tooltip. */
  mini?: boolean;
  onDragStart?: (id: string, e: React.PointerEvent) => void;
  dragging?: boolean;
  dropEdge?: 'before' | 'after' | null;
}

export function RoomRow({
  room: r,
  currentRoomId,
  users,
  selfName,
  selfInitial,
  selfColor,
  selfStatus,
  selfAvatarUrl,
  mutedUserIds,
  onTogglePeerMute,
  onUserContextMenu,
  onSelectRoom,
  onContextMenu,
  onRoomSettings,
  locked = false,
  mini = false,
  onDragStart,
  dragging = false,
  dropEdge = null,
}: RoomRowProps): React.JSX.Element {
  const active = r.id === currentRoomId;
  // Cleared when the flash ends, so a lock icon that mounts later can't replay it.
  const [refused, setRefused] = useState<RoomRefusal | null>(null);

  const roomUsers = users.filter((u) => u.roomId === r.id);
  if (active) {
    roomUsers.unshift({
      id: 'self',
      name: selfName,
      initial: selfInitial,
      color: selfColor,
      status: selfStatus,
      where: '',
      roomId: r.id,
      avatarUrl: selfAvatarUrl || undefined,
      // This row renders avatars only, never a status line — but SpaceUser
      // requires both halves, so keep the synthetic self entry complete.
      statusEmoji: '',
      statusText: '',
    });
  }

  const cap = roomCapacity(r);
  const occupancy = roomUsers.length;
  const full = occupancy >= cap;

  return (
    <div
      key={r.id}
      data-room-id={r.id}
      className={`room-row${active ? ' room-row--active' : ''}${dragging ? ' room-row--dragging' : ''}${dropEdge ? ` room-row--drop-${dropEdge}` : ''}`}
    >
      <button
        className="room-row__main"
        title={mini ? `${r.label} (${occupancy}/${cap})${locked ? ', locked' : ''}` : undefined}
        aria-label={mini ? r.label : undefined}
        onPointerDown={onDragStart && ((e) => onDragStart(r.id, e))}
        onClick={() => setRefused(onSelectRoom(r.id) ?? null)}
        onAnimationEnd={() => setRefused(null)}
        onContextMenu={(e) => {
          e.preventDefault();
          const p = contextMenuAnchor(e);
          onContextMenu(r, p.x, p.y);
        }}
      >
        <span className="room-row__icon"><RoomIcon name={r.icon} size={24} /></span>
        <span className="room-row__name">{r.label}</span>
        {!mini && r.featuresOff && (
          <span className="room-row__off" title={r.featuresOff.map((f) => `${ROOM_FEATURE_INFO[f].label} off`).join(', ')}>
            {r.featuresOff.map((f) => {
              const Icon = ROOM_FEATURE_INFO[f].offIcon;
              return <Icon key={f} size={12} />;
            })}
          </span>
        )}
        {locked && (
          <Lock
            size={12}
            className={`room-row__lock${refused === 'room-locked' ? ' room-row__refused' : ''}`}
            aria-label="Room locked"
          />
        )}
        <span
          className={`room-row__count${occupancy === 0 ? ' room-row__count--empty' : ''}${full ? ' room-row__count--full' : ''}${refused === 'room-full' ? ' room-row__refused' : ''}`}
          title={`${occupancy}/${cap}`}
        >
          {occupancy}
          <span className="room-row__cap">/{cap}</span>
        </span>
      </button>
      {/* A sibling, never a child: .room-row__main is itself a button, and a click inside it joins or leaves. */}
      <button
        className="icon-btn icon-btn--sm room-row__settings"
        onClick={() => onRoomSettings(r.id)}
        aria-label="Room Settings"
        title="Room Settings"
      >
        <Settings size={14} />
      </button>
      {active && !mini && roomUsers.length > 0 && (
        <div className="room-row__avatar-strip">
          {roomUsers.map((u) => (
            <RoomAvatar
              key={u.id}
              user={u}
              active={active}
              muted={mutedUserIds.has(u.id)}
              onTogglePeerMute={onTogglePeerMute}
              onUserContextMenu={onUserContextMenu}
            />
          ))}
        </div>
      )}
    </div>
  );
}

interface RoomAvatarProps {
  user: SpaceUser;
  active: boolean;
  muted: boolean;
  onTogglePeerMute: (userId: string) => void;
  onUserContextMenu?: (userId: string, name: string, x: number, y: number) => void;
}

/** One member's avatar. It selects its own speaking flag, so a speaking edge re-renders this avatar alone. */
export function RoomAvatar({
  user: u,
  active,
  muted,
  onTogglePeerMute,
  onUserContextMenu,
}: RoomAvatarProps): React.JSX.Element {
  const peerSpeaking = usePresence((s) => s.peers.some((p) => p.userId === u.id && p.speaking));
  const selfSpeaking = useTransmitting(u.id === 'self');
  const isSpeaking = u.id === 'self' ? selfSpeaking : peerSpeaking;
  // Click another user's avatar to mute/unmute them — active room only, never self.
  const muteClickable = active && u.id !== 'self';
  return (
    <div
      className={`avatar avatar--sm room-row__avatar${isSpeaking ? ' room-row__avatar--speaking' : ''}${muteClickable ? ' room-row__avatar--mutable' : ''}`}
      style={{
        ...(u.avatarUrl ? {} : { background: u.color }),
        '--avatar-accent': u.color,
      } as React.CSSProperties}
      {...(muteClickable
        ? {
          role: 'button',
          title: muted ? `Unmute ${u.name}` : `Mute ${u.name}`,
          'aria-label': muted ? `Unmute ${u.name}` : `Mute ${u.name}`,
          onClick: (e: React.MouseEvent) => {
            e.stopPropagation();
            onTogglePeerMute(u.id);
          },
          onContextMenu: (e: React.MouseEvent<HTMLDivElement>) => {
            if (!onUserContextMenu) return;
            e.preventDefault();
            const p = contextMenuAnchor(e);
            onUserContextMenu(u.id, u.name, p.x, p.y);
          },
        }
        : {})}
    >
      {u.avatarUrl ? <img src={u.avatarUrl} alt={u.name} /> : u.initial}
      {muteClickable && muted && (
        <span className="room-row__avatar-mute">
          <VolumeX size={11} strokeWidth={2.5} />
        </span>
      )}
    </div>
  );
}
