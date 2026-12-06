import { memo, useEffect, useRef, useState } from 'react';
import { ChevronDown, Pencil, Pin } from 'lucide-react';
import { MAX_SPACE_NOTE_LEN, sanitizeSpaceNote, type SpaceInfo } from '@chickadee/shared';
import { tokenizeMessage } from '../../lib/chatText';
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

/** The pinned note atop Space chat: its first line, truncated, until the chevron opens the rest. */
export function SpaceNoteBar({ space, isOwner }: { space: SpaceInfo; isOwner: boolean }): React.JSX.Element | null {
  const [editing, setEditing] = useState(false);
  const [open, setOpen] = useState(false);
  const [clipped, setClipped] = useState(false);
  const lineRef = useRef<HTMLDivElement>(null);
  const note = space.note ?? '';
  const multiLine = note.includes('\n');

  // Only a one-line note needs measuring: whether it fits the bar decides the chevron.
  useEffect(() => {
    const line = lineRef.current;
    if (!line || multiLine) return;
    const observer = new ResizeObserver(() => setClipped(line.scrollWidth > line.clientWidth));
    observer.observe(line);
    return () => observer.disconnect();
  }, [note, multiLine, open, editing]);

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
  if (!note) {
    return isOwner ? (
      <div className="space-note-pin">
        <button type="button" className="space-note-pin__btn" onClick={() => setEditing(true)}>
          <Pin size={12} />
          Pin a note
        </button>
      </div>
    ) : null;
  }

  return (
    <div className="space-note">
      <Pin size={14} />
      {open ? (
        <div className="scroll-host space-note__body">
          <div className="space-note__text">
            <NoteText note={note} />
          </div>
        </div>
      ) : (
        <div ref={lineRef} className="space-note__line">
          <NoteText note={note.split('\n', 1)[0]} />
        </div>
      )}
      {isOwner && (
        <button type="button" className="icon-btn icon-btn--20" aria-label="Edit note" title="Edit note" onClick={() => setEditing(true)}>
          <Pencil size={12} />
        </button>
      )}
      {(multiLine || clipped) && (
        <button
          type="button"
          className="icon-btn icon-btn--20"
          aria-label={open ? 'Hide note' : 'Show note'}
          title={open ? 'Hide note' : 'Show note'}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <ChevronDown size={14} className={open ? 'space-note__chevron--open' : undefined} />
        </button>
      )}
    </div>
  );
}
