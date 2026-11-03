import { useCallback, useEffect, useRef, useState } from 'react';
import { AudioLines, CornerUpLeft, Pencil, Plus, SendHorizontal, X } from 'lucide-react';
import { CHAT_MAX_LEN, type ChatImageMeta } from '@chickadee/shared';
import { MAX_CHAT_IMAGE_ATTACHMENTS, ingestChatImage } from '../../lib/chatImageIngest';
import { chatImageUrl } from '../../lib/chatImageUrl';
import { EmojiPickerPopover } from '../EmojiPickerPopover';
import { getRandomEmoji } from '../../lib/emojiData';
import { useDismissTimeout } from '../../hooks/useDismissTimeout';
import { showToast } from '../../lib/toasts';
import { insertIntoDraft, mentionPicker } from '../../lib/chatMentions';
import { commandPicker, submitCommand, type CommandContext, type ComposerResult } from '../../lib/chatCommands';
import { completeShortcode, emojiPicker } from '../../lib/emojiPicker';
import { MentionAutocomplete } from './MentionAutocomplete';
import { useSetting } from '../../hooks/useSetting';
import { useSpeakForMeState } from '../../hooks/useSpeakForMeState';
import { writeSetting } from '../../lib/settings';
import type { ChatTarget } from '../../lib/chatTarget';
import { WhisperToRow } from './WhisperToRow';
import { ComposerPlusMenu } from './ComposerPlusMenu';
import { ChatStrip } from './ChatStrip';
import { useSoundboardRests } from '../../hooks/useSoundboardRests';
import { keyAcceptedLeft } from '../../lib/spaceKey';
import { clearDraft, endEdit, readDraft, useChatDraft, writeDraft } from '../../lib/chatDrafts';
import { REPLY_EXCERPT_LEN, type ChatMessage } from '../../lib/chatTypes';

const NO_RECIPIENTS: string[] = [];

interface ChatComposerProps {
  target: ChatTarget;
  /** Chat is off here: the draft stays, but nothing sends. */
  disabled: boolean;
  /** Off drops Attach image from the + menu and refuses paste/drop, matching the master chat switch. */
  imagesEnabled: boolean;
  /** Filled with this composer's file-attach entry point, so the panel's drop zone can reach it without a re-render. */
  attachRef: React.MutableRefObject<((files: File[]) => void) | null>;
  /** Given only while the replied-to message is in the shown log; the stored id alone shows nothing and sends nothing. */
  reply?: { id: string; name: string; color?: string; text: string };
  /** Given while the draft is editing this message: Enter revises it instead of sending, and the To row and attachments are away. */
  editing?: ChatMessage;
  /** Given where the last own message can be edited: ArrowUp on an empty draft starts it. */
  onEditLast?: () => void;
  /** A name's person accent, for the mention and `/w` pickers. */
  mentionColor?: (name: string) => string | undefined;
  /** Replaces the default input text, enabled or disabled. */
  placeholder?: string;
}

/**
 * The message input. Its text lives in the draft store, read here by key, deliberately: it
 * used to live in `ChatPanel`, so every keystroke re-rendered the entire message list.
 * Isolating it here means typing touches only this subtree.
 */
export function ChatComposer({
  target,
  disabled,
  imagesEnabled,
  attachRef,
  reply,
  editing,
  onEditLast,
  mentionColor,
  placeholder,
}: ChatComposerProps): React.JSX.Element {
  // With chat off the To row is hidden and nothing whispers.
  const { draftKey, memberNames, soundboard } = target;
  const w = disabled || editing ? undefined : target.whisper;
  const to = w?.to ?? NO_RECIPIENTS;
  const toNames = to.map((id) => w?.candidates.find((c) => c.userId === id)?.name ?? 'Someone').join(', ');
  const input = useChatDraft(draftKey, (d) => d.text);
  const setText = (text: string): void => writeDraft(draftKey, { text });
  const cancelReply = (): void => writeDraft(draftKey, { replyToId: null });
  // A pure read, not a consumed flag, so StrictMode's double initializer agrees with itself.
  const [keyAccepted, setKeyAccepted] = useState(() => keyAcceptedLeft() > 0);
  useEffect(() => {
    if (!keyAccepted) return;
    const timer = setTimeout(() => setKeyAccepted(false), keyAcceptedLeft());
    return () => clearTimeout(timer);
  }, [keyAccepted]);
  const attachments = useChatDraft(draftKey, (d) => d.attachments);
  const updateAttachments = useCallback(
    (fn: (prev: ChatImageMeta[]) => ChatImageMeta[]): void => {
      const prev = readDraft(draftKey).attachments;
      const next = fn(prev);
      if (next !== prev) writeDraft(draftKey, { attachments: next });
    },
    [draftKey],
  );
  const [triggerEmoji, setTriggerEmoji] = useState('😊');
  const [chatSpellCheck] = useSetting('chatSpellCheck');
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false);
  const [pickerAnchor, setPickerAnchor] = useState<DOMRect | null>(null);
  const [plusAnchor, setPlusAnchor] = useState<DOMRect | null>(null);
  const speakState = useSpeakForMeState();
  const resting = useSoundboardRests(soundboard?.subscribeRests);
  const ctx: CommandContext = {
    images: attachments.length > 0,
    sealedRolls: !!target.roll,
    clearLog: target.clearLog,
    whisper: w && { to, candidates: w.candidates, roomOnly: w.roomOnly, lastMembers: w.lastMembers, setTo: w.setTo },
    soundboard: soundboard && { clips: soundboard.clips, play: soundboard.play, isResting: resting },
    react: target.react,
  };
  // Closed on mount like a fresh field; any edit or caret move reopens it.
  const [caret, setCaret] = useState(0);
  const [dismissed, setDismissed] = useState(true);
  const found = dismissed || editing ? null : (commandPicker(input, ctx) ?? mentionPicker(input, caret, memberNames, mentionColor) ?? emojiPicker(input, caret));
  const picker = found && found.chips.length > 0 ? found : null;
  // The shade belongs to one text: any edit starts it over on the first chip.
  const [shade, setShade] = useState({ text: '', index: 0 });
  const shadeIndex = shade.text === input ? shade.index : 0;
  const [pickerShown, setPickerShown] = useState(0);
  const onPickerFit = useCallback((count: number): void => {
    setPickerShown(count);
    setShade((s) => (s.index < count ? s : { ...s, index: 0 }));
  }, []);
  const hasEnteredPopoverRef = useRef(false);
  const { arm, cancel: cancelCloseTimeout } = useDismissTimeout(() => setEmojiPickerOpen(false));

  // Linger 3s before the pointer first enters the popover, then a snappier 1s after.
  const startCloseTimeout = useCallback((): void => {
    arm(hasEnteredPopoverRef.current ? 1000 : 3000);
  }, [arm]);

  useEffect(() => {
    if (emojiPickerOpen) hasEnteredPopoverRef.current = false;
    else cancelCloseTimeout();
  }, [emojiPickerOpen, cancelCloseTimeout]);

  useEffect(() => {
    textareaRef.current?.focus();
  }, []);

  // Focus the input when a reply or a whisper's recipients are set, so you can just type.
  const toKey = to.join();
  useEffect(() => {
    if (reply?.id || toKey || editing?.id) textareaRef.current?.focus();
  }, [reply?.id, toKey, editing?.id]);

  function apply(result: ComposerResult): void {
    if (result === 'keep') return;
    if ('toast' in result) {
      showToast(result.toast);
      return;
    }
    if ('draft' in result) {
      const at = result.caret ?? result.draft.length;
      setText(result.draft);
      setCaret(at);
      setDismissed(false);
      const el = textareaRef.current;
      setTimeout(() => {
        el?.focus();
        el?.setSelectionRange(at, at);
      }, 0);
      return;
    }
    if ('roll' in result) {
      if (!target.roll!(result.roll, { to: w && to.length > 0 ? to : undefined, replyTo: reply?.id })) return showToast('Rolling too fast');
      writeDraft(draftKey, { text: '', replyToId: null });
      return;
    }
    if (!result.send && attachments.length === 0) return;
    const members = w ? (result.to ?? (to.length > 0 ? to : undefined)) : undefined;
    const sendOut = (t: string, replyTo?: string, image?: ChatImageMeta): void => target.send(t, { to: members, replyTo, image });
    if (attachments.length === 0) {
      sendOut(result.send, reply?.id);
    } else {
      // One image per message: sender grouping collapses the run into one
      // header, so a multi-image post still reads as a single post.
      attachments.forEach((image, i) =>
        sendOut(i === 0 ? result.send : '', i === 0 ? reply?.id : undefined, image),
      );
    }
    clearDraft(draftKey);
  }

  function submit(): void {
    if (editing) {
      target.revise(editing, input);
      endEdit(draftKey);
      return;
    }
    const text = input.trim();
    if (!text && attachments.length === 0) return;
    apply(submitCommand(text, ctx) ?? { send: text });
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
        updateAttachments((prev) =>
          prev.length >= MAX_CHAT_IMAGE_ATTACHMENTS || prev.some((a) => a.hash === result.image.hash)
            ? prev
            : [...prev, result.image],
        );
      }
    },
    [updateAttachments],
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

  function insertEmoji(emoji: string): void {
    const el = textareaRef.current;
    if (!el) {
      setText(insertIntoDraft(input, input.length, input.length, emoji).text);
      return;
    }
    const next = insertIntoDraft(el.value, el.selectionStart ?? el.value.length, el.selectionEnd ?? el.value.length, emoji);
    setText(next.text);
    setCaret(next.caret);

    // Put focus back and place the cursor after the inserted emoji.
    setTimeout(() => {
      el.focus();
      el.setSelectionRange(next.caret, next.caret);
    }, 0);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>): void {
    // The picker gets first refusal on the navigation keys, so Enter
    // completes a name instead of sending a half-typed one.
    if (picker) {
      const shown = Math.max(1, Math.min(pickerShown, picker.chips.length));
      const step = (dir: number): void => setShade({ text: input, index: (shadeIndex + dir + shown) % shown });
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        step(e.key === 'ArrowDown' ? 1 : -1);
        return;
      }
      if (e.key === 'Tab') {
        // Focus stays in the field whatever Tab does.
        e.preventDefault();
        if (picker.chips.length === 1) apply(picker.chips[0]!.pick('tab'));
        else step(e.shiftKey ? -1 : 1);
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        const chip = picker.chips[shadeIndex];
        if (chip) apply(chip.pick('enter'));
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setDismissed(true);
        return;
      }
    }

    // Escape unwinds one thing at a time, and consumes the event so the shell's
    // own Escape handling (fill-screen exit) doesn't also fire.
    if (e.key === 'Escape' && editing) {
      e.preventDefault();
      e.stopPropagation();
      endEdit(draftKey);
      return;
    }
    if (e.key === 'ArrowUp' && onEditLast && !editing && input === '' && attachments.length === 0) {
      e.preventDefault();
      onEditLast();
      return;
    }
    if (e.key === 'Escape' && reply) {
      e.preventDefault();
      e.stopPropagation();
      cancelReply();
      return;
    }
    if (w && to.length > 0 && input === '') {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        w.setTo([]);
        return;
      }
      if (e.key === 'Backspace') {
        e.preventDefault();
        w.setTo(to.slice(0, -1));
        return;
      }
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  }

  const docked = !!picker || !!reply || !!editing || to.length > 0;

  return (
    <div className="chat-composer">
      {!editing && attachments.length > 0 && (
        <div className="chat-attachments">
          {attachments.map((image) => (
            <div key={image.hash} className="chat-attachments__chip">
              <img src={chatImageUrl(image.hash, image.mime)} alt="" />
              <button
                type="button"
                className="icon-btn"
                onClick={() => updateAttachments((prev) => prev.filter((a) => a.hash !== image.hash))}
                aria-label="Remove image"
              >
                <X size={14} />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Docked onto the bar while a feature uses it, so the log makes room instead of being covered. */}
      {docked && (
        <div className="chat-composer__dock">
          {picker && (
            <MentionAutocomplete
              picker={picker}
              activeIndex={shadeIndex}
              onPick={(chip) => apply(chip.pick('click'))}
              onHover={(index) => setShade({ text: input, index })}
              onFit={onPickerFit}
            />
          )}
          {reply && (
            <ChatStrip
              className="chat-composer__reply"
              icon={<CornerUpLeft aria-hidden="true" />}
              label="Replying to"
              contentKey={`${reply.id}\n${reply.name}`}
            >
              <span className="chat-composer__reply-name" style={{ '--who': reply.color } as React.CSSProperties} data-fit>
                {reply.name}
              </span>
              <span className="chat-composer__reply-text">{reply.text}</span>
              <button type="button" className="whisper-pill__x" onClick={cancelReply} aria-label="Cancel reply">
                <X size={10} />
              </button>
            </ChatStrip>
          )}
          {editing && (
            <ChatStrip className="chat-composer__reply" icon={<Pencil aria-hidden="true" />} label="Editing message" contentKey={editing.id}>
              <span className="chat-composer__reply-text">{editing.text.slice(0, REPLY_EXCERPT_LEN)}</span>
              <button type="button" className="whisper-pill__x" onClick={() => endEdit(draftKey)} aria-label="Cancel edit">
                <X size={10} />
              </button>
            </ChatStrip>
          )}
          {w && <WhisperToRow to={to} candidates={w.candidates} onChange={w.setTo} />}
        </div>
      )}

      <div className="chat-panel__input-row">
        {!editing && (imagesEnabled || w) && (
          <button
            className="icon-btn emoji-trigger-btn"
            disabled={disabled}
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
            const done = completeShortcode(e.target.value, e.target.selectionStart ?? e.target.value.length);
            if (done) {
              apply(done);
              return;
            }
            setText(e.target.value);
            setCaret(e.target.selectionStart ?? e.target.value.length);
            setDismissed(false);
          }}
          onKeyDown={onKeyDown}
          // Moving the caret with the arrows/mouse changes which mention (if
          // any) is under it, so the picker has to re-evaluate on selection
          // changes too, not just on typing.
          onSelect={(e) => {
            const el = e.currentTarget;
            setCaret(el.selectionStart ?? el.value.length);
            setDismissed(false);
          }}
          onBlur={() => setDismissed(true)}
          // The paste EVENT, never navigator.clipboard.read(): GRANTED_PERMISSIONS
          // is deny-by-default and has no 'clipboard-read', so the async API is
          // silently refused. A paste with no image falls through untouched.
          onPaste={(e) => {
            if (!imagesEnabled || editing) return;
            const files = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith('image/'));
            if (files.length === 0) return;
            e.preventDefault();
            void attachFiles(files);
          }}
          placeholder={placeholder ?? (keyAccepted ? 'Invite code accepted!' : to.length > 0 ? `Whisper to ${toNames}…` : 'Message…')}
          disabled={disabled}
          maxLength={CHAT_MAX_LEN}
        />
        {target.room && !editing && to.length === 0 && speakState && (
          <button
            className="icon-btn emoji-trigger-btn speak-for-me-btn"
            disabled={disabled}
            onClick={() => writeSetting('speakForMe', speakState === 'off')}
            aria-pressed={speakState === 'on'}
            aria-label="Speak for me"
            title="Speak for me"
          >
            <AudioLines size={16} />
          </button>
        )}
        <button
          className="icon-btn emoji-trigger-btn chat-panel__emoji-btn"
          disabled={disabled}
          onClick={(e) => {
            setPickerAnchor(e.currentTarget.getBoundingClientRect());
            setEmojiPickerOpen((prev) => !prev);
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
          className="icon-btn send-btn"
          onClick={submit}
          aria-label="Send"
          disabled={disabled || (!input.trim() && attachments.length === 0)}
        >
          <SendHorizontal size={16} />
        </button>
      </div>

      {plusAnchor && (
        <ComposerPlusMenu
          anchorRect={plusAnchor}
          onClose={() => setPlusAnchor(null)}
          onAttach={imagesEnabled ? pickImages : undefined}
          whisper={w ? { to, candidates: w.candidates, onChange: w.setTo } : undefined}
        />
      )}

      {emojiPickerOpen && pickerAnchor && (
        <EmojiPickerPopover
          onSelectEmoji={(emoji) => {
            insertEmoji(emoji);
            setEmojiPickerOpen(false);
          }}
          onClose={() => setEmojiPickerOpen(false)}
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
