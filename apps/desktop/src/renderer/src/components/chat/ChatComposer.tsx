import { useCallback, useEffect, useRef, useState } from 'react';
import { CornerUpLeft, Plus, SendHorizontal, X } from 'lucide-react';
import { CHAT_MAX_LEN, type ChatImageMeta } from '@chickadee/shared';
import { MAX_CHAT_IMAGE_ATTACHMENTS, ingestChatImage } from '../../lib/chatImageIngest';
import { chatImageUrl } from '../../lib/chatImageUrl';
import { EmojiPickerPopover } from '../EmojiPickerPopover';
import { getRandomEmoji } from '../../lib/emojiData';
import { useDismissTimeout } from '../../hooks/useDismissTimeout';
import { showToast } from '../../lib/toasts';
import { insertIntoDraft, mentionPicker } from '../../lib/chatMentions';
import { commandPicker, submitCommand, type CommandContext, type ComposerResult } from '../../lib/chatCommands';
import { MentionAutocomplete } from './MentionAutocomplete';
import { useSetting } from '../../hooks/useSetting';
import type { WhisperCandidate } from '../../hooks/useWhisperCandidates';
import { WhisperToRow } from './WhisperToRow';
import { ComposerPlusMenu } from './ComposerPlusMenu';
import { ChatStrip } from './ChatStrip';
import { useSoundboardRests } from '../../hooks/useSoundboardRests';
import { BOARD_REST, type RestListener } from '../../lib/soundboardTriggers';
import type { ChatClip } from '../../lib/soundboardChatClips';
import { keyAcceptedLeft } from '../../lib/spaceKey';
import { clearDraft, readDraft, writeDraft } from '../../lib/chatDrafts';

/** Present only on a Room or Space channel, where a message can be whispered instead. */
export interface ComposerWhisper {
  /** The sticky recipients; empty sends openly. */
  to: string[];
  onToChange: (to: string[]) => void;
  candidates: WhisperCandidate[];
  /** On a Room channel `/w` offers only the room; the + menu still reaches the Space. */
  roomOnly: boolean;
  /** Members of the last thread whispered to us, for `/r`. */
  lastMembers: string[];
  onSend: (members: string[], text: string, replyTo?: string, image?: ChatImageMeta) => void;
}

/** Present only on the Room tab while the soundboard can play there, for `/sb`. */
export interface ComposerSoundboard {
  /** Read when the picker opens, so it needs no subscription. */
  clips: () => ChatClip[];
  play: (clip: ChatClip) => void;
  subscribeRests: (listener: RestListener) => () => void;
}

const NO_RECIPIENTS: string[] = [];

interface ChatComposerProps {
  onSend: (text: string, replyTo?: string, image?: ChatImageMeta) => void;
  /** Chat is off here: the draft stays, but nothing sends. */
  disabled: boolean;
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
  soundboard?: ComposerSoundboard;
  /** Given on the Room tab while reactions can be sent, for `/react`. */
  react?: (emoji: string) => void;
  /** Where the unsent text and staged images are kept across remounts. */
  draftKey: string;
  /** `/clear`: erase the shown channel's log on this device. */
  onClear: () => void;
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
  soundboard,
  react,
  draftKey,
  onClear,
}: ChatComposerProps): React.JSX.Element {
  // With chat off the To row is hidden and nothing whispers.
  const w = disabled ? undefined : whisper;
  const to = w?.to ?? NO_RECIPIENTS;
  const toNames = to.map((id) => w?.candidates.find((c) => c.userId === id)?.name ?? 'Someone').join(', ');
  const [input, setInput] = useState(() => readDraft(draftKey).text);
  const setText = (text: string): void => {
    setInput(text);
    writeDraft(draftKey, { text });
  };
  // A pure read, not a consumed flag, so StrictMode's double initializer agrees with itself.
  const [keyAccepted, setKeyAccepted] = useState(() => keyAcceptedLeft() > 0);
  useEffect(() => {
    if (!keyAccepted) return;
    const timer = setTimeout(() => setKeyAccepted(false), keyAcceptedLeft());
    return () => clearTimeout(timer);
  }, [keyAccepted]);
  const [attachments, setAttachments] = useState(() => readDraft(draftKey).attachments);
  const updateAttachments = useCallback(
    (fn: (prev: ChatImageMeta[]) => ChatImageMeta[]): void =>
      setAttachments((prev) => {
        const next = fn(prev);
        if (next !== prev) writeDraft(draftKey, { attachments: next });
        return next;
      }),
    [draftKey],
  );
  const [triggerEmoji, setTriggerEmoji] = useState('😊');
  const [chatSpellCheck] = useSetting('chatSpellCheck');
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerAnchor, setPickerAnchor] = useState<DOMRect | null>(null);
  const [plusAnchor, setPlusAnchor] = useState<DOMRect | null>(null);
  const restUntil = useSoundboardRests(soundboard?.subscribeRests);
  const resting = (ref: string): boolean => {
    const at = Date.now();
    return (restUntil[BOARD_REST] ?? 0) > at || (restUntil[ref] ?? 0) > at;
  };
  const ctx: CommandContext = {
    images: attachments.length > 0,
    clearLog: onClear,
    whisper: w && { to, candidates: w.candidates, roomOnly: w.roomOnly, lastMembers: w.lastMembers, setTo: w.onToChange },
    soundboard: soundboard && { clips: soundboard.clips, play: soundboard.play, isResting: resting },
    react,
  };
  // Closed on mount like a fresh field; any edit or caret move reopens it.
  const [caret, setCaret] = useState(0);
  const [dismissed, setDismissed] = useState(true);
  const found = dismissed ? null : (commandPicker(input, ctx) ?? mentionPicker(input, caret, memberNames, mentionColor));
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
    if (!result.send && attachments.length === 0) return;
    const members = result.to ?? (to.length > 0 ? to : null);
    const sendOut = (t: string, replyTo?: string, image?: ChatImageMeta): void =>
      members && w ? w.onSend(members, t, replyTo, image) : onSend(t, replyTo, image);
    if (attachments.length === 0) {
      sendOut(result.send, replyToId ?? undefined);
    } else {
      // One image per message: sender grouping collapses the run into one
      // header, so a multi-image post still reads as a single post.
      attachments.forEach((image, i) =>
        sendOut(i === 0 ? result.send : '', i === 0 ? (replyToId ?? undefined) : undefined, image),
      );
    }
    setInput('');
    setAttachments([]);
    clearDraft(draftKey);
    onCancelReply();
  }

  function submit(): void {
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

  const docked = !!picker || !!replyToId || to.length > 0;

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
                onClick={() => updateAttachments((prev) => prev.filter((a) => a.hash !== image.hash))}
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
          {picker && (
            <MentionAutocomplete
              picker={picker}
              activeIndex={shadeIndex}
              onPick={(chip) => apply(chip.pick('click'))}
              onHover={(index) => setShade({ text: input, index })}
              onFit={onPickerFit}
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
            if (!imagesEnabled) return;
            const files = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith('image/'));
            if (files.length === 0) return;
            e.preventDefault();
            void attachFiles(files);
          }}
          placeholder={placeholder ?? (keyAccepted ? 'Invite code accepted!' : to.length > 0 ? `Whisper to ${toNames}…` : 'Message…')}
          disabled={disabled}
          maxLength={CHAT_MAX_LEN}
        />
        <button
          className="emoji-trigger-btn chat-panel__emoji-btn"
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
        <span className="chat-panel__input-divider" aria-hidden="true" />
        <button
          className="send-btn"
          onClick={submit}
          aria-label="Send"
          disabled={disabled || (!input.trim() && attachments.length === 0)}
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
    </div>
  );
}
