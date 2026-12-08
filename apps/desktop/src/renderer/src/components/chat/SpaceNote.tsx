import { memo, useEffect, useState } from 'react';
import { Check, ChevronDown, Copy, Pencil, Pin } from 'lucide-react';
import { MAX_SPACE_NOTE_LEN, sanitizeSpaceNote, type SpaceInfo } from '@chickadee/shared';
import { useCopiedFlash } from '../../hooks/useCopiedFlash';
import { copyText } from '../../lib/clipboard';
import { tokenizeMessage } from '../../lib/chatText';
import { patchSpace } from '../../lib/spaceRecord';
import { editSpace } from '../../lib/spaces';

/** The note with its links live and none of chat's formatting, through chat's tokenizer so a link gets chat's host rules. */
const NoteText = memo(function NoteText({ note }: { note: string }): React.JSX.Element {
  return (
    <>
      {tokenizeMessage(note, '').map((token, i) =>
        token.t === 'link' ? (
          // target=_blank goes through main's setWindowOpenHandler, which hands http(s) to the OS browser.
          <a key={i} className="chat-link" href={token.href} target="_blank" rel="noreferrer noopener">
            {token.label}
          </a>
        ) : token.t === 'code' ? (
          `\`${token.v}\``
        ) : token.t === 'mention' ? (
          `@${token.name}`
        ) : (
          token.v
        ),
      )}
    </>
  );
});

/** The owner's editor, in the bar and in Space Settings → General. */
export function SpaceNoteEditor({
  note,
  onSave,
  onCancel,
}: {
  note: string;
  onSave: (note: string | null) => void;
  onCancel?: () => void;
}): React.JSX.Element {
  const [text, setText] = useState(note);
  const next = sanitizeSpaceNote(text);
  return (
    <div className="space-note-editor">
      <textarea
        className="input space-note-editor__input"
        aria-label="Pinned note"
        placeholder="Server address, rules, a schedule…"
        maxLength={MAX_SPACE_NOTE_LEN}
        value={text}
        autoFocus={!!onCancel}
        onChange={(e) => setText(e.target.value)}
      />
      <div className="space-note-editor__actions">
        <span className="hint">
          {text.length}/{MAX_SPACE_NOTE_LEN}
        </span>
        {onCancel && (
          <button className="seg-btn" onClick={onCancel}>
            Cancel
          </button>
        )}
        {note && (
          <button className="seg-btn" onClick={() => onSave(null)}>
            Remove
          </button>
        )}
        <button className="seg-btn seg-btn--primary" disabled={next === (note || null)} onClick={() => onSave(next)}>
          Save
        </button>
      </div>
    </div>
  );
}

/** The pinned note atop Space chat: folded to a chip over the log until opened, so it takes no line by default. */
export function SpaceNoteBar({ space, isOwner }: { space: SpaceInfo; isOwner: boolean }): React.JSX.Element | null {
  const [editing, setEditing] = useState(false);
  const [open, setOpen] = useState(false);
  const { copied, flash } = useCopiedFlash();
  const note = space.note ?? '';

  // Also while open, so an edit read live is not flagged later.
  useEffect(() => {
    if (open && note) patchSpace(space.id, { noteSeen: note });
  }, [open, note, space.id]);

  if (editing) {
    return (
      <div className="space-note">
        <SpaceNoteEditor
          note={note}
          onCancel={() => setEditing(false)}
          onSave={(next) => {
            editSpace(space.id, { note: next });
            setEditing(false);
          }}
        />
      </div>
    );
  }
  if (!note && !isOwner) return null;
  if (!note || !open) {
    return (
      <div className="space-note-pin">
        <button
          type="button"
          className={`space-note-pin__btn${note && space.noteSeen !== note ? ' space-note-pin__btn--new' : ''}`}
          aria-expanded={note ? false : undefined}
          onClick={() => (note ? setOpen(true) : setEditing(true))}
        >
          <Pin size={12} />
          {!note ? 'Pin a note' : space.noteSeen === note ? 'Pinned note' : space.noteSeen ? 'Note updated' : 'New note'}
          {note && <ChevronDown size={12} />}
        </button>
      </div>
    );
  }

  return (
    <div className="space-note">
      <Pin size={14} />
      <div className="scroll-host space-note__body">
        <div className="space-note__text">
          <NoteText note={note} />
        </div>
      </div>
      <button
        type="button"
        className="icon-btn icon-btn--20"
        aria-label={copied ? 'Copied' : 'Copy note'}
        title={copied ? 'Copied' : 'Copy note'}
        onClick={() => void flash(copyText(note).then(() => true))}
      >
        {copied ? <Check size={12} style={{ color: 'var(--green)' }} /> : <Copy size={12} />}
      </button>
      {isOwner && (
        <button type="button" className="icon-btn icon-btn--20" aria-label="Edit note" title="Edit note" onClick={() => setEditing(true)}>
          <Pencil size={12} />
        </button>
      )}
      <button type="button" className="icon-btn icon-btn--20" aria-label="Hide note" title="Hide note" aria-expanded onClick={() => setOpen(false)}>
        <ChevronDown size={14} className="space-note__chevron--open" />
      </button>
    </div>
  );
}
