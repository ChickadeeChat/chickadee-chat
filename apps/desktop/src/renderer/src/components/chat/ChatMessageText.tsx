import { memo, useMemo } from 'react';
import { meAction } from '../../lib/chatCommands';
import { isEmojiOnly, tokenizeMessage } from '../../lib/chatText';

interface ChatMessageTextProps {
  text: string;
  /** Local display name, so a mention of it can render as "you". */
  selfName: string;
  /** Known display names in the room, so names containing spaces are recognized. */
  knownNames?: readonly string[];
  mentionColor?: (name: string) => string | undefined;
  /** Case-insensitive search query to highlight, or '' for none. */
  highlight?: string;
}

/**
 * Splice a search query's matches out of a run of text as <mark> elements.
 * Literal substring matching — the query is user input, never a regex.
 */
export function withHighlight(text: string, query: string, keyBase: string): React.ReactNode {
  if (!query) return text;
  const haystack = text.toLowerCase();
  const needle = query.toLowerCase();
  const parts: React.ReactNode[] = [];
  let cursor = 0;
  let found = haystack.indexOf(needle, cursor);
  while (found !== -1) {
    if (found > cursor) parts.push(text.slice(cursor, found));
    parts.push(
      <mark key={`${keyBase}-h${found}`} className="chat-msg__hl">
        {text.slice(found, found + needle.length)}
      </mark>,
    );
    cursor = found + needle.length;
    found = haystack.indexOf(needle, cursor);
  }
  if (cursor === 0) return text;
  if (cursor < text.length) parts.push(text.slice(cursor));
  return parts;
}

/**
 * Renders message text as React nodes built from `tokenizeMessage`.
 *
 * NEVER uses `dangerouslySetInnerHTML`: React's escaping is the only reason
 * peer-supplied chat text is safe (the signaling server clamps length, it does
 * not strip HTML). Link hrefs are additionally scheme-checked inside the
 * tokenizer, so an `<a>` here can only ever carry http/https.
 */
export const ChatMessageText = memo(function ChatMessageText({
  text,
  selfName,
  knownNames,
  mentionColor,
  highlight = '',
}: ChatMessageTextProps): React.JSX.Element {
  // Tokenizing 400 messages on every parent render would be the single most
  // expensive thing in the panel, so it's memoized per message.
  const action = meAction(text);
  const shown = action ?? text;
  const tokens = useMemo(
    () => tokenizeMessage(shown, selfName, knownNames),
    [shown, selfName, knownNames],
  );
  const jumbo = useMemo(() => isEmojiOnly(shown), [shown]);

  return (
    <div className={`chat-msg__text${jumbo ? ' chat-msg__text--jumbo' : ''}${action ? ' chat-msg__text--me' : ''}`}>
      {tokens.map((token, i) => {
        const key = `t${i}`;
        switch (token.t) {
          case 'link':
            return (
              // target=_blank routes through main's setWindowOpenHandler, which
              // scheme-allowlists and hands off to the OS browser — the window
              // itself never navigates.
              <a
                key={key}
                className="chat-link"
                href={token.href}
                target="_blank"
                rel="noreferrer noopener"
                data-chat-link={token.href}
              >
                {withHighlight(token.label, highlight, key)}
              </a>
            );
          case 'mention':
            return (
              <span
                key={key}
                className={`chat-mention${token.isSelf ? ' chat-mention--self' : ''}`}
                style={{ '--who': mentionColor?.(token.name) } as React.CSSProperties}
              >
                @{token.name}
              </span>
            );
          case 'code':
            return (
              <code key={key} className="chat-code">
                {withHighlight(token.v, highlight, key)}
              </code>
            );
          default:
            return <span key={key}>{withHighlight(token.v, highlight, key)}</span>;
        }
      })}
    </div>
  );
});
