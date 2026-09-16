import { useCallback, useEffect, useRef, useState } from 'react';
import { CornerUpLeft, ImagePlus, SendHorizontal, X } from 'lucide-react';
import { CHAT_MAX_LEN, type ChatImageMeta } from '@chickadee/shared';
import { MAX_CHAT_IMAGE_ATTACHMENTS, ingestChatImage } from '../../lib/chatImageIngest';
import { chatImageUrl } from '../../lib/chatImageUrl';
import { EmojiPickerPopover } from '../EmojiPickerPopover';
import { getRandomEmoji } from '../../lib/emojiData';
import { useDismissTimeout } from '../../hooks/useDismissTimeout';
import { applyMention, findMentionQuery, rankMentionCandidates } from '../../lib/chatMentions';
import { contextMenuAnchor } from '../ContextMenu';
import { MentionAutocomplete } from './MentionAutocomplete';
import { ChatInputContextMenu, type ChatInputMenuTarget } from './ChatInputContextMenu';
import { useSetting } from '../../hooks/useSetting';

interface ChatComposerProps {
  onSend: (text: string, replyTo?: string, image?: ChatImageMeta) => void;
  /** The room's settings switch chat off: the draft stays, but nothing sends. */
  disabled: boolean;
  /** Off hides the attach button and refuses paste/drop, matching the master chat switch. */
  imagesEnabled: boolean;
  onImageError: (message: string) => void;
  /** Filled with this composer's file-attach entry point, so the panel's drop zone can reach it without a re-render. */
  attachRef: React.MutableRefObject<((files: File[]) => void) | null>;
  /** Display names of everyone in the room, for @-mention autocomplete. */
  memberNames: string[];
  replyToId: string | null;
  replyToName: string;
  replyToText: string;
  onCancelReply: () => void;
  /** Fired when the textarea's height changes, so the log can re-pin if stuck. */
  onHeightChange: () => void;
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
  onImageError,
  attachRef,
  memberNames,
  replyToId,
  replyToName,
  replyToText,
  onCancelReply,
  onHeightChange,
}: ChatComposerProps): React.JSX.Element {
  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState<ChatImageMeta[]>([]);
  const [triggerEmoji, setTriggerEmoji] = useState('😊');
  const [chatSpellCheck] = useSetting('chatSpellCheck');
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerAnchor, setPickerAnchor] = useState<DOMRect | null>(null);
  const [mention, setMention] = useState<{ start: number; candidates: string[] } | null>(null);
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

  // Focus the input when a reply is started, so you can just type.
  useEffect(() => {
    if (replyToId) textareaRef.current?.focus();
  }, [replyToId]);

  const prevHeightRef = useRef(0);

  // The textarea sizes itself (`field-sizing: content` in styles.css), so this
  // only reports a change. A JS autogrow re-measured on typing alone, and a
  // panel opened squeezed locked it at its tallest.
  useEffect(() => {
    const height = textareaRef.current?.offsetHeight ?? 0;
    if (prevHeightRef.current && prevHeightRef.current !== height) onHeightChange();
    prevHeightRef.current = height;
  }, [input, replyToId, onHeightChange]);

  function submit(): void {
    const text = input.trim();
    if (!text && attachments.length === 0) return;
    if (attachments.length === 0) {
      onSend(text, replyToId ?? undefined);
    } else {
      // One image PER MESSAGE, so a chat row's props stay primitives and its
      // shallow memo survives. Sender-grouping collapses the run into one header,
      // so a multi-image post still reads as a single post.
      attachments.forEach((image, i) =>
        onSend(i === 0 ? text : '', i === 0 ? (replyToId ?? undefined) : undefined, image),
      );
    }
    setInput('');
    setAttachments([]);
    setMention(null);
    onCancelReply();
  }

  /** Paste, drop and the attach button all land here. */
  const attachFiles = useCallback(
    async (files: File[]): Promise<void> => {
      const images = files.filter((f) => f.type.startsWith('image/'));
      if (images.length === 0) return;
      for (const file of images.slice(0, MAX_CHAT_IMAGE_ATTACHMENTS)) {
        const result = await ingestChatImage(file);
        if ('error' in result) {
          onImageError(result.error);
          continue;
        }
        setAttachments((prev) =>
          prev.length >= MAX_CHAT_IMAGE_ATTACHMENTS || prev.some((a) => a.hash === result.image.hash)
            ? prev
            : [...prev, result.image],
        );
      }
    },
    [onImageError],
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
      setInput((prev) => prev + emoji);
      return;
    }
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? el.value.length;
    setInput(el.value.substring(0, start) + emoji + el.value.substring(end));

    // Put focus back and place the cursor after the inserted emoji.
    setTimeout(() => {
      el.focus();
      const pos = start + emoji.length;
      el.setSelectionRange(pos, pos);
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
    if (window.chickadee?.writeClipboard) {
      void window.chickadee.writeClipboard(selected);
    } else {
      void navigator.clipboard?.writeText(selected);
    }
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
    if (window.chickadee?.writeClipboard) {
      void window.chickadee.writeClipboard(selected);
    } else {
      void navigator.clipboard?.writeText(selected);
    }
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
    const before = el.value.slice(0, selectionStart);
    const after = el.value.slice(selectionEnd);
    const maxInsert = CHAT_MAX_LEN - before.length - after.length;
    if (maxInsert <= 0) return;
    const toInsert = clipText.slice(0, maxInsert);
    const nextVal = before + toInsert + after;
    const newPos = selectionStart + toInsert.length;
    setInput(nextVal);
    syncMention(nextVal, newPos);
    setTimeout(() => {
      el.focus();
      el.setSelectionRange(newPos, newPos);
    }, 0);
  }

  return (
    <div className="chat-composer">
      {mention && (
        <MentionAutocomplete
          candidates={mention.candidates}
          activeIndex={mentionIndex}
          onPick={pickMention}
          onHover={setMentionIndex}
        />
      )}

      {replyToId && (
        <div className="chat-composer__reply">
          <CornerUpLeft size={11} />
          <span className="chat-composer__reply-name">{replyToName}</span>
          <span className="chat-composer__reply-text">{replyToText}</span>
          <button
            type="button"
            className="icon-btn icon-btn--sm"
            onClick={onCancelReply}
            aria-label="Cancel reply"
          >
            <X size={12} />
          </button>
        </div>
      )}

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

      <div className="chat-panel__input-row">
        {imagesEnabled && (
          <button
            className="emoji-trigger-btn"
            onClick={pickImages}
            aria-label="Attach an image"
            title="Attach an image"
          >
            <ImagePlus size={14} />
          </button>
        )}
        <button
          className="emoji-trigger-btn"
          disabled={disabled}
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
          placeholder={disabled ? 'Chat is off for this room' : 'Message…'}
          disabled={disabled}
          maxLength={CHAT_MAX_LEN}
        />
        <button
          className="send-btn"
          onClick={submit}
          aria-label="Send"
          disabled={disabled || (!input.trim() && attachments.length === 0)}
        >
          <SendHorizontal size={14} />
        </button>
      </div>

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
