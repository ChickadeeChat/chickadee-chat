import { useState } from 'react';
import { ChevronDown, GripVertical, MoreHorizontal, Pencil, Play, Plus, Square, X } from 'lucide-react';
import {
  PRONUNCIATIONS_MAX,
  PRONUNCIATION_GROUPS_MAX,
  PRONUNCIATION_GROUP_NAME_MAX,
  PRONUNCIATION_SAY_AS_MAX,
  PRONUNCIATION_SAY_AS_RE,
  PRONUNCIATION_WORD_MAX,
  PRONUNCIATION_WORD_RE,
  isPronunciationWord,
  type PronunciationItem,
} from '@chickadee/shared';
import { useDraft } from '../../hooks/useDraft';
import { useRowDrag, type DropOver } from '../../hooks/useRowDrag';
import { useSetting } from '../../hooks/useSetting';
import { LOOSE_ID, addGroup, addWord, editWord, itemId, moveItem, removeGroup, removeWord, renameGroup, sections, setCollapsed } from '../../lib/pronunciationList';
import { readSetting } from '../../lib/settings';
import { stopSpeechPreview, testPackVoice, testWindowsVoice, useSpeechPreview } from '../../lib/speechPreview';
import { useSpeechStatus } from '../../lib/speechStatus';
import { ContextMenu, contextMenuAnchor } from '../ContextMenu';
import { SettingsCard } from './SettingsCard';
import { statClass } from './SoundboardManager';
import { ROWS } from './settingsRows';

type Word = { word: string; sayAs: string };
type Menu = { kind: 'word' | 'group'; id: string; x: number; y: number };

const wordError = (word: string, others: readonly Word[]): string | null =>
  !PRONUNCIATION_WORD_RE.test(word)
    ? "Letters, digits, _ and ' only"
    : others.some((e) => e.word.toLowerCase() === word.toLowerCase())
      ? 'Already listed'
      : null;

const sayAsError = (sayAs: string): string | null =>
  sayAs.length > PRONUNCIATION_SAY_AS_MAX || !PRONUNCIATION_SAY_AS_RE.test(sayAs) ? 'Letters, spaces and - only' : null;

interface Ctx {
  list: PronunciationItem[];
  setList: (next: PronunciationItem[]) => void;
  draggingId: string | null;
  over: DropOver | null;
  onGrip: (id: string, e: React.PointerEvent) => void;
  editing: string | null;
  setEditing: (id: string | null) => void;
  openMenu: (kind: Menu['kind'], id: string, x: number, y: number) => void;
}

function Grip({ id, label, title, className, ctx }: { id: string; label: string; title: string; className: string; ctx: Ctx }): React.JSX.Element {
  return (
    <span
      className={className}
      title={title}
      aria-label={`Drag ${label}`}
      onPointerDown={(e) => {
        e.preventDefault(); // no native drag, no text selection
        // Rows are keyed by position, so an open edit commits before its row can hold another word.
        (document.activeElement as HTMLElement | null)?.blur();
        ctx.onGrip(id, e);
      }}
    >
      <GripVertical size={14} />
    </span>
  );
}

function WordRow({ entry, ctx }: { entry: Word; ctx: Ctx }): React.JSX.Element {
  const packReady = useSpeechStatus((s) => s?.pack.state === 'ready');
  const id = itemId(entry);
  const editing = ctx.editing === id;
  const others = ctx.list.filter(isPronunciationWord).filter((e) => e !== entry);
  const word = useDraft(
    entry.word,
    (next) => {
      ctx.setList(editWord(ctx.list, id, { word: next }));
      // Tabbing Word to Say as stays in edit: the row's id follows the word.
      if (next !== entry.word) ctx.setEditing(itemId({ word: next, sayAs: entry.sayAs }));
    },
    { validate: (w) => wordError(w, others) },
  );
  const sayAs = useDraft(entry.sayAs, (next) => ctx.setList(editWord(ctx.list, id, { sayAs: next })), { validate: sayAsError });
  const testKey = `pron:${id}`;
  const testing = useSpeechPreview(testKey);
  const test = (): void => {
    if (testing) stopSpeechPreview();
    else if (packReady) testPackVoice(testKey, readSetting('speakForMeVoice'), entry.sayAs);
    else testWindowsVoice(testKey, readSetting('voicePreference'), entry.sayAs);
  };
  const { draggingId, over } = ctx;
  return (
    <div
      className={`soundboard-manager__clip-row${draggingId === id ? ' soundboard-manager__clip-row--dragging' : ''}${over?.id === id ? (over.after ? ' pronunciations__row--drop-after' : ' soundboard-manager__clip-row--drop') : ''}`}
      // Not a target while a group drags, so the hit-test falls through to the whole section.
      data-pron={draggingId?.startsWith('g:') ? undefined : id}
      onContextMenu={(e) => {
        e.preventDefault();
        const { x, y } = contextMenuAnchor(e);
        ctx.openMenu('word', id, x, y);
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node) && editing) ctx.setEditing(null);
      }}
    >
      <Grip id={id} label={entry.word} title="Drag to reorder or move to another group" className="soundboard-manager__grip soundboard-manager__clip-grip" ctx={ctx} />
      {editing ? (
        <>
          <input className="input pronunciations__input" maxLength={PRONUNCIATION_WORD_MAX} aria-label="Word" title={word.error ?? undefined} autoFocus {...word.inputProps} />
          <input className="input pronunciations__input" maxLength={PRONUNCIATION_SAY_AS_MAX} aria-label="Say as" title={sayAs.error ?? undefined} {...sayAs.inputProps} />
        </>
      ) : (
        <>
          <span className="soundboard-manager__clip-name" title={entry.word} onClick={() => ctx.setEditing(id)}>
            {entry.word}
          </span>
          <span className="soundboard-manager__spacer" />
          <span className="pronunciations__say" title={entry.sayAs}>
            {entry.sayAs}
          </span>
        </>
      )}
      <button type="button" className="icon-btn" aria-label={testing ? `Stop testing ${entry.word}` : `Test ${entry.word}`} onClick={test}>
        {testing ? <Square size={14} /> : <Play size={14} />}
      </button>
      <button
        type="button"
        className="icon-btn soundboard-manager__more"
        title="More"
        aria-label={`More actions for ${entry.word}`}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          ctx.openMenu('word', id, r.left, r.bottom);
        }}
      >
        <MoreHorizontal size={14} />
      </button>
    </div>
  );
}

function NewWordRow({ list, groupId, onDone }: { list: PronunciationItem[]; groupId: string; onDone: (next: PronunciationItem[] | null) => void }): React.JSX.Element {
  const [word, setWord] = useState('');
  const [sayAs, setSayAs] = useState('');
  const say = sayAs.trim();
  const wErr = wordError(word, list.filter(isPronunciationWord));
  const sErr = say === '' ? 'Say as is required' : sayAsError(say);
  const error = word === '' ? null : (wErr ?? sErr);
  const ready = wErr === null && sErr === null;
  const add = (): void => onDone(addWord(list, { word, sayAs: say }, groupId || undefined));
  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (e.key === 'Enter' && ready) add();
    else if (e.key === 'Escape') onDone(null);
  };
  return (
    <div
      className="soundboard-manager__clip-row"
      onBlur={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node)) return;
        if (ready) add();
        else onDone(null);
      }}
    >
      <span className="soundboard-manager__grip soundboard-manager__clip-grip pronunciations__slot" aria-hidden>
        <GripVertical size={14} />
      </span>
      <input className="input pronunciations__input" maxLength={PRONUNCIATION_WORD_MAX} placeholder="Word" aria-label="Word" title={error ?? undefined} autoFocus value={word} onChange={(e) => setWord(e.target.value)} onKeyDown={onKeyDown} />
      <input className="input pronunciations__input" maxLength={PRONUNCIATION_SAY_AS_MAX} placeholder="Say as" aria-label="Say as" title={error ?? undefined} value={sayAs} onChange={(e) => setSayAs(e.target.value)} onKeyDown={onKeyDown} />
    </div>
  );
}

interface HeaderProps {
  ctx: Ctx;
  name: string;
  count: number;
  collapsed: boolean;
  renaming: boolean;
  setRenaming: (id: string | null) => void;
  setAdding: (id: string | null) => void;
}

function GroupHeader({ ctx, name, count, collapsed, renaming, setRenaming, setAdding }: HeaderProps): React.JSX.Element {
  const id = itemId({ group: name });
  const draft = useDraft(name, (next) => ctx.setList(renameGroup(ctx.list, id, next)), {
    validate: (n) => (n.toLowerCase() !== name.toLowerCase() && ctx.list.some((it) => !isPronunciationWord(it) && it.group.toLowerCase() === n.toLowerCase()) ? 'Already listed' : null),
    onSettle: () => setRenaming(null),
  });
  const toggle = (): void => ctx.setList(setCollapsed(ctx.list, id, !collapsed));
  const full = ctx.list.filter(isPronunciationWord).length >= PRONUNCIATIONS_MAX;
  return (
    <div
      className="soundboard-manager__group-row"
      onContextMenu={(e) => {
        e.preventDefault();
        const { x, y } = contextMenuAnchor(e);
        ctx.openMenu('group', id, x, y);
      }}
    >
      <button
        type="button"
        className="icon-btn icon-btn--20 soundboard-manager__collapse-btn"
        title={collapsed ? `Expand "${name}"` : `Collapse "${name}"`}
        aria-label={collapsed ? `Expand ${name}` : `Collapse ${name}`}
        aria-expanded={!collapsed}
        onClick={toggle}
      >
        <ChevronDown size={12} className={`soundboard-manager__collapse-chevron${collapsed ? ' soundboard-manager__collapse-chevron--collapsed' : ''}`} />
      </button>
      <Grip id={id} label={`group ${name}`} title="Drag to reorder this group" className="soundboard-manager__grip" ctx={ctx} />
      {renaming ? (
        <input
          className="input mod-row__select"
          maxLength={PRONUNCIATION_GROUP_NAME_MAX}
          aria-label="Group name"
          title={draft.error ?? undefined}
          {...draft.inputProps}
          autoFocus
          onFocus={(e) => e.target.select()}
        />
      ) : (
        <span className="soundboard-manager__group-name" title={name} onClick={toggle}>
          {name}
        </span>
      )}
      <span className="hint soundboard-manager__group-count">
        {count} word{count === 1 ? '' : 's'}
      </span>
      <span className="soundboard-manager__spacer" />
      <button
        type="button"
        className="icon-btn"
        disabled={full}
        title={full ? `${PRONUNCIATIONS_MAX} is the limit` : `Add a word to "${name}"`}
        aria-label={`Add a word to ${name}`}
        onClick={() => {
          if (collapsed) ctx.setList(setCollapsed(ctx.list, id, false));
          setAdding(id);
        }}
      >
        <Plus size={14} />
      </button>
      <button
        type="button"
        className="icon-btn"
        title="More"
        aria-label={`More actions for ${name}`}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          ctx.openMenu('group', id, r.left, r.bottom);
        }}
      >
        <MoreHorizontal size={14} />
      </button>
    </div>
  );
}

function UngroupedHeader({ count, full, setAdding }: { count: number; full: boolean; setAdding: (id: string | null) => void }): React.JSX.Element {
  const [collapsed, setCollapsedSetting] = useSetting('pronunciationsUngroupedCollapsed');
  const toggle = (): void => setCollapsedSetting(!collapsed);
  return (
    <div className="soundboard-manager__group-row">
      <button
        type="button"
        className="icon-btn icon-btn--20 soundboard-manager__collapse-btn"
        title={collapsed ? 'Expand "Ungrouped"' : 'Collapse "Ungrouped"'}
        aria-label={collapsed ? 'Expand Ungrouped' : 'Collapse Ungrouped'}
        aria-expanded={!collapsed}
        onClick={toggle}
      >
        <ChevronDown size={12} className={`soundboard-manager__collapse-chevron${collapsed ? ' soundboard-manager__collapse-chevron--collapsed' : ''}`} />
      </button>
      <span className="soundboard-manager__grip pronunciations__slot" aria-hidden>
        <GripVertical size={14} />
      </span>
      <span className="soundboard-manager__group-name pronunciations__ungrouped" onClick={toggle}>
        Ungrouped
      </span>
      <span className="hint soundboard-manager__group-count">
        {count} word{count === 1 ? '' : 's'}
      </span>
      <span className="soundboard-manager__spacer" />
      <button
        type="button"
        className="icon-btn"
        disabled={full}
        title={full ? `${PRONUNCIATIONS_MAX} is the limit` : 'Add a word'}
        aria-label="Add a word to Ungrouped"
        onClick={() => {
          if (collapsed) setCollapsedSetting(false);
          setAdding('');
        }}
      >
        <Plus size={14} />
      </button>
      <span className="icon-btn pronunciations__slot" aria-hidden />
    </div>
  );
}

function AddGroup({ list, setList }: { list: PronunciationItem[]; setList: (next: PronunciationItem[]) => void }): React.JSX.Element {
  const [name, setName] = useState('');
  const trimmed = name.trim();
  const ready = trimmed !== '' && !list.some((it) => !isPronunciationWord(it) && it.group.toLowerCase() === trimmed.toLowerCase());
  const add = (): void => {
    if (!ready) return;
    setList(addGroup(list, trimmed));
    setName('');
  };
  return (
    <>
      <input
        className="input pronunciations__group-input"
        maxLength={PRONUNCIATION_GROUP_NAME_MAX}
        placeholder="New group name"
        aria-label="New group name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') add();
        }}
      />
      <button type="button" className="seg-btn" disabled={!ready} onClick={add}>
        Add group
      </button>
    </>
  );
}

function AddWord({ list, setList }: { list: PronunciationItem[]; setList: (next: PronunciationItem[]) => void }): React.JSX.Element {
  const [word, setWord] = useState('');
  const [sayAs, setSayAs] = useState('');
  const say = sayAs.trim();
  const error = word === '' ? null : (wordError(word, list.filter(isPronunciationWord)) ?? (say === '' ? null : sayAsError(say)));
  const ready = word !== '' && say !== '' && error === null;
  const add = (): void => {
    if (!ready) return;
    setList(addWord(list, { word, sayAs: say }));
    setWord('');
    setSayAs('');
  };
  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (e.key === 'Enter') add();
  };
  return (
    <>
      <input className="input" maxLength={PRONUNCIATION_WORD_MAX} placeholder="Word" aria-label="Word" title={error ?? undefined} value={word} onChange={(e) => setWord(e.target.value)} onKeyDown={onKeyDown} />
      <input className="input" maxLength={PRONUNCIATION_SAY_AS_MAX} placeholder="Say as" aria-label="Say as" title={error ?? undefined} value={sayAs} onChange={(e) => setSayAs(e.target.value)} onKeyDown={onKeyDown} />
      <button type="button" className="seg-btn" disabled={!ready} onClick={add}>
        Add word
      </button>
    </>
  );
}

export function PronunciationsCard(): React.JSX.Element {
  const [list, setList] = useSetting('pronunciations');
  const [looseCollapsed] = useSetting('pronunciationsUngroupedCollapsed');
  const [editing, setEditing] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const { draggingId, over, onPointerDown } = useRowDrag('data-pron', (id, _before, target) => setList(moveItem(list, id, target)));
  const ctx: Ctx = {
    list,
    setList,
    draggingId,
    over,
    onGrip: onPointerDown!,
    editing,
    setEditing,
    openMenu: (kind, id, x, y) => setMenu({ kind, id, x, y }),
  };
  const { loose, groups } = sections(list);
  const words = loose.length + groups.reduce((n, g) => n + g.words.length, 0);
  const full = words >= PRONUNCIATIONS_MAX;

  const counts = (
    <span className="soundboard-manager__counts">
      <strong className={statClass(words, PRONUNCIATIONS_MAX)}>{words}</strong> / {PRONUNCIATIONS_MAX} words ·{' '}
      <strong className={statClass(groups.length, PRONUNCIATION_GROUPS_MAX)}>{groups.length}</strong> / {PRONUNCIATION_GROUPS_MAX} groups
    </span>
  );

  const newRow = (groupId: string): React.JSX.Element | null =>
    adding === groupId ? (
      <NewWordRow
        list={list}
        groupId={groupId}
        onDone={(next) => {
          if (next) setList(next);
          setAdding(null);
        }}
      />
    ) : null;

  const wordDrag = draggingId?.startsWith('w:') === true;
  // dropId is the section's data-pron: a word dropped anywhere in it appends, a group lands before or after it.
  const section = (dropId: string, header: React.JSX.Element, entries: Word[], addId: string, collapsed: boolean): React.JSX.Element => {
    const hit = over?.id === dropId;
    const groupDrop = hit && !wordDrag ? ` soundboard-manager__group--drop-${over.after || dropId === LOOSE_ID ? 'after' : 'before'}` : '';
    return (
      <div
        key={dropId}
        data-pron={dropId}
        className={`soundboard-manager__group${draggingId === dropId ? ' soundboard-manager__group--dragging' : ''}${groupDrop}${hit && wordDrag && collapsed ? ' soundboard-manager__group--drop' : ''}`}
      >
        {header}
        {!collapsed && (
          <div className={`soundboard-manager__clips${hit && wordDrag ? ' soundboard-manager__clips--drop' : ''}`}>
            {entries.length === 0 && adding !== addId && (
              <p className="hint soundboard-manager__empty-hint">{list.length === 0 ? 'No words yet.' : 'Drag words here.'}</p>
            )}
            {entries.map((e, i) => (
              // By position: a word key would remount the row mid-edit when the word is renamed.
              <WordRow key={i} entry={e} ctx={ctx} />
            ))}
            {newRow(addId)}
          </div>
        )}
      </div>
    );
  };

  const menuWord = menu?.kind === 'word' ? menu : null;
  const menuGroup = menu?.kind === 'group' ? menu : null;

  return (
    <SettingsCard id="section-pronunciations" wide action={counts}>
      <span className="hint">{ROWS.pronunciations.hint}</span>
      {/* One grid, so both buttons share the auto column and line up at one width. */}
      <div className="pronunciations__adders">
        {groups.length < PRONUNCIATION_GROUPS_MAX && <AddGroup list={list} setList={setList} />}
        {!full && <AddWord list={list} setList={setList} />}
      </div>
      {(loose.length > 0 || groups.length === 0) &&
        section(LOOSE_ID, <UngroupedHeader count={loose.length} full={full} setAdding={setAdding} />, loose, '', looseCollapsed)}
      {groups.map((g) => {
        const id = itemId({ group: g.name });
        return section(
          id,
          <GroupHeader ctx={ctx} name={g.name} count={g.words.length} collapsed={g.collapsed} renaming={renaming === id} setRenaming={setRenaming} setAdding={setAdding} />,
          g.words,
          id,
          g.collapsed,
        );
      })}

      {menuWord && (
        <ContextMenu x={menuWord.x} y={menuWord.y} nested onClose={() => setMenu(null)}>
          <button
            className="menu-item"
            onClick={() => {
              setEditing(menuWord.id);
              setMenu(null);
            }}
          >
            <Pencil size={14} />
            Edit
          </button>
          <hr className="menu-divider" />
          <button
            className="menu-item menu-item--danger"
            onClick={() => {
              setList(removeWord(list, menuWord.id));
              setMenu(null);
            }}
          >
            <X size={14} />
            Remove
          </button>
        </ContextMenu>
      )}
      {menuGroup && (
        <ContextMenu x={menuGroup.x} y={menuGroup.y} nested onClose={() => setMenu(null)}>
          <button
            className="menu-item"
            onClick={() => {
              setRenaming(menuGroup.id);
              setMenu(null);
            }}
          >
            <Pencil size={14} />
            Rename
          </button>
          <hr className="menu-divider" />
          <button
            className="menu-item menu-item--danger"
            onClick={() => {
              setList(removeGroup(list, menuGroup.id));
              setMenu(null);
            }}
          >
            <X size={14} />
            Remove group
          </button>
        </ContextMenu>
      )}
    </SettingsCard>
  );
}
