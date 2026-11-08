import { useState } from 'react';
import { MicOff, VolumeX, Lock, Settings } from 'lucide-react';
import { roomCapacity, type SpaceRoom } from '@chickadee/shared';
import { clickRoom, type RoomRefusal } from '../../lib/currentRoom';
import { useCurrentRoom } from '../../hooks/useCurrentRoom';
import { useRoomAuthority } from '../../hooks/useRoomAuthority';
import type { SpaceUser } from '../../hooks/useSpacePresence';
import { usePresence } from '../../hooks/usePresence';
import { useTransmitting } from '../../hooks/useTransmitting';
import { Avatar } from '../Avatar';
import { RoomIcon } from '../RoomIcon';
import { contextMenuAnchor } from '../ContextMenu';
import { openModal } from '../../lib/modals';
import { cantConnect } from '../../lib/presence';
import { useLacksSpaceKey } from '../../lib/spaceKey';
import { toggleMute, usePeerVolume } from '../../lib/peerVolumes';
import { useLocalCapture } from '../../lib/localCapture';
import { useMuted } from '../../lib/mute';
import { ROOM_FEATURE_INFO } from '../../lib/roomFeatures';
import type { SelfUser } from '../../hooks/useProfileSync';

const NEEDS_KEY = 'Calls here need the full invite code';

interface RoomRowProps {
  room: SpaceRoom;
  users: SpaceUser[];
  self: SelfUser;
  /** The user menu, from an avatar: clicking one already mutes, so right-click is where people look for the rest. */
  onUserContextMenu?: (userId: string, name: string, x: number, y: number) => void;
  /** Our own avatar's click: the voice gate's mic mute. */
  onToggleSelfMute?: () => void;
  onContextMenu: (room: SpaceRoom, x: number, y: number) => void;
  /** The mini rail: an icon tile, its name and count in the tooltip. */
  mini?: boolean;
  onDragStart?: (id: string, e: React.PointerEvent) => void;
  dragging?: boolean;
  dropEdge?: 'before' | 'after' | null;
}

export function RoomRow({
  room: r,
  users,
  self,
  onUserContextMenu,
  onToggleSelfMute,
  onContextMenu,
  mini = false,
  onDragStart,
  dragging = false,
  dropEdge = null,
}: RoomRowProps): React.JSX.Element {
  const active = r.id === useCurrentRoom();
  const { locked, occupancy } = useRoomAuthority(r.id);
  // Cleared when the flash ends, so a lock icon that mounts later can't replay it.
  const [refused, setRefused] = useState<RoomRefusal | null>(null);
  // Refused or retrying slowly, every room is out of reach until a join lands.
  const offline = usePresence((s) => cantConnect(s)?.words ?? null);

  const needsKey = useLacksSpaceKey() && !active;
  const roomUsers = users.filter((u) => u.roomId === r.id);
  if (active) {
    roomUsers.unshift({
      id: 'self',
      name: self.name,
      initial: self.initial,
      color: self.color,
      status: self.status,
      where: '',
      roomId: r.id,
      avatarUrl: self.avatarUrl || undefined,
      // This row renders avatars only, never a status line, but SpaceUser
      // requires both halves, so keep the synthetic self entry complete.
      statusEmoji: '',
      statusText: '',
    });
  }

  const cap = roomCapacity(r);
  const full = occupancy >= cap;

  return (
    <div
      key={r.id}
      data-room-id={r.id}
      className={`room-row${active ? ' room-row--active' : ''}${dragging ? ' room-row--dragging' : ''}${dropEdge ? ` room-row--drop-${dropEdge}` : ''}`}
    >
      <button
        className="list-row room-row__main"
        aria-disabled={offline || needsKey ? true : undefined}
        title={offline || needsKey
          ? (mini ? `${r.label} · ${offline || NEEDS_KEY}` : offline || NEEDS_KEY)
          : mini
            ? `${r.label} (${occupancy}/${cap})${locked ? ', locked' : ''}${active ? ' · Leave room' : ''}`
            : active ? 'Leave room' : undefined}
        aria-label={mini ? r.label : undefined}
        onPointerDown={onDragStart && ((e) => onDragStart(r.id, e))}
        onClick={() => setRefused(clickRoom(r.id) ?? null)}
        onAnimationEnd={() => setRefused(null)}
        onContextMenu={(e) => {
          e.preventDefault();
          const p = contextMenuAnchor(e);
          onContextMenu(r, p.x, p.y);
        }}
      >
        <span className="room-row__icon"><RoomIcon name={r.icon} size={28} /></span>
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
        className="icon-btn room-row__settings"
        onClick={() => openModal({ kind: 'roomSettings', roomId: r.id })}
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
              onUserContextMenu={onUserContextMenu}
              onToggleSelfMute={onToggleSelfMute}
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
  onUserContextMenu?: (userId: string, name: string, x: number, y: number) => void;
  onToggleSelfMute?: () => void;
}

/** One member's avatar. It selects its own speaking flag and volume, so a speaking edge or a mute re-renders this avatar alone. */
export function RoomAvatar({
  user: u,
  active,
  onUserContextMenu,
  onToggleSelfMute,
}: RoomAvatarProps): React.JSX.Element {
  const isSelf = u.id === 'self';
  const peerMuted = usePeerVolume('voice', u.id) <= 0;
  const selfMuted = useMuted(isSelf);
  const muted = isSelf ? selfMuted : peerMuted;
  const peerSpeaking = usePresence((s) => s.peers.some((p) => p.userId === u.id && p.speaking));
  const selfSpeaking = useTransmitting(isSelf);
  const isSpeaking = isSelf ? selfSpeaking : peerSpeaking;
  const noMic = useLocalCapture((s) => isSelf && s.micFailed);
  // Click an avatar to mute/unmute: them on our side, or our own mic. With no mic, the control bar's mute is disabled too.
  const onMuteClick = isSelf ? (noMic ? undefined : onToggleSelfMute) : () => toggleMute('voice', u.id);
  const muteClickable = active && !!onMuteClick;
  const showMute = active && muted;
  const muteLabel = `${muted ? 'Unmute' : 'Mute'}${isSelf ? '' : ` ${u.name}`}`;
  return (
    <Avatar
      name={u.name}
      color={u.color}
      avatarUrl={u.avatarUrl}
      size="sm"
      alt={u.name}
      covered={showMute}
      className={`room-row__avatar${isSpeaking ? ' room-row__avatar--speaking' : ''}${muteClickable ? ' room-row__avatar--mutable' : ''}`}
      style={{ '--avatar-accent': u.color } as React.CSSProperties}
      {...(muteClickable
        ? {
          role: 'button',
          title: muteLabel,
          'aria-label': muteLabel,
          onClick: (e: React.MouseEvent) => {
            e.stopPropagation();
            onMuteClick();
          },
          onContextMenu: (e: React.MouseEvent<HTMLDivElement>) => {
            if (isSelf || !onUserContextMenu) return;
            e.preventDefault();
            const p = contextMenuAnchor(e);
            onUserContextMenu(u.id, u.name, p.x, p.y);
          },
        }
        : {})}
    >
      {showMute && (
        <span className="room-row__avatar-mute">
          {isSelf ? <MicOff size={11} strokeWidth={2.5} /> : <VolumeX size={11} strokeWidth={2.5} />}
        </span>
      )}
    </Avatar>
  );
}
