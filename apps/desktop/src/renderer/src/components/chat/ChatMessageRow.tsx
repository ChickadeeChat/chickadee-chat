import { memo } from 'react';
import { Copy, CornerUpLeft, ImageOff, ImageIcon, Trash2 } from 'lucide-react';
import { sanitizeAvatarDataUrl, type ChatImageMime } from '@chickadee/shared';
import { chatImageUrl } from '../../lib/chatImageUrl';
import { formatBytes } from '../../webrtc/fileTransferPolicy';
import type { ChatImageState } from '../../hooks/useChatImageFetch';
import { contrastInk } from '../../lib/userColors';
import { formatClock, formatFullTimestamp } from '../../lib/chatGrouping';
import { RoleStar } from '../RoleStar';
import { ChatMessageText } from './ChatMessageText';
import { contextMenuAnchor } from '../ContextMenu';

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
  /** True when the replied-to message was a caption-less image, so the chip has no text to quote. */
  replyIsImage?: boolean;
  /** An embedded image, flattened to primitives so the shallow memo below still holds. */
  imageHash?: string;
  imageMime?: ChatImageMime;
  imageW?: number;
  imageH?: number;
  imageSize?: number;
  imageState?: ChatImageState;
  onLoadImage: (id: string) => void;
  onOpenImage: (id: string) => void;
  /** Re-pins the log after an image paints, so expanding one from a line doesn't scroll the reader off the bottom. */
  onImageLoad: () => void;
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
 *
 * That rule is why a message carries at most ONE image and why it arrives as
 * five flat primitives rather than a `ChatImageMeta`: an object prop, or an
 * array of them, would differ by identity every render and silently un-memoize
 * the entire log. The aspect-ratio style object below is built INSIDE the
 * render, so it never reaches the comparison.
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
  replyIsImage,
  imageHash,
  imageMime,
  imageW,
  imageH,
  imageSize,
  imageState,
  onLoadImage,
  onOpenImage,
  onImageLoad,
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
        const p = contextMenuAnchor(e);
        onContextMenu(id, p.x, p.y, link?.getAttribute('data-chat-link') ?? null);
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
                <span className="chat-reply__excerpt">{replyText || (replyIsImage ? 'Photo' : '')}</span>
              </>
            )}
          </button>
        )}

        {text && (
          <ChatMessageText
            text={text}
            selfName={selfName}
            knownNames={knownNames}
            highlight={highlight}
          />
        )}

        {/*
          Only the two states that are ACTUALLY going to hold pixels reserve the
          picture-sized box, and those two are identical, so bytes arriving over
          the wire never shift the log. The other three collapse to one line:
          a placeholder the size of a photo, for a photo the reader has declined
          or can't have, is the bulk this setting exists to avoid. Going from a
          line to the box is a real shift, but only ever on the reader's own
          click, and `onImageLoad` re-pins the log if they were at the bottom.
        */}
        {imageHash && imageMime && imageState && (
          imageState === 'ready' || imageState === 'loading' ? (
            <div
              className={`chat-img chat-img--${imageState}`}
              style={{ '--img-ar': `${imageW} / ${imageH}` } as React.CSSProperties}
            >
              {imageState === 'ready' ? (
                <img
                  src={chatImageUrl(imageHash, imageMime)}
                  alt=""
                  // lazy is load-bearing, not a nicety: a 1600x900 image is ~5.8 MB
                  // decoded however few bytes it arrived as, and the log holds up
                  // to MAX_MESSAGES rows.
                  loading="lazy"
                  decoding="async"
                  // Pairs with the scheme's corsEnabled privilege and the
                  // handler's ACAO header. Without all three this still renders
                  // and only "Copy image" throws SecurityError on a tainted canvas.
                  crossOrigin="anonymous"
                  onLoad={onImageLoad}
                  onClick={() => onOpenImage(id)}
                />
              ) : (
                <span className="chat-img__note">
                  <ImageIcon size={13} /> Loading…
                </span>
              )}
            </div>
          ) : imageState === 'hidden' ? (
            <span className="chat-img-line">
              <ImageOff size={12} />
              Image hidden
            </span>
          ) : (
            <button
              type="button"
              className="chat-img-line chat-img-line--action"
              onClick={() => onLoadImage(id)}
            >
              {imageState === 'manual' ? <ImageIcon size={12} /> : <ImageOff size={12} />}
              {imageState === 'manual' ? 'Load image' : 'Image unavailable. Retry'}
              {imageState === 'manual' && imageSize ? (
                // The size is the whole point of choosing "On click": it is what
                // makes declining an informed choice rather than a guess.
                <span className="chat-img-line__size">{formatBytes(imageSize)}</span>
              ) : null}
            </button>
          )
        )}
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
