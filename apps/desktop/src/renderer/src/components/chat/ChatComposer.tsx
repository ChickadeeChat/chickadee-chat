import { useCallback, useEffect, useRef, useState } from 'react';
import { CornerUpLeft, SendHorizontal, X } from 'lucide-react';
import { CHAT_MAX_LEN } from '@chickadee/shared';
import { EmojiPickerPopover } from '../EmojiPickerPopover';
import { getRandomEmoji } from '../../lib/emojiData';
import { useDismissTimeout } from '../../hooks/useDismissTimeout';
import { applyMention, findMentionQuery, rankMentionCandidates } from '../../lib/chatMentions';
import { MentionAutocomplete } from './MentionAutocomplete';

/** Max height the textarea grows to before it starts scrolling internally. */
const MAX_TEXTAREA_PX = 120;

interface ChatComposerProps {
  onSend: (text: string, replyTo?: string) => void;
  /** Display names of everyone in the room, for @-mention autocomplete. */
  memberNames: string[];
  /** The message being replied to, or null. */
  replyToId: string | null;
  replyToName: string;
  replyToText: string;
  onCancelReply: () => void;
  /** Fired when the textarea's height changes, so the log can re-pin if stuck. */
  onHeightChange: () => void;
}

/**
 * The message input. Owns its own `input` state deliberately: it used to live in
 * `ChatPanel`, so every keystroke re-rendered the entire message list (the
 * autogrow effect depends on the text). Isolating it here means typing touches
 * only this subtree.
 */
export function ChatComposer({
  onSend,
  memberNames,
  replyToId,
  replyToName,
  replyToText,
  onCancelReply,
  onHeightChange,
}: ChatComposerProps): React.JSX.Element {
  const [input, setInput] = useState('');
  const [triggerEmoji, setTriggerEmoji] = useState('😊');
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerAnchor, setPickerAnchor] = useState<DOMRect | null>(null);
  const [mention, setMention] = useState<{ start: number; candidates: string[] } | null>(null);
  const [mentionIndex, setMentionIndex] = useState(0);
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

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    // box-sizing is border-box, but scrollHeight excludes border — add it back
    // so the applied height has room for the content and doesn't self-overflow.
    const borderY = el.offsetHeight - el.clientHeight;
    const newHeight = Math.min(el.scrollHeight + borderY, MAX_TEXTAREA_PX);
    el.style.height = `${newHeight}px`;

    if (prevHeightRef.current && prevHeightRef.current !== newHeight) onHeightChange();
    prevHeightRef.current = newHeight;
  }, [input, replyToId, onHeightChange]);

  function submit(): void {
    const text = input.trim();
    if (!text) return;
    onSend(text, replyToId ?? undefined);
    setInput('');
    setMention(null);
    onCancelReply();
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

      <div className="chat-panel__input-row">
        <button
          className="emoji-trigger-btn"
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
          onBlur={() => setMention(null)}
          placeholder="Message…"
          maxLength={CHAT_MAX_LEN}
          rows={1}
        />
        <button className="send-btn" onClick={submit} aria-label="Send" disabled={!input.trim()}>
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
    </div>
  );
}
