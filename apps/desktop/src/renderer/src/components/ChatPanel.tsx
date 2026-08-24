import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown } from 'lucide-react';
import type { ChatIdentity, ChatMessage } from '../lib/chatTypes';
import { decideGrouping, formatDaySeparator } from '../lib/chatGrouping';
import { matchChatMessages, shouldToggleSearchShortcut, stepMatch } from '../lib/chatSearch';
import { isTextEntryTarget } from '../lib/soundboardPositions';
import { useChatScroll } from '../hooks/useChatScroll';
import { useSidebarResize } from '../hooks/useSidebarResize';
import { userColor } from '../lib/userColors';
import { ChatMessageRow } from './chat/ChatMessageRow';
import { ChatComposer } from './chat/ChatComposer';
import { MessageContextMenu, type MessageMenuTarget } from './chat/MessageContextMenu';
import { ChatSearchBar } from './chat/ChatSearchBar';

/** How long a jumped-to message stays highlighted. */
const FLASH_MS = 1600;
/** Reply chips truncate to this many characters. */
const REPLY_EXCERPT_LEN = 80;

interface ChatPanelProps {
  messages: ChatMessage[];
  onSend: (text: string, replyTo?: string) => void;
  onDeleteLocal: (id: string) => void;
  /** Live name/color/avatar per userId, including the local user. Memoized upstream. */
  identities: Map<string, ChatIdentity>;
  selfName: string;
  /** Display names in the room, for @-mention autocomplete. Memoized upstream. */
  memberNames: string[];
  showAvatars: boolean;
  roomId: string | null;
  chatFontScale?: number;
  chatPosition?: 'left' | 'right';
  chatWidthScale?: number;
  /** Live width resize from the drag handle; commit=true on pointer release. */
  onResize?: (scale: number, commit: boolean) => void;
}

export function ChatPanel({
  messages,
  onSend,
  onDeleteLocal,
  identities,
  selfName,
  memberNames,
  showAvatars,
  roomId,
  chatFontScale,
  chatPosition,
  chatWidthScale,
  onResize,
}: ChatPanelProps): React.JSX.Element {
  const [replyToId, setReplyToId] = useState<string | null>(null);
  const [menu, setMenu] = useState<MessageMenuTarget | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [matchIndex, setMatchIndex] = useState(-1);
  const [flashId, setFlashId] = useState<string | null>(null);
  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Live arrivals animate in; restored history must not (400 simultaneous
  // entrance animations on a room switch is a paint storm, not a flourish).
  const mountedAtRef = useRef(Date.now());

  const { navRef, handleResizeStart } = useSidebarResize<HTMLDivElement>(
    chatWidthScale ?? 1,
    onResize ?? (() => {}),
    chatPosition === 'left' ? 1 : -1,
  );

  const messageIds = useMemo(() => messages.map((m) => m.id), [messages]);
  const newestIsSelf = messages.length > 0 && messages[messages.length - 1]!.self;
  const { scrollRef, onScroll, unread, showJump, jumpToLatest, keepPinned } = useChatScroll(
    messageIds,
    newestIsSelf,
    roomId,
  );

  /** Bring a message into view and flash it — shared by search and reply jumps. */
  const revealMessage = useCallback(
    (id: string) => {
      const el = scrollRef.current?.querySelector(`[data-chat-msg="${CSS.escape(id)}"]`);
      if (!el) return;
      el.scrollIntoView({ block: 'center' });
      setFlashId(id);
      if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
      flashTimerRef.current = setTimeout(() => setFlashId(null), FLASH_MS);
    },
    [scrollRef],
  );

  /** Resolve a sender's current presentation, falling back to the message snapshot. */
  const identityFor = useCallback(
    (msg: ChatMessage): ChatIdentity =>
      identities.get(msg.userId) ?? {
        name: msg.senderName,
        color: userColor(msg.userId),
        avatarUrl: null,
      },
    [identities],
  );

  /**
   * Grouping + day separators + resolved reply targets, in one pass.
   *
   * Reply chips deliberately render the LOCAL copy of the referenced message
   * rather than anything the sender supplied, so a peer can't forge a quote
   * ("Alice said: …") for anyone whose buffer still holds the original.
   */
  const rows = useMemo(() => {
    const byId = new Map(messages.map((m) => [m.id, m]));
    const now = Date.now();
    let prev: ChatMessage | null = null;
    return messages.map((msg) => {
      const { startsGroup, daySeparator } = decideGrouping(prev, msg);
      prev = msg;
      const target = msg.replyTo ? byId.get(msg.replyTo) : undefined;
      return {
        msg,
        startsGroup,
        daySeparatorLabel: daySeparator === null ? null : formatDaySeparator(daySeparator, now),
        replyName: target ? (identities.get(target.userId)?.name ?? target.senderName) : undefined,
        replyText: target ? target.text.slice(0, REPLY_EXCERPT_LEN) : undefined,
        replyMissing: msg.replyTo !== undefined && target === undefined,
      };
    });
  }, [messages, identities]);

  const replyTarget = replyToId ? messages.find((m) => m.id === replyToId) : undefined;

  const handleCopy = useCallback(
    (id: string) => {
      const msg = messages.find((m) => m.id === id);
      if (!msg) return;
      if (window.chickadee?.writeClipboard) void window.chickadee.writeClipboard(msg.text);
      else void navigator.clipboard?.writeText(msg.text);
    },
    [messages],
  );

  const handleReply = useCallback((id: string) => setReplyToId(id), []);
  const cancelReply = useCallback(() => setReplyToId(null), []);

  const handleDelete = useCallback(
    (id: string) => {
      setReplyToId((cur) => (cur === id ? null : cur));
      onDeleteLocal(id);
    },
    [onDeleteLocal],
  );

  const handleJumpToReply = useCallback(
    (id: string) => {
      const msg = messages.find((m) => m.id === id);
      if (msg?.replyTo) revealMessage(msg.replyTo);
    },
    [messages, revealMessage],
  );

  const handleContextMenu = useCallback(
    (id: string, x: number, y: number, linkHref: string | null) => {
      const msg = messages.find((m) => m.id === id);
      if (!msg) return;
      setMenu({ id, x, y, linkHref, self: msg.self });
    },
    [messages],
  );

  const matches = useMemo(
    () => matchChatMessages(messages, query, (m) => identities.get(m.userId)?.name ?? m.senderName),
    [messages, query, identities],
  );

  // Reset the cursor whenever the result set changes, and jump to the first hit.
  const matchKey = matches.join(' ');
  useEffect(() => {
    if (matches.length === 0) {
      setMatchIndex(-1);
      return;
    }
    setMatchIndex(0);
    revealMessage(matches[0]!);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matchKey]);

  const stepSearch = useCallback(
    (delta: 1 | -1) => {
      const next = stepMatch(matches.length, matchIndex, delta);
      setMatchIndex(next);
      if (next >= 0) revealMessage(matches[next]!);
    },
    [matches, matchIndex, revealMessage],
  );

  const closeSearch = useCallback(() => {
    setSearchOpen(false);
    setQuery('');
    setMatchIndex(-1);
  }, []);

  // Ctrl+F toggles the search bar. See `shouldToggleSearchShortcut` for why this
  // is a window listener and not an onKeyDown on the panel root.
  //
  // Closing goes through `closeSearch` rather than just hiding the bar: the
  // match highlights are driven by `query`, not by the bar's visibility, so
  // flipping the flag alone would strand orange marks in the log with nothing
  // on screen to explain or clear them.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent): void {
      const active = document.activeElement;
      if (
        !shouldToggleSearchShortcut({
          key: e.key,
          ctrlOrMeta: e.ctrlKey || e.metaKey,
          activeIsTextEntry: isTextEntryTarget(active),
          activeInPanel: navRef.current?.contains(active) ?? false,
        })
      ) {
        return;
      }
      e.preventDefault();
      if (searchOpen) closeSearch();
      else setSearchOpen(true);
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // Re-registered on each toggle so the handler reads the CURRENT open state;
    // a stale closure would latch the bar open. Cheap — this flips rarely.
  }, [navRef, searchOpen, closeSearch]);

  const handleCopyLink = useCallback((href: string) => {
    if (window.chickadee?.writeClipboard) void window.chickadee.writeClipboard(href);
    else void navigator.clipboard?.writeText(href);
  }, []);

  return (
    <div
      ref={navRef}
      className={`chat-panel${chatPosition === 'left' ? ' chat-panel--left' : ''}${
        showAvatars ? '' : ' chat-panel--no-avatars'
      }`}
      style={
        {
          '--chat-font-scale': chatFontScale,
          '--chat-width-scale': chatWidthScale,
        } as React.CSSProperties
      }
    >
      {onResize && (
        <div
          className="resize-handle chat-panel__resize-handle"
          onPointerDown={handleResizeStart}
          title="Drag to resize chat"
          role="separator"
          aria-orientation="vertical"
        />
      )}

      {searchOpen && (
        <ChatSearchBar
          query={query}
          onChangeQuery={setQuery}
          matchCount={matches.length}
          activeIndex={matchIndex}
          onStep={stepSearch}
          onClose={closeSearch}
        />
      )}

      <div className="chat-panel__log">
        <div className="chat-panel__scroll" ref={scrollRef} onScroll={onScroll}>
          {messages.length === 0 && <p className="chat-panel__empty">No messages yet</p>}
          {rows.map(({ msg, startsGroup, daySeparatorLabel, replyName, replyText, replyMissing }) => {
            const identity = identityFor(msg);
            return (
              <div key={msg.id} className="chat-msg-wrap">
                {daySeparatorLabel && (
                  <div className="chat-day-sep">
                    <span className="chat-day-sep__label">{daySeparatorLabel}</span>
                  </div>
                )}
                <ChatMessageRow
                  id={msg.id}
                  text={msg.text}
                  at={msg.at}
                  self={msg.self}
                  mentioned={!!msg.mentioned}
                  startsGroup={startsGroup}
                  fresh={msg.at >= mountedAtRef.current}
                  name={identity.name}
                  color={identity.color}
                  avatarUrl={identity.avatarUrl}
                  showAvatar={showAvatars}
                  selfName={selfName}
                  highlight={query}
                  replyName={replyName}
                  replyText={replyText}
                  replyMissing={replyMissing}
                  onCopy={handleCopy}
                  onReply={handleReply}
                  onDelete={handleDelete}
                  onContextMenu={handleContextMenu}
                  onJumpToReply={handleJumpToReply}
                  flashing={flashId === msg.id}
                />
              </div>
            );
          })}
        </div>

        {showJump && (
          <button type="button" className="chat-jump-pill" onClick={jumpToLatest}>
            <ArrowDown size={12} />
            {unread > 0 ? `${unread} new` : 'Latest'}
          </button>
        )}
      </div>

      <ChatComposer
        onSend={onSend}
        memberNames={memberNames}
        replyToId={replyToId}
        replyToName={replyTarget ? identityFor(replyTarget).name : ''}
        replyToText={replyTarget ? replyTarget.text.slice(0, REPLY_EXCERPT_LEN) : ''}
        onCancelReply={cancelReply}
        onHeightChange={keepPinned}
      />

      {menu && (
        <MessageContextMenu
          menu={menu}
          onCopy={handleCopy}
          onCopyLink={handleCopyLink}
          onReply={handleReply}
          onDelete={handleDelete}
          onClose={() => setMenu(null)}
        />
      )}
    </div>
  );
}
