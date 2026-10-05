import { useCallback, useEffect, useRef, useState } from 'react';
import { CornerUpLeft, Plus, SendHorizontal, X } from 'lucide-react';
import { CHAT_MAX_LEN, MAX_WHISPER_RECIPIENTS, type ChatImageMeta } from '@chickadee/shared';
import { MAX_CHAT_IMAGE_ATTACHMENTS, ingestChatImage } from '../../lib/chatImageIngest';
import { chatImageUrl } from '../../lib/chatImageUrl';
import { EmojiPickerPopover } from '../EmojiPickerPopover';
import { getRandomEmoji } from '../../lib/emojiData';
import { useDismissTimeout } from '../../hooks/useDismissTimeout';
import { showToast } from '../../lib/toasts';
import { copyText } from '../../lib/clipboard';
import { applyMention, findMentionQuery, insertIntoDraft, rankMentionCandidates } from '../../lib/chatMentions';
import { contextMenuAnchor } from '../ContextMenu';
import { MentionAutocomplete } from './MentionAutocomplete';
import { ChatInputContextMenu, type ChatInputMenuTarget } from './ChatInputContextMenu';
import { useSetting } from '../../hooks/useSetting';
import { parseWhisperCommand, resolveWhisperName } from '../../lib/whisper';
import type { WhisperCandidate } from '../../hooks/useWhisperCandidates';
import { WhisperToRow } from './WhisperToRow';
import { ComposerPlusMenu } from './ComposerPlusMenu';
import { ChatStrip } from './ChatStrip';

/** Present only on a Room or Space channel, where a message can be whispered instead. */
export interface ComposerWhisper {
  /** The sticky recipients; empty sends openly. */
  to: string[];
  onToChange: (to: string[]) => void;
  candidates: WhisperCandidate[];
  /** Members of the last thread whispered to us, for `/r`. */
  lastMembers: string[];
  onSend: (members: string[], text: string, replyTo?: string, image?: ChatImageMeta) => void;
}

const NO_RECIPIENTS: string[] = [];

interface ChatComposerProps {
  onSend: (text: string, replyTo?: string, image?: ChatImageMeta) => void;
  /** Which switch has chat off, the room's or the Space's: the draft stays, but nothing sends. */
  disabled: false | 'room' | 'space';
  /** Off drops Attach image from the + menu and refuses paste/drop, matching the master chat switch. */
  imagesEnabled: boolean;
  /** Filled with this composer's file-attach entry point, so the panel's drop zone can reach it without a re-render. */
  attachRef: React.MutableRefObject<((files: File[]) => void) | null>;
  /** Display names of everyone in the room, for @-mention autocomplete. */
  memberNames: string[];
  replyToId: string | null;
  replyToName: string;
  /** The replied-to sender's accent, for their name. */
  replyToColor?: string;
  /** A name's person accent, for the mention and `/w` pickers. */
  mentionColor?: (name: string) => string | undefined;
  replyToText: string;
  onCancelReply: () => void;
  /** Replaces the default input text, enabled or disabled. */
  placeholder?: string;
  whisper?: ComposerWhisper;
}

/**
 * The message input. Owns its own `input` state deliberately: it used to live in
 * `ChatPanel`, so every keystroke re-rendered the entire message list. Isolating
 * it here means typing touches only this subtree.
 */
export function ChatComposer({
  onSend,
  disabled,
  imagesEnabled,
  attachRef,
  memberNames,
  replyToId,
  replyToName,
  replyToColor,
  mentionColor,
  replyToText,
  onCancelReply,
  placeholder,
  whisper,
}: ChatComposerProps): React.JSX.Element {
  // With chat off the To row is hidden and nothing whispers.
  const w = disabled ? undefined : whisper;
  const to = w?.to ?? NO_RECIPIENTS;
  const toNames = to.map((id) => w?.candidates.find((c) => c.userId === id)?.name ?? 'Someone').join(', ');
  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState<ChatImageMeta[]>([]);
  const [triggerEmoji, setTriggerEmoji] = useState('😊');
  const [chatSpellCheck] = useSetting('chatSpellCheck');
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerAnchor, setPickerAnchor] = useState<DOMRect | null>(null);
  const [plusAnchor, setPlusAnchor] = useState<DOMRect | null>(null);
  const [mention, setMention] = useState<{ start: number; candidates: string[]; whisper?: boolean } | null>(null);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [contextMenu, setContextMenu] = useState<
    (ChatInputMenuTarget & { selectionStart: number; selectionEnd: number }) | null
  >(null);
  const hasEnteredPopoverRef = useRef(false);
  const { arm, cancel: cancelCloseTimeout } = useDismissTimeout(() => setPickerOpen(false));

  // Linger 3s before the pointer first enters the popover, then a snappier 1s after.
  const startCloseTimeout = useCallback((): void => {
    arm(hasEnteredPopoverRef.current ? 1000 : 3000);
  }, [arm]);

  useEffect(() => {
    if (pickerOpen) hasEnteredPopoverRef.current = false;
    else cancelCloseTimeout();
  }, [pickerOpen, cancelCloseTimeout]);

  useEffect(() => {
    textareaRef.current?.focus();
  }, []);

  // Focus the input when a reply or a whisper's recipients are set, so you can just type.
  const toKey = to.join();
  useEffect(() => {
    if (replyToId || toKey) textareaRef.current?.focus();
  }, [replyToId, toKey]);

  const addRecipient = (userId: string): string[] =>
    to.includes(userId) || to.length >= MAX_WHISPER_RECIPIENTS ? to : [...to, userId];

  function submit(): void {
    let text = input.trim();
    if (!text && attachments.length === 0) return;
    let members: string[] | null = to.length > 0 ? to : null;
    const cmd = w && attachments.length === 0 ? parseWhisperCommand(text) : null;
    if (w && cmd) {
      if (cmd.kind === 'w') {
        const hit = resolveWhisperName(cmd.rest, w.candidates.filter((c) => c.reachable));
        if (!hit) return;
        members = addRecipient(hit.userId);
        text = hit.rest;
      } else {
        const known = w.lastMembers.filter((id) => w.candidates.some((c) => c.userId === id)).slice(0, MAX_WHISPER_RECIPIENTS);
        if (known.length === 0) return;
        members = known;
        text = cmd.rest;
      }
      w.onToChange(members);
      if (!text) {
        setInput('');
        setMention(null);
        return;
      }
    }
    const sendOut = (t: string, replyTo?: string, image?: ChatImageMeta): void =>
      members && w ? w.onSend(members, t, replyTo, image) : onSend(t, replyTo, image);
    if (attachments.length === 0) {
      sendOut(text, replyToId ?? undefined);
    } else {
      // One image per message: sender grouping collapses the run into one
      // header, so a multi-image post still reads as a single post.
      attachments.forEach((image, i) =>
        sendOut(i === 0 ? text : '', i === 0 ? (replyToId ?? undefined) : undefined, image),
      );
    }
    setInput('');
    setAttachments([]);
    setMention(null);
    onCancelReply();
  }

  /** Paste, drop and the + menu's Attach image all land here. */
  const attachFiles = useCallback(
    async (files: File[]): Promise<void> => {
      const images = files.filter((f) => f.type.startsWith('image/'));
      if (images.length === 0) return;
      for (const file of images.slice(0, MAX_CHAT_IMAGE_ATTACHMENTS)) {
        const result = await ingestChatImage(file);
        if ('error' in result) {
          showToast(result.error);
          continue;
        }
        setAttachments((prev) =>
          prev.length >= MAX_CHAT_IMAGE_ATTACHMENTS || prev.some((a) => a.hash === result.image.hash)
            ? prev
            : [...prev, result.image],
        );
      }
    },
    [],
  );

  attachRef.current = imagesEnabled ? (files) => void attachFiles(files) : null;

  // Transient picker per gesture: input.click() must run synchronously inside the
  // user's click for Chromium to open the dialog; no persistent DOM node.
  function pickImages(): void {
    const picker = document.createElement('input');
    picker.type = 'file';
    picker.accept = 'image/*';
    picker.multiple = true;
    picker.onchange = () => void attachFiles(Array.from(picker.files ?? []));
    picker.click();
  }

  /** Recompute the mention picker from the draft + caret after any edit. */
  function syncMention(text: string, caret: number): void {
    if (w && /^\/w\s/i.test(text)) {
      const query = text.slice(3).trimStart().toLowerCase();
      const names = w.candidates.filter((c) => c.reachable && c.name.toLowerCase().startsWith(query)).map((c) => c.name);
      setMention(names.length > 0 ? { start: 0, candidates: names, whisper: true } : null);
      setMentionIndex(0);
      return;
    }
    const q = findMentionQuery(text, caret);
    if (!q) {
      setMention(null);
      return;
    }
    const candidates = rankMentionCandidates(memberNames, q.query);
    if (candidates.length === 0) {
      setMention(null);
      return;
    }
    setMention({ start: q.start, candidates });
    setMentionIndex(0);
  }

  function pickMention(name: string): void {
    const el = textareaRef.current;
    if (!el || !mention) return;
    if (mention.whisper) {
      const hit = w?.candidates.find((c) => c.reachable && c.name === name);
      if (hit) w!.onToChange(addRecipient(hit.userId));
      setInput('');
      setMention(null);
      return;
    }
    const caret = el.selectionStart ?? el.value.length;
    const next = applyMention(el.value, mention.start, caret, name);
    setInput(next.text);
    setMention(null);
    setTimeout(() => {
      el.focus();
      el.setSelectionRange(next.caret, next.caret);
    }, 0);
  }

  function insertEmoji(emoji: string): void {
    const el = textareaRef.current;
    if (!el) {
      setInput((prev) => insertIntoDraft(prev, prev.length, prev.length, emoji).text);
      return;
    }
    const next = insertIntoDraft(el.value, el.selectionStart ?? el.value.length, el.selectionEnd ?? el.value.length, emoji);
    setInput(next.text);

    // Put focus back and place the cursor after the inserted emoji.
    setTimeout(() => {
      el.focus();
      el.setSelectionRange(next.caret, next.caret);
    }, 0);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>): void {
    // The mention picker gets first refusal on the navigation keys, so Enter
    // completes a name instead of sending a half-typed one.
    if (mention) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const dir = e.key === 'ArrowDown' ? 1 : -1;
        setMentionIndex((i) => (i + dir + mention.candidates.length) % mention.candidates.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        pickMention(mention.candidates[mentionIndex]!);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setMention(null);
        return;
      }
    }

    // Escape unwinds one thing at a time, and consumes the event so the shell's
    // own Escape handling (fill-screen exit) doesn't also fire.
    if (e.key === 'Escape' && replyToId) {
      e.preventDefault();
      e.stopPropagation();
      onCancelReply();
      return;
    }
    if (w && to.length > 0 && input === '') {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        w.onToChange([]);
        return;
      }
      if (e.key === 'Backspace') {
        e.preventDefault();
        w.onToChange(to.slice(0, -1));
        return;
      }
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  }

  function handleCut(): void {
    const el = textareaRef.current;
    if (!el || !contextMenu) return;
    const { selectionStart, selectionEnd } = contextMenu;
    if (selectionStart >= selectionEnd) return;
    const selected = el.value.slice(selectionStart, selectionEnd);
    void copyText(selected);
    const nextVal = el.value.slice(0, selectionStart) + el.value.slice(selectionEnd);
    setInput(nextVal);
    syncMention(nextVal, selectionStart);
    setTimeout(() => {
      el.focus();
      el.setSelectionRange(selectionStart, selectionStart);
    }, 0);
  }

  function handleCopy(): void {
    const el = textareaRef.current;
    if (!el || !contextMenu) return;
    const { selectionStart, selectionEnd } = contextMenu;
    if (selectionStart >= selectionEnd) return;
    const selected = el.value.slice(selectionStart, selectionEnd);
    void copyText(selected);
    setTimeout(() => {
      el.focus();
      el.setSelectionRange(selectionStart, selectionEnd);
    }, 0);
  }

  async function handlePaste(): Promise<void> {
    const el = textareaRef.current;
    if (!el || !contextMenu) return;
    const { selectionStart, selectionEnd } = contextMenu;
    let clipText = '';
    if (window.chickadee?.readClipboard) {
      clipText = await window.chickadee.readClipboard();
    } else if (navigator.clipboard?.readText) {
      try {
        clipText = await navigator.clipboard.readText();
      } catch {
        clipText = '';
      }
    }
    if (!clipText) return;
    const next = insertIntoDraft(el.value, selectionStart, selectionEnd, clipText);
    if (next.caret === selectionStart) return;
    setInput(next.text);
    syncMention(next.text, next.caret);
    setTimeout(() => {
      el.focus();
      el.setSelectionRange(next.caret, next.caret);
    }, 0);
  }

  const docked = !!mention || !!replyToId || to.length > 0;

  return (
    <div className="chat-composer">
      {attachments.length > 0 && (
        <div className="chat-attachments">
          {attachments.map((image) => (
            <div key={image.hash} className="chat-attachments__chip">
              <img src={chatImageUrl(image.hash, image.mime)} alt="" />
              <button
                type="button"
                className="icon-btn icon-btn--sm"
                onClick={() => setAttachments((prev) => prev.filter((a) => a.hash !== image.hash))}
                aria-label="Remove image"
              >
                <X size={11} />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Docked onto the bar while a feature uses it, so the log makes room instead of being covered. */}
      {docked && (
        <div className="chat-composer__dock">
          {mention && (
            <MentionAutocomplete
              candidates={mention.candidates}
              activeIndex={mentionIndex}
              onPick={pickMention}
              onHover={setMentionIndex}
              whisper={mention.whisper}
              colorOf={mentionColor}
            />
          )}
          {replyToId && (
            <ChatStrip
              className="chat-composer__reply"
              icon={<CornerUpLeft aria-hidden="true" />}
              label="Replying to"
              contentKey={`${replyToId}\n${replyToName}`}
            >
              <span className="chat-composer__reply-name" style={{ '--who': replyToColor } as React.CSSProperties} data-fit>
                {replyToName}
              </span>
              <span className="chat-composer__reply-text">{replyToText}</span>
              <button type="button" className="whisper-pill__x" onClick={onCancelReply} aria-label="Cancel reply">
                <X size={10} />
              </button>
            </ChatStrip>
          )}
          {w && <WhisperToRow to={to} candidates={w.candidates} onChange={w.onToChange} />}
        </div>
      )}

      <div className="chat-panel__input-row">
        {(imagesEnabled || w) && (
          <button
            className="emoji-trigger-btn"
            disabled={!!disabled}
            onClick={(e) => setPlusAnchor(plusAnchor ? null : e.currentTarget.getBoundingClientRect())}
            aria-label="More"
            title={w ? 'Attach an image or whisper' : 'Attach an image'}
          >
            <Plus size={16} />
          </button>
        )}
        <textarea
          ref={textareaRef}
          spellCheck={chatSpellCheck}
          value={input}
          onChange={(e) => {
            setInput(e.target.value);
            syncMention(e.target.value, e.target.selectionStart ?? e.target.value.length);
          }}
          onKeyDown={onKeyDown}
          // Moving the caret with the arrows/mouse changes which mention (if
          // any) is under it, so the picker has to re-evaluate on selection
          // changes too, not just on typing.
          onSelect={(e) => {
            const el = e.currentTarget;
            syncMention(el.value, el.selectionStart ?? el.value.length);
          }}
          onContextMenu={(e) => {
            if (disabled) return;
            e.preventDefault();
            e.stopPropagation();
            const anchor = contextMenuAnchor(e);
            const start = e.currentTarget.selectionStart ?? 0;
            const end = e.currentTarget.selectionEnd ?? 0;
            setContextMenu({
              ...anchor,
              selectionStart: start,
              selectionEnd: end,
              hasSelection: start < end,
            });
          }}
          onBlur={() => setMention(null)}
          // The paste EVENT, never navigator.clipboard.read(): GRANTED_PERMISSIONS
          // is deny-by-default and has no 'clipboard-read', so the async API is
          // silently refused. A paste with no image falls through untouched.
          onPaste={(e) => {
            if (!imagesEnabled) return;
            const files = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith('image/'));
            if (files.length === 0) return;
            e.preventDefault();
            void attachFiles(files);
          }}
          placeholder={placeholder ?? (disabled ? `Chat is off for this ${disabled}` : to.length > 0 ? `Whisper to ${toNames}…` : 'Message…')}
          disabled={!!disabled}
          maxLength={CHAT_MAX_LEN}
        />
        <button
          className="emoji-trigger-btn chat-panel__emoji-btn"
          disabled={!!disabled}
          onClick={(e) => {
            setPickerAnchor(e.currentTarget.getBoundingClientRect());
            setPickerOpen((prev) => !prev);
          }}
          onMouseEnter={() => {
            cancelCloseTimeout();
            setTriggerEmoji((prev) => getRandomEmoji(prev));
          }}
          onMouseLeave={startCloseTimeout}
          aria-label="Choose emoji"
        >
          {triggerEmoji}
        </button>
        <span className="chat-panel__input-divider" aria-hidden="true" />
        <button
          className="send-btn"
          onClick={submit}
          aria-label="Send"
          disabled={!!disabled || (!input.trim() && attachments.length === 0)}
        >
          <SendHorizontal size={18} />
        </button>
      </div>

      {plusAnchor && (
        <ComposerPlusMenu
          anchorRect={plusAnchor}
          onClose={() => setPlusAnchor(null)}
          onAttach={imagesEnabled ? pickImages : undefined}
          whisper={w ? { to, candidates: w.candidates, onChange: w.onToChange } : undefined}
        />
      )}

      {pickerOpen && pickerAnchor && (
        <EmojiPickerPopover
          onSelectEmoji={(emoji) => {
            insertEmoji(emoji);
            setPickerOpen(false);
          }}
          onClose={() => setPickerOpen(false)}
          anchorRect={pickerAnchor}
          onMouseEnter={() => {
            cancelCloseTimeout();
            hasEnteredPopoverRef.current = true;
          }}
          onMouseLeave={startCloseTimeout}
        />
      )}

      {contextMenu && (
        <ChatInputContextMenu
          menu={contextMenu}
          onCut={handleCut}
          onCopy={handleCopy}
          onPaste={() => void handlePaste()}
          onClose={() => setContextMenu(null)}
        />
      )}
    </div>
  );
}
