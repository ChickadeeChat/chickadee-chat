import { memo } from 'react';
import { Copy, CornerUpLeft, Trash2 } from 'lucide-react';
import { sanitizeAvatarDataUrl } from '@chickadee/shared';
import { contrastInk } from '../../lib/userColors';
import { formatClock, formatFullTimestamp } from '../../lib/chatGrouping';
import { RoleStar } from '../RoleStar';
import { ChatMessageText } from './ChatMessageText';

export interface ChatRowProps {
  id: string;
  text: string;
  at: number;
  self: boolean;
  mentioned: boolean;
  /** Render the avatar + name + clock header (first message of a group). */
  startsGroup: boolean;
  /** Play the entrance animation — live arrivals only, never restored history. */
  fresh: boolean;
  /** Resolved live identity (falls back to the message's own snapshot). */
  name: string;
  color: string;
  avatarUrl: string | null;
  /** Authority badge: Space Owner (gold) / Room Moderator (silver) / null. */
  role?: 'owner' | 'moderator' | null;
  showAvatar: boolean;
  selfName: string;
  knownNames?: readonly string[];
  highlight: string;
  /** The message being replied to, already resolved from the local buffer. */
  replyName?: string;
  replyText?: string;
  /** Set when this message replies to something no longer in the buffer. */
  replyMissing?: boolean;
  onCopy: (id: string) => void;
  onReply: (id: string) => void;
  onDelete: (id: string) => void;
  onContextMenu: (id: string, x: number, y: number, linkHref: string | null) => void;
  onJumpToReply: (id: string) => void;
  /** True right after this row was jumped to — one-shot attention flash. */
  flashing: boolean;
}

/**
 * One message. `memo`'d with the default shallow comparator, which holds because
 * every prop is a primitive or a stable `useCallback` — the panel deliberately
 * passes no objects, and hover state is CSS-only (a `hoveredId` in React state
 * would re-render the whole list on every pointer move across rows).
 */
export const ChatMessageRow = memo(function ChatMessageRow({
  id,
  text,
  at,
  self,
  mentioned,
  startsGroup,
  fresh,
  name,
  color,
  avatarUrl,
  role,
  showAvatar,
  selfName,
  knownNames,
  highlight,
  replyName,
  replyText,
  replyMissing,
  onCopy,
  onReply,
  onDelete,
  onContextMenu,
  onJumpToReply,
  flashing,
}: ChatRowProps): React.JSX.Element {
  // Re-validate before binding to an <img src>: a Space may point at ANY
  // signaling server, so "the server sanitized it" is not an invariant here.
  const safeAvatar = sanitizeAvatarDataUrl(avatarUrl);

  const className = [
    'chat-msg',
    startsGroup ? '' : 'chat-msg--follow',
    mentioned ? 'chat-msg--mention' : '',
    fresh ? 'chat-msg--fresh' : '',
    flashing ? 'chat-msg--flash' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      className={className}
      data-chat-msg={id}
      onContextMenu={(e) => {
        e.preventDefault();
        const link = (e.target as HTMLElement).closest('a[data-chat-link]');
        onContextMenu(id, e.clientX, e.clientY, link?.getAttribute('data-chat-link') ?? null);
      }}
    >
      {startsGroup && (
        <div className="chat-msg__head">
          {showAvatar && (
            <div
              className="avatar avatar--sm chat-msg__avatar"
              style={safeAvatar ? undefined : { background: color, color: contrastInk(color) }}
            >
              {safeAvatar ? <img src={safeAvatar} alt="" /> : name.charAt(0).toUpperCase()}
            </div>
          )}
          <span className="chat-msg__name" style={{ color }}>
            {name}
          </span>
          {role && <RoleStar role={role} />}
          <span className="chat-msg__time" title={formatFullTimestamp(at)}>
            {formatClock(at)}
          </span>
        </div>
      )}

      <div className="chat-msg__body">
        {(replyText !== undefined || replyMissing) && (
          <button
            type="button"
            className="chat-reply"
            onClick={() => onJumpToReply(id)}
            disabled={replyMissing}
            title={replyMissing ? undefined : 'Jump to the replied-to message'}
          >
            <CornerUpLeft size={11} />
            {replyMissing ? (
              <span className="chat-reply__excerpt chat-reply__excerpt--missing">
                Original message unavailable
              </span>
            ) : (
              <>
                <span className="chat-reply__name">{replyName}</span>
                <span className="chat-reply__excerpt">{replyText}</span>
              </>
            )}
          </button>
        )}

        <ChatMessageText
          text={text}
          selfName={selfName}
          knownNames={knownNames}
          highlight={highlight}
        />
      </div>

      <div className="chat-msg__actions">
        <button
          type="button"
          className="icon-btn icon-btn--sm"
          onClick={() => onCopy(id)}
          aria-label="Copy message"
          title="Copy message"
        >
          <Copy size={12} />
        </button>
        <button
          type="button"
          className="icon-btn icon-btn--sm"
          onClick={() => onReply(id)}
          aria-label="Reply"
          title="Reply"
        >
          <CornerUpLeft size={12} />
        </button>
        {self && (
          <button
            type="button"
            className="icon-btn icon-btn--sm icon-btn--danger"
            onClick={() => onDelete(id)}
            aria-label="Delete for me"
            title="Delete for me"
          >
            <Trash2 size={12} />
          </button>
        )}
      </div>
    </div>
  );
});
