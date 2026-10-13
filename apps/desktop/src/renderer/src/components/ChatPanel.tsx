import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDown, GripVertical, ImagePlus, MessagesSquare } from 'lucide-react';
import { MAX_WHISPER_RECIPIENTS, type ChatImageMeta } from '@chickadee/shared';
import { REPLY_EXCERPT_LEN, type ChatChannel, type ChatIdentity, type ChatMessage } from '../lib/chatTypes';
import { decideGrouping, formatDaySeparator } from '../lib/chatGrouping';
import { matchChatMessages, shouldToggleSearchShortcut, stepMatch } from '../lib/chatSearch';
import { nameKey } from '../lib/chatText';
import { isTextEntryTarget } from '../lib/soundboardPositions';
import { useChatScroll } from '../hooks/useChatScroll';
import { useSetting } from '../hooks/useSetting';
import { userColor } from '../lib/userColors';
import { RoomIcon } from './RoomIcon';
import { SidePanel } from './SidePanel';
import { ChatMessageRow, type ChatRowActions } from './chat/ChatMessageRow';
import { ChatComposer, type ComposerSoundboard } from './chat/ChatComposer';
import { ChatKeyEntry } from './chat/ChatKeyEntry';
import { MessageContextMenu, type MessageMenuTarget } from './chat/MessageContextMenu';
import { ChatSearchBar } from './chat/ChatSearchBar';
import { ImageLightbox } from './chat/ImageLightbox';
import type { ChatImageState } from '../hooks/useChatImageFetch';
import { copyText } from '../lib/clipboard';
import type { ComposerState } from '../lib/composerState';
import { threadMembers } from '../lib/whisper';
import { readDraft, writeDraft } from '../lib/chatDrafts';
import type { WhisperCandidate } from '../hooks/useWhisperCandidates';

/** How long a jumped-to message stays highlighted. */
const FLASH_MS = 1600;

interface ChatPanelProps {
  messages: ChatMessage[];
  onSend: (text: string, replyTo?: string, image?: ChatImageMeta) => void;
  /** What the composer is: open, off (the log stays readable) or the invite-code field. */
  composer: ComposerState;
  onDeleteLocal: (id: string) => void;
  /** How a given image hash currently renders. A function, not a map, so what reaches a row is a string. */
  imageStateFor: (hash: string) => ChatImageState;
  /** Explicit user request for one image — click-to-load, and the retry. */
  onLoadImage: (image: ChatImageMeta, fromUserId: string) => void;
  /** Live name/color/avatar per userId, including the local user. Memoized upstream. */
  identities: Map<string, ChatIdentity>;
  selfName: string;
  /** Display names in the room, for @-mention autocomplete. Memoized upstream. */
  memberNames: string[];
  roomId: string | null;
  /** Keys the unsent draft in `lib/chatDrafts.ts`. */
  draftKey: string;
  /** `/clear` in the composer. */
  onClear: () => void;
  /** Stable userId of the Space Owner (gold crown), or null. */
  ownerUserId?: string | null;
  /** Given only in a room, where the Space channel sits beside the room's. */
  /** `icon` is a room icon name, drawn before the label. */
  /** `count` is a numeric badge, for what the dot cannot say (Whispers). */
  tabs?: { value: ChatChannel; label: string; icon?: string; unread: boolean; count?: number }[];
  channel?: ChatChannel;
  onChannel?: (channel: ChatChannel) => void;
  /** Under the tabs. */
  header?: React.ReactNode;
  /** Replaces the search bar, log and composer. */
  body?: React.ReactNode;
  /** A message to scroll to and flash on mount. */
  revealId?: string;
  /** A whisper's preview was clicked. */
  onOpenWhisper?: (msg: ChatMessage) => void;
  /** Given with `candidates`, the Room and Space composers gain the To row. */
  onWhisper?: (members: string[], text: string, replyTo?: string, image?: ChatImageMeta) => void;
  /** The To row's recipients, held above the panel because a remount must not open a whisper's follow-up to everyone. */
  to?: string[];
  onToChange?: (to: string[]) => void;
  candidates?: WhisperCandidate[];
  /** Members of the thread `/r` answers. */
  lastWhisperMembers?: string[];
  /** Given where `/sb` can play a clip. */
  soundboard?: ComposerSoundboard;
  /** Given where `/react` can float a reaction. */
  react?: (emoji: string) => void;
  embedded?: boolean;
  onStartDrag?: (e: React.PointerEvent) => void;
}

export function ChatPanel({
  messages,
  onSend,
  composer,
  onDeleteLocal,
  imageStateFor,
  onLoadImage,
  identities,
  selfName,
  memberNames,
  roomId,
  draftKey,
  onClear,
  ownerUserId,
  tabs,
  channel,
  onChannel,
  header,
  body,
  revealId,
  onOpenWhisper,
  onWhisper,
  to = [],
  onToChange,
  candidates,
  lastWhisperMembers,
  soundboard,
  react,
  embedded = false,
  onStartDrag,
}: ChatPanelProps): React.JSX.Element {
  // The panel derives its whole type scale from the font size.
  const [chatFontSize] = useSetting('chatFontSize');
  const [showAvatars] = useSetting('chatShowAvatars');
  const [imageDownload] = useSetting('chatImageDownload');
  // Off drops Attach image from the + menu and refuses paste/drop.
  const imagesEnabled = imageDownload !== 'off' && composer.kind === 'open';
  const [replyToId, setReplyToIdState] = useState(() => readDraft(draftKey).replyToId);
  const setReplyToId = useCallback(
    (update: string | null | ((cur: string | null) => string | null)): void =>
      setReplyToIdState((cur) => {
        const next = typeof update === 'function' ? update(cur) : update;
        if (next !== cur) writeDraft(draftKey, { replyToId: next });
        return next;
      }),
    [draftKey],
  );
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
      // Jumping to the row that is still flashing keeps its class, so its pulse is rewound by hand.
      for (const a of el.getAnimations?.({ subtree: true }) ?? []) {
        if ('animationName' in a && a.animationName === 'arrivePulse') {
          a.currentTime = 0;
          a.play();
        }
      }
      if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
      flashTimerRef.current = setTimeout(() => setFlashId(null), FLASH_MS);
    },
    [scrollRef],
  );

  useEffect(() => {
    if (revealId) revealMessage(revealId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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

  // A mention takes the accent of whoever it names, matched the way the tokenizer matches.
  const mentionColor = useMemo(() => {
    const byName = new Map<string, string>();
    for (const id of identities.values()) if (id.name) byName.set(nameKey(id.name), id.color);
    return (name: string): string | undefined => byName.get(nameKey(name));
  }, [identities]);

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
      // A whisper never joins a run of public lines, or of another thread's: it would lose its tag.
      const breaks = prev !== null && prev.thread !== msg.thread;
      prev = msg;
      return {
        msg,
        startsGroup: startsGroup || breaks,
        daySeparatorLabel: daySeparator === null ? null : formatDaySeparator(daySeparator, now),
        replyTarget: msg.replyTo ? byId.get(msg.replyTo) : undefined,
      };
    });
  }, [messages]);

  const [lightbox, setLightbox] = useState<ChatImageMeta | null>(null);
  const [dropActive, setDropActive] = useState(false);

  const replyTarget = replyToId ? messages.find((m) => m.id === replyToId) : undefined;

  const cancelReply = useCallback(() => setReplyToId(null), [setReplyToId]);

  // One object for every row: a dependency here that changes per arrival re-renders all of them.
  const actions = useMemo<ChatRowActions>(
    () => ({
      copy: (msg) => copyText(msg.text),
      reply: (msg) => {
        if (msg.thread && channel !== 'whispers' && onToChange) onToChange(threadMembers(msg.thread).slice(0, MAX_WHISPER_RECIPIENTS));
        else setReplyToId(msg.id);
      },
      delete: (msg) => {
        setReplyToId((cur) => (cur === msg.id ? null : cur));
        onDeleteLocal(msg.id);
      },
      jumpToReply: (msg) => {
        if (msg.replyTo) revealMessage(msg.replyTo);
      },
      openMenu: (msg, x, y, linkHref) => setMenu({ msg, x, y, linkHref }),
      loadImage: (msg) => {
        if (msg.image) onLoadImage(msg.image, msg.userId);
      },
      openImage: (msg) => {
        if (msg.image) setLightbox(msg.image);
      },
      openWhisper: (msg) => onOpenWhisper?.(msg),
      keepPinned,
    }),
    [onDeleteLocal, revealMessage, onLoadImage, keepPinned, channel, onOpenWhisper, onToChange, setReplyToId],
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

  /**
   * Draws the ALREADY-DECODED <img> to a canvas rather than re-reading the
   * bytes, then hands main a PNG: nativeImage cannot decode WebP, and going
   * through main is what avoids needing a clipboard-write permission the
   * deny-by-default handler does not grant. Depends on the <img>'s
   * crossOrigin="anonymous" plus the scheme's corsEnabled privilege and the
   * handler's ACAO header — without all three, toDataURL throws SecurityError
   * on a tainted canvas.
   *
   * Takes the ELEMENT so the row menu and the lightbox can each copy the copy
   * of the image they already have decoded on screen.
   */
  const copyImageElement = useCallback((img: HTMLImageElement | null) => {
    if (!img || !window.chickadee) return;
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    canvas.getContext('2d')?.drawImage(img, 0, 0);
    void window.chickadee.copyImage(canvas.toDataURL('image/png'));
  }, []);

  const handleCopyImage = useCallback(
    (msg: ChatMessage) =>
      copyImageElement(document.querySelector<HTMLImageElement>(`[data-chat-msg="${CSS.escape(msg.id)}"] .chat-img img`)),
    [copyImageElement],
  );

  const handleSaveImage = useCallback((hash: string, mime: ChatImageMeta['mime']) => {
    void window.chickadee?.chatImages.saveAs(hash, mime);
  }, []);

  // Depth-counted so a dragenter on a child doesn't read as a leave from the
  // panel. Files only — an internal drag must not light this up.
  const dragDepth = useRef(0);
  const attachRef = useRef<((files: File[]) => void) | null>(null);
  const isFileDrag = (e: React.DragEvent): boolean => e.dataTransfer.types.includes('Files');

  return (
    <SidePanel
      panel="chat"
      embedded={embedded}
      ref={navRef}
      className={`chat-panel${showAvatars ? '' : ' chat-panel--no-avatars'}${dropActive ? ' chat-panel--drop' : ''}`}
      style={{ '--chat-font-size': chatFontSize } as React.CSSProperties}
      // The WHOLE panel is the drop target, composer included: that is where a
      // drag instinctively lands, and a target that excluded it silently did
      // nothing at the spot people aim for first.
      onDragEnter={(e) => {
        if (!imagesEnabled || !isFileDrag(e)) return;
        dragDepth.current += 1;
        setDropActive(true);
      }}
      onDragOver={(e) => {
        if (!imagesEnabled || !isFileDrag(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      }}
      onDragLeave={() => {
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (dragDepth.current === 0) setDropActive(false);
      }}
      onDrop={(e) => {
        dragDepth.current = 0;
        setDropActive(false);
        if (!imagesEnabled || !isFileDrag(e)) return;
        e.preventDefault();
        // stopPropagation as well as preventDefault, so this drop never reaches
        // the window-level guard or main's will-navigate backstop.
        e.stopPropagation();
        attachRef.current?.(Array.from(e.dataTransfer.files));
      }}
    >
      {dropActive && (
        <div className="chat-panel__drop-hint">
          <ImagePlus size={14} />
          <span className="chat-panel__drop-hint-label">Drop an image to attach</span>
        </div>
      )}

      {tabs && channel && onChannel ? (
        <div className="chat-panel__tabs" role="tablist" onPointerDown={onStartDrag}>
          {tabs.map((t) => (
            <button
              key={t.value}
              type="button"
              role="tab"
              aria-selected={channel === t.value}
              className={`chat-tab${channel === t.value ? ' chat-tab--active' : ''}`}
              onClick={() => onChannel(t.value)}
            >
              {t.icon && <RoomIcon name={t.icon} size={12} className="chat-tab__icon" />}
              <span className="chat-tab__label">{t.label}</span>
              {t.unread && <span className="chat-tab__dot" aria-label="unread" />}
              {!!t.count && <span className="chat-tab__count">{t.count}</span>}
            </button>
          ))}
          {onStartDrag && (
            <button
              type="button"
              className="bento-drag-handle"
              title="Drag to snap or tile panel"
              aria-label="Drag to snap or tile panel"
              onPointerDown={onStartDrag}
            >
              <GripVertical size={13} />
            </button>
          )}
        </div>
      ) : onStartDrag ? (
        <div className="chat-panel__tabs" style={{ justifyContent: 'flex-end' }}>
          <button
            type="button"
            className="bento-drag-handle"
            title="Drag to snap or tile panel"
            aria-label="Drag to snap or tile panel"
            onPointerDown={onStartDrag}
          >
            <GripVertical size={13} />
          </button>
        </div>
      ) : null}

      {header}

      {body ?? (
        <>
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

          <div className="chat-panel__log edge-fade">
            <div className="chat-panel__scroll edge-fade__scroll" ref={scrollRef} onScroll={onScroll}>
              {messages.length === 0 && (
                <div className="chat-panel__empty">
                  <MessagesSquare size={32} strokeWidth={1.5} aria-hidden />
                  No messages yet
                </div>
              )}
              {rows.map(({ msg, startsGroup, daySeparatorLabel, replyTarget }) => (
                <div key={msg.id} className="chat-msg-wrap">
                  {daySeparatorLabel && (
                    <div className="chat-day-sep">
                      <span className="chat-day-sep__label">{daySeparatorLabel}</span>
                    </div>
                  )}
                  <ChatMessageRow
                    msg={msg}
                    replyTarget={replyTarget}
                    identityFor={identityFor}
                    startsGroup={startsGroup}
                    fresh={msg.at >= mountedAtRef.current}
                    flashing={flashId === msg.id}
                    imageState={msg.image ? imageStateFor(msg.image.hash) : undefined}
                    showAvatar={showAvatars}
                    selfName={selfName}
                    knownNames={knownNames}
                    mentionColor={mentionColor}
                    highlight={query}
                    preview={!!msg.thread && channel !== 'whispers'}
                    actions={actions}
                  />
                </div>
              ))}
            </div>

            {showJump && (
              <button type="button" className={`chat-jump-pill${unread > 0 ? ' chat-jump-pill--new' : ''}`} onClick={jumpToLatest} title="Jump to latest">
                <ArrowDown size={12} />
                {unread > 0 && unread}
                <span className="chat-jump-pill__label">{unread > 0 ? 'new' : 'Latest'}</span>
              </button>
            )}
          </div>

          {composer.kind === 'needs-key' ? (
            <ChatKeyEntry />
          ) : (
            <ChatComposer
              onSend={onSend}
              disabled={composer.kind === 'off'}
              imagesEnabled={imagesEnabled}
              attachRef={attachRef}
              memberNames={memberNames}
              replyToId={replyToId}
              replyToName={replyTarget ? identityFor(replyTarget).name : ''}
              replyToColor={replyTarget ? identityFor(replyTarget).color : undefined}
              mentionColor={mentionColor}
              replyToText={replyTarget ? replyTarget.text.slice(0, REPLY_EXCERPT_LEN) : ''}
              onCancelReply={cancelReply}
              draftKey={draftKey}
              onClear={onClear}
              soundboard={soundboard}
              react={react}
              placeholder={composer.placeholder}
              whisper={
                onWhisper && onToChange && candidates && channel !== 'whispers'
                  ? { to, onToChange, candidates, roomOnly: channel === 'room', lastMembers: lastWhisperMembers ?? [], onSend: onWhisper }
                  : undefined
              }
            />
          )}
        </>
      )}

      {/* Portaled: the panel is a size container, and containment makes it the
          containing block for this fixed menu, which would then hang from the
          panel's corner instead of the cursor. */}
      {menu &&
        createPortal(
          <MessageContextMenu
            menu={menu}
            // Read at render, so the image actions appear once the bytes land, even with the menu open.
            imageReady={!!menu.msg.image && imageStateFor(menu.msg.image.hash) === 'ready'}
            onCopy={actions.copy}
            onCopyLink={copyText}
            onReply={actions.reply}
            onDelete={actions.delete}
            onCopyImage={handleCopyImage}
            onSaveImage={handleSaveImage}
            onClose={() => setMenu(null)}
          />,
          document.body,
        )}

      {lightbox && (
        <ImageLightbox
          hash={lightbox.hash}
          mime={lightbox.mime}
          onCopy={copyImageElement}
          onSave={handleSaveImage}
          onClose={() => setLightbox(null)}
        />
      )}
    </SidePanel>
  );
}
