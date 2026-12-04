import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDown, ImagePlus } from 'lucide-react';
import type { ChatImageMeta } from '@chickadee/shared';
import { REPLY_EXCERPT_LEN, type ChatChannel, type ChatIdentity, type ChatMessage } from '../lib/chatTypes';
import { decideGrouping, formatDaySeparator } from '../lib/chatGrouping';
import { matchChatMessages, shouldToggleSearchShortcut, stepMatch } from '../lib/chatSearch';
import { nameKey } from '../lib/chatText';
import { roleOf } from '../lib/roles';
import { isTextEntryTarget } from '../lib/textEntry';
import { useChatScroll } from '../hooks/useChatScroll';
import { useSetting } from '../hooks/useSetting';
import { userColor } from '../lib/userColors';
import { Logo } from './Logo';
import { SidePanel } from './SidePanel';
import { ChatMessageRow, type ChatRowActions } from './chat/ChatMessageRow';
import { ChatComposer } from './chat/ChatComposer';
import { InviteCodeField } from './InviteCodeField';
import { MessageContextMenu, type MessageMenuTarget } from './chat/MessageContextMenu';
import { PanelHead } from './PanelHead';
import { PanelSearch } from './PanelSearch';
import { UnreadBadge } from './UnreadBadge';
import { ImageLightbox } from './chat/ImageLightbox';
import type { ChatImageState } from '../hooks/useChatImageFetch';
import { copyText } from '../lib/clipboard';
import type { ComposerState } from '../lib/composerState';
import { replyRecipients, threadMembers } from '../lib/whisper';
import { endEdit, readDraft, startEdit, useChatDraft, writeDraft } from '../lib/chatDrafts';
import type { ChatTarget } from '../lib/chatTarget';
import { revisable } from '../lib/chatLog';

/** How long a jumped-to message stays highlighted. */
const FLASH_MS = 1600;
const NO_NAMES: string[] = [];

interface ChatPanelProps {
  messages: ChatMessage[];
  /** Where the composer's lines go; none where there is no composer (the Whispers home). */
  target: ChatTarget | null;
  /** What the composer is: open, off (the log stays readable) or the invite-code field. */
  composer: ComposerState;
  onDeleteLocal: (id: string) => void;
  /** How a given image hash currently renders. A function, not a map, so what reaches a row is a string. */
  imageStateFor: (hash: string) => ChatImageState;
  /** Explicit user request for one image: click-to-load, and the retry. */
  onLoadImage: (image: ChatImageMeta, fromUserId: string) => void;
  /** Live name/color/avatar per userId, including the local user. Memoized upstream. */
  identities: Map<string, ChatIdentity>;
  selfName: string;
  roomId: string | null;
  /** Stable userId of the Space Owner (gold crown), or null. */
  ownerUserId?: string | null;
  /** Given only in a room, where the Space channel sits beside the room's. */
  /** `count` is a numeric badge, for what the dot cannot say (Whispers). */
  tabs?: { value: ChatChannel; label: string; unread: boolean; count?: number }[];
  channel?: ChatChannel;
  onChannel?: (channel: ChatChannel) => void;
  /** Under the tabs. */
  header?: React.ReactNode;
  /** Replaces the log and composer; given the header search's query. */
  body?: (query: string) => React.ReactNode;
  /** The toast stack, given when chat fills the stage's cell, so it rides above the composer. */
  toasts?: React.ReactNode;
  /** A message to scroll to and flash, on mount and whenever it changes. */
  revealId?: string;
  /** The line the "New" divider sits above. Not a row input, so a change re-renders no row. */
  newFrom?: string | null;
  /** The line the "Earlier messages missed" separator sits above. Not a row input, so a change re-renders no row. */
  gapBefore?: string | null;
  /** A whisper's preview was clicked. */
  onOpenWhisper?: (msg: ChatMessage) => void;
  embedded?: boolean;
  onStartDrag?: (e: React.PointerEvent) => void;
}

export function ChatPanel({
  messages,
  target,
  composer,
  onDeleteLocal,
  imageStateFor,
  onLoadImage,
  identities,
  selfName,
  roomId,
  ownerUserId,
  tabs,
  channel,
  onChannel,
  header,
  body,
  toasts,
  revealId,
  newFrom,
  gapBefore,
  onOpenWhisper,
  embedded = false,
  onStartDrag,
}: ChatPanelProps): React.JSX.Element {
  // The panel derives its whole type scale from the font size.
  const [chatFontSize] = useSetting('chatFontSize');
  const [showAvatars] = useSetting('chatShowAvatars');
  const [timeFormat] = useSetting('timeFormat');
  const [imageDownload] = useSetting('chatImageDownload');
  // Off drops Attach image from the + menu and refuses paste/drop; a body (the Whispers home) has no composer to attach to.
  const imagesEnabled = imageDownload !== 'off' && composer.kind === 'open' && !body;
  const draftKey = target?.draftKey ?? '';
  const replyToId = useChatDraft(draftKey, (d) => d.replyToId);
  const editingId = useChatDraft(draftKey, (d) => d.editing?.id);
  // Our own messages can be revised only where the composer can send them.
  const canRevise = composer.kind === 'open' && !!target;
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

  /** Bring a message into view and flash it: shared by search and reply jumps. */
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
  }, [revealId]);

  /** Resolve a sender's current presentation, falling back to the message snapshot. */
  const identityFor = useCallback(
    (msg: ChatMessage): ChatIdentity =>
      identities.get(msg.userId) ?? {
        name: msg.senderName,
        color: userColor(msg.userId),
        avatarUrl: null,
        role: roleOf(msg.userId, ownerUserId ?? null, null),
      },
    [identities, ownerUserId],
  );

  const memberNames = target?.memberNames ?? NO_NAMES;
  // Read at click time, so the row actions keep one identity while the candidates change.
  const whisperRef = useRef(target?.whisper);
  whisperRef.current = target?.whisper;
  const reviseRef = useRef(target?.revise);
  reviseRef.current = target?.revise;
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

  // A stored id whose message is not in the log is ignored, not deleted: the log loads asynchronously on room entry.
  const replyTarget = replyToId ? messages.find((m) => m.id === replyToId) : undefined;
  const editTarget = editingId ? messages.find((m) => m.id === editingId) : undefined;
  const editLast = (): void => {
    const last = messages.findLast(revisable);
    if (last) startEdit(draftKey, last);
  };

  // One object for every row: a dependency here that changes per arrival re-renders all of them.
  const actions = useMemo<ChatRowActions>(
    () => ({
      copy: (msg) => copyText(msg.text),
      reply: (msg) => {
        const whisper = whisperRef.current;
        if (msg.thread && whisper) whisper.setTo(replyRecipients(threadMembers(msg.thread), whisper.candidates));
        else writeDraft(draftKey, { replyToId: msg.id });
      },
      delete: (msg) => {
        if (readDraft(draftKey).replyToId === msg.id) writeDraft(draftKey, { replyToId: null });
        onDeleteLocal(msg.id);
      },
      edit: (msg) => startEdit(draftKey, msg),
      remove: (msg) => {
        if (readDraft(draftKey).editing?.id === msg.id) endEdit(draftKey);
        reviseRef.current?.(msg, null);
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
      saveImage: (msg) => {
        if (msg.image) void window.chickadee?.chatImages.saveAs(msg.image.hash, msg.image.mime);
      },
      openWhisper: (msg) => onOpenWhisper?.(msg),
      keepPinned,
    }),
    [onDeleteLocal, revealMessage, onLoadImage, keepPinned, onOpenWhisper, draftKey],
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
    // a stale closure would latch the bar open. Cheap: this flips rarely.
  }, [navRef, searchOpen, closeSearch]);

  /**
   * Draws the ALREADY-DECODED <img> to a canvas rather than re-reading the
   * bytes, then hands main a PNG: nativeImage cannot decode WebP, and going
   * through main is what avoids needing a clipboard-write permission the
   * deny-by-default handler does not grant. Depends on the <img>'s
   * crossOrigin="anonymous" plus the scheme's corsEnabled privilege and the
   * handler's ACAO header: without all three, toDataURL throws SecurityError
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
  // panel. Files only: an internal drag must not light this up.
  const dragDepth = useRef(0);
  const attachRef = useRef<((files: File[]) => void) | null>(null);
  const isFileDrag = (e: React.DragEvent): boolean => e.dataTransfer.types.includes('Files');

  return (
    <SidePanel
      panel="chat"
      embedded={embedded}
      ref={navRef}
      className={`chat-panel bento-tile${showAvatars ? '' : ' chat-panel--no-avatars'}${dropActive ? ' chat-panel--drop' : ''}`}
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

      <PanelHead
        panel="chat"
        className="chat-panel__head"
        onStartDrag={onStartDrag}
        onOpenSearch={() => setSearchOpen(true)}
        onCloseSearch={closeSearch}
        search={
          !searchOpen ? null : body ? (
            <PanelSearch placeholder="Search whispers…" query={query} onChangeQuery={setQuery} onClose={closeSearch} />
          ) : (
            <PanelSearch
              placeholder="Search messages…"
              query={query}
              onChangeQuery={setQuery}
              matchCount={matches.length}
              activeIndex={matchIndex}
              onStep={stepSearch}
              onClose={closeSearch}
            />
          )
        }
      >
        {tabs && channel && onChannel && (
          <div className="chat-panel__tabs" role="tablist">
            {tabs.map((t) => (
              <button
                key={t.value}
                type="button"
                role="tab"
                aria-selected={channel === t.value}
                className={`chat-tab${channel === t.value ? ' chat-tab--active' : ''}`}
                title={t.label}
                onClick={() => onChannel(t.value)}
              >
                <span className="chat-tab__label">{t.label}</span>
                {t.unread && <span className="chat-tab__dot" aria-label="unread" />}
                <UnreadBadge count={t.count ?? 0} />
              </button>
            ))}
          </div>
        )}
      </PanelHead>

      {header}

      {body ? (
        <>
          {body(query)}
          {toasts}
        </>
      ) : (
        <>
          <div className="chat-panel__log scroll-host">
            <div className="chat-panel__scroll" ref={scrollRef} onScroll={onScroll} role="log" aria-label="Messages">
              {messages.length === 0 && (
                <div className="chat-panel__empty">
                  <Logo size={48} staticLogo />
                  No messages yet
                </div>
              )}
              {rows.map(({ msg, startsGroup, daySeparatorLabel, replyTarget }, i) => (
                <div key={msg.id} className="chat-msg-wrap">
                  {daySeparatorLabel && (
                    <div className="chat-day-sep">
                      <span className="chat-day-sep__label">{daySeparatorLabel}</span>
                    </div>
                  )}
                  {i > 0 && msg.id === gapBefore && (
                    <div className="chat-gap-sep">
                      <span className="chat-day-sep__label">Earlier messages missed</span>
                    </div>
                  )}
                  {msg.id === newFrom && (
                    <div className="chat-new-sep">
                      <span className="chat-day-sep__label">New</span>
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
                    timeFormat={timeFormat}
                    selfName={selfName}
                    knownNames={knownNames}
                    mentionColor={mentionColor}
                    highlight={query}
                    preview={!!msg.thread && channel !== 'whispers'}
                    canRevise={canRevise}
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
            {toasts}
          </div>

          {composer.kind === 'needs-key' ? (
            <div className="chat-composer"><InviteCodeField /></div>
          ) : (
            target && (
              <ChatComposer
                target={target}
                disabled={composer.kind === 'off'}
                imagesEnabled={imagesEnabled}
                attachRef={attachRef}
                reply={
                  replyTarget && {
                    id: replyTarget.id,
                    name: identityFor(replyTarget).name,
                    color: identityFor(replyTarget).color,
                    text: replyTarget.text.slice(0, REPLY_EXCERPT_LEN),
                  }
                }
                editing={editTarget}
                onEditLast={canRevise ? editLast : undefined}
                mentionColor={mentionColor}
                placeholder={composer.placeholder}
              />
            )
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
            canRevise={canRevise}
            onCopy={actions.copy}
            onCopyLink={copyText}
            onReply={actions.reply}
            onDelete={actions.delete}
            onEdit={actions.edit}
            onRemove={actions.remove}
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
