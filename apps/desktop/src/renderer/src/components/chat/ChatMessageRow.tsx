import { Fragment, memo } from 'react';
import { useArmThenConfirm } from '../../hooks/useArmThenConfirm';
import type { DiceRoll, TimeFormat } from '@chickadee/shared';
import { Copy, CornerUpLeft, Dice5, Download, ImageOff, ImageIcon, MessageCircle, Pencil, ShieldCheck, Trash2 } from 'lucide-react';
import { chatImageUrl } from '../../lib/chatImageUrl';
import { Avatar } from '../Avatar';
import { formatBytes } from '../../webrtc/fileTransferPolicy';
import type { ChatImageState } from '../../hooks/useChatImageFetch';
import { REPLY_EXCERPT_LEN, type ChatIdentity, type ChatMessage } from '../../lib/chatTypes';
import { formatClock, formatFullTimestamp } from '../../lib/chatGrouping';
import { RoleStar } from '../RoleStar';
import { ChatMessageText } from './ChatMessageText';
import { contextMenuAnchor } from '../ContextMenu';
import { threadMembers } from '../../lib/whisper';

/** Every row's handlers, built once by the panel: each takes the row's message, so none depends on the buffer. */
export interface ChatRowActions {
  copy: (msg: ChatMessage) => void;
  reply: (msg: ChatMessage) => void;
  /** Removes it from this device's view only. */
  delete: (msg: ChatMessage) => void;
  /** Puts one of our own messages in the composer to edit. */
  edit: (msg: ChatMessage) => void;
  /** Deletes one of our own messages for everyone. */
  remove: (msg: ChatMessage) => void;
  jumpToReply: (msg: ChatMessage) => void;
  openMenu: (msg: ChatMessage, x: number, y: number, linkHref: string | null) => void;
  loadImage: (msg: ChatMessage) => void;
  openImage: (msg: ChatMessage) => void;
  saveImage: (msg: ChatMessage) => void;
  /** A whisper's preview in the Room or Space log opens its thread. */
  openWhisper: (msg: ChatMessage) => void;
  /** Re-pins the log after an image paints, so expanding one from a line doesn't scroll the reader off the bottom. */
  keepPinned: () => void;
}

export interface ChatRowProps {
  msg: ChatMessage;
  /** The local copy of `msg.replyTo`; absent once it has left the buffer. */
  replyTarget?: ChatMessage;
  /** A sender's live identity, falling back to the message's own snapshot. */
  identityFor: (msg: ChatMessage) => ChatIdentity;
  /** Render the avatar + name + clock header (first message of a group). */
  startsGroup: boolean;
  /** Play the entrance animation: live arrivals only, never restored history. */
  fresh: boolean;
  /** True right after this row was jumped to: one-shot attention flash. */
  flashing: boolean;
  imageState?: ChatImageState;
  showAvatar: boolean;
  timeFormat: TimeFormat;
  selfName: string;
  knownNames?: readonly string[];
  /** The accent of the person a mention names, if anyone present has that name. */
  mentionColor?: (name: string) => string | undefined;
  highlight: string;
  /** A whisper shown in the Room or Space log: a tagged, clamped line that opens its thread. */
  preview?: boolean;
  /** Our own messages can be edited and deleted for everyone here (the composer is open). */
  canRevise?: boolean;
  actions: ChatRowActions;
}

/** First click arms, the second confirms; Shift+click deletes at once. */
function DeleteForAll({ onConfirm }: { onConfirm: () => void }): React.JSX.Element {
  const { armed, press, disarm } = useArmThenConfirm();
  const label = armed ? 'Click again to delete' : 'Delete message';
  return (
    <button
      type="button"
      className="icon-btn icon-btn--danger"
      onClick={(e) => {
        if (e.shiftKey) {
          disarm();
          onConfirm();
        } else press(onConfirm);
      }}
      onBlur={disarm}
      data-armed={armed || undefined}
      aria-label={label}
      title={label}
    >
      <Trash2 size={14} />
    </button>
  );
}

const signed = (n: number): string => (n > 0 ? `+${n}` : `${n}`);

function RollRow({ roll }: { roll: DiceRoll & { verified?: true } }): React.JSX.Element {
  const { count, sides, modifier } = roll.spec;
  const total = roll.values.reduce((a, b) => a + b, 0) + modifier;
  const mod = modifier === 0 ? '' : signed(modifier);
  return (
    <div className="chat-roll" title={roll.verified ? "Rolled by Chickadee's server" : "Rolled by this Space's signaling server"}>
      <Dice5 aria-hidden="true" />
      <span className="chat-roll__dim">{`${count}d${sides}${mod}`}</span>
      {roll.values.map((v, i) => (
        <span key={i} className="chat-roll__die">
          {v}
        </span>
      ))}
      {mod && <span className="chat-roll__dim">{mod}</span>}
      {(count > 1 || modifier !== 0) && <span className="chat-roll__total">= {total}</span>}
      {roll.verified && <ShieldCheck className="chat-roll__mark" aria-hidden="true" />}
    </div>
  );
}

/**
 * One message. `memo`'d with the default shallow comparator, which holds because
 * a message is appended once and never mutated, `actions` is built once, and
 * hover state is CSS-only (a `hoveredId` in React state would re-render the
 * whole list on every pointer move across rows).
 */
export const ChatMessageRow = memo(function ChatMessageRow({
  msg,
  replyTarget,
  identityFor,
  startsGroup,
  fresh,
  flashing,
  imageState,
  showAvatar,
  timeFormat,
  selfName,
  knownNames,
  mentionColor,
  highlight,
  preview,
  canRevise,
  actions,
}: ChatRowProps): React.JSX.Element {
  const { name, color, avatarUrl, role } = identityFor(msg);
  const { image } = msg;
  // A thread member's name; one who left the Space is "Someone", never this message's sender.
  const nameOf = (userId: string): string => identityFor({ ...msg, userId, senderName: 'Someone' }).name;
  const members = msg.thread ? threadMembers(msg.thread) : [];
  const others = members.filter((m) => m !== msg.userId);
  const otherNames = others.map(nameOf).join(', ');
  const tagNames = (ids: string[]): React.ReactNode =>
    ids.map((userId, i) => {
      const who = identityFor({ ...msg, userId, senderName: 'Someone' });
      return (
        <Fragment key={userId}>
          {i > 0 && ', '}
          <b style={{ '--who': who.color } as React.CSSProperties}>{who.name}</b>
        </Fragment>
      );
    });
  // "you" has no --who (we are not a thread member), so it falls back to the app's accent.
  const whisperTag = !preview ? null : msg.self ? (
    <>to {tagNames(members)}</>
  ) : (
    <>
      to <b>you</b>
      {others.length > 0 && <> + {tagNames(others)}</>}
    </>
  );
  // The tag is the first thing cut in a narrow header; the tooltip always says it whole.
  const whisperTitle = msg.self
    ? `Whisper to ${members.map(nameOf).join(', ')}`
    : `Whisper to you${others.length > 0 ? ` and ${otherNames}` : ''}`;
  // A roll is final: deleting one for everyone would let its player re-roll in secret.
  const revisable = canRevise && !msg.roll;
  const className = [
    'chat-msg',
    startsGroup ? '' : 'chat-msg--follow',
    preview ? 'chat-msg--whisper' : '',
    fresh ? 'chat-msg--fresh' : '',
    flashing ? 'chat-msg--flash' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      className={className}
      data-chat-msg={msg.id}
      title={startsGroup ? undefined : formatFullTimestamp(msg.at, timeFormat)}
      onClick={
        preview
          ? (e) => {
              // Links, buttons and a text selection keep their own click.
              if (!(e.target as HTMLElement).closest('a, button') && !window.getSelection()?.toString()) {
                actions.openWhisper(msg);
              }
            }
          : undefined
      }
      onContextMenu={(e) => {
        e.preventDefault();
        const link = (e.target as HTMLElement).closest('a[data-chat-link]');
        const p = contextMenuAnchor(e);
        actions.openMenu(msg, p.x, p.y, link?.getAttribute('data-chat-link') ?? null);
      }}
    >
      {startsGroup && (
        <div className="chat-msg__head">
          {showAvatar && (
            <Avatar name={name} color={color} avatarUrl={avatarUrl} size="sm" className="chat-msg__avatar" />
          )}
          <span className="chat-msg__name" style={{ '--who': color } as React.CSSProperties}>
            {name}
          </span>
          {role && <RoleStar role={role} />}
          {preview && (
            <span className="chat-msg__whisper-tag" title={whisperTitle}>
              <MessageCircle aria-hidden="true" />
              <span className="chat-msg__whisper-to">{whisperTag}</span>
            </span>
          )}
          <span className="chat-msg__time" title={formatFullTimestamp(msg.at, timeFormat)}>
            {formatClock(msg.at, timeFormat)}
          </span>
        </div>
      )}

      <div className="chat-msg__body">
        {msg.replyTo !== undefined && (
          <button
            type="button"
            className="chat-reply"
            onClick={() => actions.jumpToReply(msg)}
            disabled={!replyTarget}
            title={replyTarget ? 'Jump to the replied-to message' : undefined}
          >
            <CornerUpLeft />
            {replyTarget ? (
              <>
                <span className="chat-reply__name" style={{ '--who': identityFor(replyTarget).color } as React.CSSProperties}>
                  {identityFor(replyTarget).name}
                </span>
                <span className="chat-reply__excerpt">
                  {replyTarget.text.slice(0, REPLY_EXCERPT_LEN) || (replyTarget.image ? 'Photo' : '')}
                </span>
              </>
            ) : (
              <span className="chat-reply__excerpt chat-reply__excerpt--missing">
                Original message unavailable
              </span>
            )}
          </button>
        )}

        {msg.roll ? (
          <RollRow roll={msg.roll} />
        ) : (
          msg.text && (
            <ChatMessageText
              text={msg.text}
              selfName={selfName}
              knownNames={knownNames}
              mentionColor={mentionColor}
              highlight={highlight}
            />
          )
        )}
        {msg.rev ? <span className="chat-msg__edited">(edited)</span> : null}

        {/*
          Only the two states that are ACTUALLY going to hold pixels reserve the
          picture-sized box, and those two are identical, so bytes arriving over
          the wire never shift the log. The other three collapse to one line:
          a placeholder the size of a photo, for a photo the reader has declined
          or can't have, is the bulk this setting exists to avoid. Going from a
          line to the box is a real shift, but only ever on the reader's own
          click, and `keepPinned` re-pins the log if they were at the bottom.
        */}
        {image && preview && (
          <span className="chat-img-line">
            <ImageIcon />
            Photo
          </span>
        )}
        {image && imageState && !preview && (
          imageState === 'ready' || imageState === 'loading' ? (
            <div
              className={`chat-img chat-img--${imageState}`}
              style={{ '--img-ar': `${image.width} / ${image.height}` } as React.CSSProperties}
            >
              {imageState === 'ready' ? (
                <img
                  src={chatImageUrl(image.hash, image.mime)}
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
                  onLoad={actions.keepPinned}
                  onClick={() => actions.openImage(msg)}
                />
              ) : (
                <span className="chat-img__note">
                  <ImageIcon size={12} /> Loading…
                </span>
              )}
            </div>
          ) : imageState === 'hidden' ? (
            <span className="chat-img-line">
              <ImageOff />
              Image hidden
            </span>
          ) : (
            <button
              type="button"
              className="chat-img-line chat-img-line--action"
              onClick={() => actions.loadImage(msg)}
            >
              {imageState === 'manual' ? <ImageIcon /> : <ImageOff />}
              {imageState === 'manual' ? 'Load image' : 'Image unavailable. Retry'}
              {imageState === 'manual' && image.sizeBytes ? (
                // The size is the whole point of choosing "On click": it is what
                // makes declining an informed choice rather than a guess.
                <span className="chat-img-line__size">{formatBytes(image.sizeBytes)}</span>
              ) : null}
            </button>
          )
        )}

        {msg.self && msg.undelivered && msg.undelivered.length > 0 && (
          <div className="chat-msg__undelivered">{msg.undelivered.map(nameOf).join(', ')} didn't get this (offline)</div>
        )}
      </div>

      <div className="chat-msg__actions">
        {msg.text && (
          <button
            type="button"
            className="icon-btn"
            onClick={() => actions.copy(msg)}
            aria-label="Copy message"
            title="Copy message"
          >
            <Copy size={14} />
          </button>
        )}
        {image && imageState === 'ready' && !preview && (
          <button
            type="button"
            className="icon-btn"
            onClick={() => actions.saveImage(msg)}
            aria-label="Save image as…"
            title="Save image as…"
          >
            <Download size={14} />
          </button>
        )}
        <button
          type="button"
          className="icon-btn"
          onClick={() => actions.reply(msg)}
          aria-label="Reply"
          title="Reply"
        >
          <CornerUpLeft size={14} />
        </button>
        {msg.self && revisable && (
          <>
            <button type="button" className="icon-btn" onClick={() => actions.edit(msg)} aria-label="Edit message" title="Edit message">
              <Pencil size={14} />
            </button>
            <DeleteForAll onConfirm={() => actions.remove(msg)} />
          </>
        )}
        {msg.self && !revisable && (
          <button
            type="button"
            className="icon-btn icon-btn--danger"
            onClick={() => actions.delete(msg)}
            aria-label="Delete for me"
            title="Delete for me"
          >
            <Trash2 size={14} />
          </button>
        )}
      </div>
    </div>
  );
});
