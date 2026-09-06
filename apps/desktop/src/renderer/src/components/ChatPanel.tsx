import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown } from 'lucide-react';
import type { ChatIdentity, ChatMessage } from '../lib/chatTypes';
import { decideGrouping, formatDaySeparator } from '../lib/chatGrouping';
import { matchChatMessages, shouldToggleSearchShortcut, stepMatch } from '../lib/chatSearch';
import { isTextEntryTarget } from '../lib/soundboardPositions';
import { useChatScroll } from '../hooks/useChatScroll';
import { useDividerDrag } from '../hooks/useDividerDrag';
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
  /** Stable userId of the Space Owner (gold crown), or null. */
  ownerUserId?: string | null;
  /** Message text size in px; the panel derives its whole type scale from it. */
  chatFontSize?: number;
  /** Which side of the room this panel docks on — drives its margins. */
  side?: 'left' | 'right';
  /** Which edge carries the divider. Not derived from `side`: the compact dock
   *  has no room, so its one divider always sits between the two panels. */
  dividerSide?: 'left' | 'right';
  /** Fixed column width in CSS px. */
  panelWidth?: number;
  /** Compact dock only: this panel is the outermost one, so it takes the dock's
   *  elastic role (there is no room to play it). */
  fillDock?: boolean;
  /** Snapshot the values this drag is relative to (App owns them). */
  onDividerStart?: () => void;
  /** Cumulative pointer delta from the drag start; commit=true on release.
   *  Positive always means "this panel grew" — App is handed an orientation-free
   *  number so it doesn't have to re-derive which side the panel is docked on. */
  onDividerDrag?: (deltaPx: number, commit: boolean) => void;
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
  ownerUserId,
  chatFontSize,
  side,
  dividerSide,
  panelWidth,
  fillDock,
  onDividerStart,
  onDividerDrag,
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

  // Scopes the Ctrl+F shortcut to focus inside this panel.
  const navRef = useRef<HTMLDivElement>(null);
  // A divider on the panel's LEFT edge grows it with a leftward drag (negative
  // screenX delta); on the right it is the mirror image. The sign is folded in
  // here so App never has to know which edge we're on.
  const growSign = dividerSide === 'right' ? 1 : -1;
  const { handleDragStart } = useDividerDrag({
    onStart: () => onDividerStart?.(),
    onDrag: (dx, commit) => onDividerDrag?.(growSign * dx, commit),
  });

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
        role: ownerUserId && msg.userId === ownerUserId ? 'owner' : null,
      },
    [identities, ownerUserId],
  );

  const knownNames = useMemo(() => {
    const names = new Set<string>();
    if (selfName) names.add(selfName);
    for (const name of memberNames) {
      if (name) names.add(name);
    }
    for (const id of identities.values()) {
      if (id.name) names.add(id.name);
    }
    return Array.from(names);
  }, [selfName, memberNames, identities]);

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
      className={`chat-panel side-panel${side === 'left' ? ' side-panel--left' : ''}${
        showAvatars ? '' : ' chat-panel--no-avatars'
      }${fillDock ? ' side-panel--fill' : ''}`}
      style={
        {
          '--chat-font-size': chatFontSize,
          // Shared name with the soundboard panel: one CSS rule sizes both.
          '--panel-width': panelWidth,
        } as React.CSSProperties
      }
    >
      {onDividerDrag && (
        <div
          className={`resize-handle side-panel__divider side-panel__divider--${dividerSide ?? 'left'}`}
          onPointerDown={handleDragStart}
          title="Drag to resize chat"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize chat panel"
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
                  role={identity.role}
                  showAvatar={showAvatars}
                  selfName={selfName}
                  knownNames={knownNames}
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
