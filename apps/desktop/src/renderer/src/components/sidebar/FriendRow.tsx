import { memo, useRef, useState } from 'react';
import { FileUp, FolderOpen } from 'lucide-react';
import { AvatarBadge } from '../AvatarBadge';
import { RoleStar } from '../RoleStar';
import { formatStatusLine } from '../../lib/customStatus';
import { useSetting } from '../../hooks/useSetting';
import type { SpaceUser } from '../../hooks/useSpacePresence';
import { contextMenuAnchor } from '../ContextMenu';

interface FriendRowProps {
  user: SpaceUser;
  /** 'owner' (gold star) / 'moderator' (silver star, current room only) / null. Precomputed
   *  by the parent so the memo comparator stays a primitive compare. */
  role?: 'owner' | 'moderator' | null;
  /** Just arrived in your room — briefly highlights the row. */
  arrived?: boolean;
  /** Start a P2P file transfer to this user (hover-revealed; hidden for offline users). */
  onSendFile?: (userId: string) => void;
  /** OS files dropped onto this row (multiple files = one batch). Online users only. */
  onDropFiles?: (userId: string, files: File[]) => void;
  /** This user shares a folder this client may browse. */
  canBrowse?: boolean;
  onBrowseFolder?: (userId: string, name: string) => void;
  /** Set only while this user can be whispered; a row click opens the thread. */
  onWhisper?: (userId: string) => void;
  /** Open the moderation context menu for this user (right-click). */
  onContextMenu?: (userId: string, name: string, x: number, y: number) => void;
}

/** A single entry in the sidebar USERS list: avatar + presence dot, name, and "in <room>". */
function FriendRowImpl({
  user: u,
  role,
  arrived,
  onSendFile,
  onDropFiles,
  canBrowse,
  onBrowseFolder,
  onWhisper,
  onContextMenu,
}: FriendRowProps): React.JSX.Element {
  const [dragOver, setDragOver] = useState(false);
  // Subscribed here: a store update re-renders the row whatever the memo comparator says.
  const [pinFolderButton] = useSetting('alwaysShowSharedFolderButton');
  // dragenter/dragleave fire per child element; a depth counter turns them
  // into one enter/leave pair for the whole row.
  const dragDepthRef = useRef(0);

  const droppable = Boolean(onDropFiles) && u.status !== 'offline';
  const hasFiles = (e: React.DragEvent): boolean => e.dataTransfer.types.includes('Files');
  // An offline member keeps their last-known status (dimmed by --off): their
  // client is gone, so its expiry can't fire — informative, not wrong.
  const statusLine = formatStatusLine(u.statusEmoji, u.statusText);
  // Everything the mini rail hides, from inputs the memo comparator already covers.
  const roleLabel = role === 'owner' ? ' (Space Owner)' : role === 'moderator' ? ' (Room Moderator)' : '';
  const tooltip = `${u.name}${roleLabel}${u.where ? `, ${u.where}` : ''}${statusLine ? `\n${statusLine}` : ''}`;

  return (
    <div
      className={`friend-row${onWhisper ? ' friend-row--whisper' : ''}${dragOver ? ' friend-row--drop' : ''}${arrived ? ' friend-row--arrived' : ''}`}
      title={tooltip}
      onContextMenu={
        onContextMenu
          ? (e) => {
              e.preventDefault();
              const p = contextMenuAnchor(e);
              onContextMenu(u.id, u.name, p.x, p.y);
            }
          : undefined
      }
      onDragEnter={
        droppable
          ? (e) => {
              if (!hasFiles(e)) return;
              e.preventDefault();
              dragDepthRef.current += 1;
              setDragOver(true);
            }
          : undefined
      }
      onDragOver={
        droppable
          ? (e) => {
              if (!hasFiles(e)) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = 'copy';
            }
          : undefined
      }
      onDragLeave={
        droppable
          ? () => {
              dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
              if (dragDepthRef.current === 0) setDragOver(false);
            }
          : undefined
      }
      onDrop={
        droppable
          ? (e) => {
              e.preventDefault();
              dragDepthRef.current = 0;
              setDragOver(false);
              const files = Array.from(e.dataTransfer.files);
              if (files.length > 0) onDropFiles?.(u.id, files);
            }
          : undefined
      }
    >
      <button type="button" className="friend-row__main" onClick={onWhisper ? () => onWhisper(u.id) : undefined}>
        <AvatarBadge avatarUrl={u.avatarUrl} name={u.name} initial={u.initial} color={u.color} status={u.status} size="sm" />
        <div className="friend-row__meta">
          <div
            className={`friend-row__name${u.status === 'offline' ? ' friend-row__name--off' : ''}`}
            style={{ '--user-accent': u.color } as React.CSSProperties}
            title={u.name}
          >
            <span className="friend-row__name-text">{u.name}</span>
            {role && <RoleStar role={role} />}
            {u.where ? <span className="friend-row__where">{u.where}</span> : null}
          </div>
          {/* Second line, present only when this user actually has a status — the
              row is single-line otherwise, so nothing shifts for the common case. */}
          {statusLine && (
            <div className="friend-row__sub" title={statusLine}>
              {statusLine}
            </div>
          )}
        </div>
      </button>
      {onSendFile && u.status !== 'offline' && (
        <button
          className="icon-btn icon-btn--sm friend-row__action friend-row__action--hover"
          title={`Send a file to ${u.name}`}
          aria-label={`Send a file to ${u.name}`}
          onClick={(e) => {
            e.stopPropagation();
            onSendFile(u.id);
          }}
        >
          <FileUp size={14} />
        </button>
      )}
      {canBrowse && onBrowseFolder && u.status !== 'offline' && (
        <button
          className={`icon-btn icon-btn--sm friend-row__action${pinFolderButton ? '' : ' friend-row__action--hover'}`}
          title={`Browse ${u.name}'s shared folder`}
          aria-label={`Browse ${u.name}'s shared folder`}
          onClick={(e) => {
            e.stopPropagation();
            onBrowseFolder(u.id, u.name);
          }}
        >
          <FolderOpen size={14} />
        </button>
      )}
    </div>
  );
}

/**
 * Memoized so App's frequent re-renders (volume drags, chat) don't re-render every USERS-list
 * row, and compared by value because `useSpacePresence` rebuilds every `SpaceUser` whenever
 * any one member's presence changes.
 */
export const FriendRow = memo(FriendRowImpl, (prev, next) => {
  const a = prev.user;
  const b = next.user;
  return (
    a.name === b.name &&
    a.initial === b.initial &&
    a.color === b.color &&
    a.status === b.status &&
    a.where === b.where &&
    a.avatarUrl === b.avatarUrl &&
    // Both halves of the custom status: omitting either means it silently never
    // repaints. They are flat strings on SpaceUser precisely so this stays a
    // by-value compare — see the note on SpaceUser.statusEmoji.
    a.statusEmoji === b.statusEmoji &&
    a.statusText === b.statusText &&
    prev.role === next.role &&
    prev.arrived === next.arrived &&
    prev.onSendFile === next.onSendFile &&
    prev.onDropFiles === next.onDropFiles &&
    prev.canBrowse === next.canBrowse &&
    prev.onBrowseFolder === next.onBrowseFolder &&
    prev.onWhisper === next.onWhisper &&
    prev.onContextMenu === next.onContextMenu
  );
});
