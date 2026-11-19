import { ChevronDown, GripVertical, MoreHorizontal, Plus } from 'lucide-react';
import type { SoundboardGroup, SoundboardLibraryClip } from '@chickadee/shared';
import { groupShareState } from '@chickadee/shared';
import { useDraft } from '../../hooks/useDraft';
import { useSoundboardBindings } from '../../hooks/useSoundboardBindings';
import { useSoundboardLibraryStatus } from '../../hooks/useSoundboardLibrary';
import {
  addFiles,
  clearAddError,
  groupToggleTurnsOn,
  renameGroup,
  toggleGroup,
  type SoundboardLibraryNotice,
} from '../../lib/soundboardLibrary';
import { contextMenuAnchor } from '../ContextMenu';
import { ClipDropZone, RowMessage } from './SoundboardClipDropZone';
import { Toggle } from './Toggle';

/** What every clip row needs from the manager, which owns the overlays, menus and drag. */
export interface RowContext {
  draggingHash: string | null;
  dragOverKey: string | null;
  onGripPointerDown: (hash: string, e: React.PointerEvent) => void;
  onEditAppearance: (hash: string) => void;
  onEditTrim: (hash: string) => void;
  onClipMenu: (hash: string, x: number, y: number) => void;
  renamingHash: string | null;
  onRenameClip: (hash: string | null) => void;
  notice: SoundboardLibraryNotice | null;
}

interface GroupGroupProps extends RowContext {
  addError?: string[];
  group: SoundboardGroup;
  clips: SoundboardLibraryClip[];
  disabled: boolean;
  onGroupMenu: (id: string, x: number, y: number) => void;
  renaming: boolean;
  onRenameGroup: (renaming: boolean) => void;
  onGroupGripPointerDown: (id: string, e: React.PointerEvent) => void;
  isGroupDragging: boolean;
  isCollapsed: boolean;
  onToggleCollapse: (collapsed?: boolean) => void;
}

export const groupRow = (id: string): string => `soundboard-group-${id}`;

export function GroupGroup({
  addError,
  group,
  clips,
  onGroupGripPointerDown,
  isGroupDragging,
  disabled,
  onGroupMenu,
  renaming,
  onRenameGroup,
  isCollapsed,
  onToggleCollapse,
  ...rowContext
}: GroupGroupProps): React.JSX.Element {
  const { adding } = useSoundboardLibraryStatus();
  const groupHotkey = useSoundboardBindings().groupHotkeys[group.id] ?? '';
  const name = useDraft(group.name, (next) => renameGroup(group.id, next), { onSettle: () => onRenameGroup(false) });

  // Derived from the clips, never stored, so the switch cannot disagree with them.
  // Never disabled by the cap: main fills as many as fit and reports the rest.
  const shareState = groupShareState(clips, group.id);
  const activeCount = clips.filter((c) => c.shared).length;
  const count =
    shareState === 'partial'
      ? `${activeCount} of ${clips.length} active`
      : `${clips.length} sound${clips.length === 1 ? '' : 's'}`;

  const { dragOverKey } = rowContext;
  const isGroupDropTarget = dragOverKey === group.id && isCollapsed;

  return (
    <div
      className={`soundboard-manager__group${isGroupDragging ? ' soundboard-manager__group--dragging' : ''}${isGroupDropTarget ? ' soundboard-manager__group--drop' : ''}${dragOverKey === `above:${group.id}` ? ' soundboard-manager__group--drop-before' : ''}${dragOverKey === `below:${group.id}` ? ' soundboard-manager__group--drop-after' : ''}`}
      data-soundboard-group-row={group.id}
      data-row={groupRow(group.id)}
      data-soundboard-group={group.id}
    >
      <div
        className="soundboard-manager__group-row"
        onContextMenu={(e) => {
          if (disabled) return;
          e.preventDefault();
          const { x, y } = contextMenuAnchor(e);
          onGroupMenu(group.id, x, y);
        }}
      >
        <button
          type="button"
          className="icon-btn icon-btn--20 soundboard-manager__collapse-btn"
          disabled={disabled}
          title={isCollapsed ? `Expand "${group.name}"` : `Collapse "${group.name}"`}
          aria-label={isCollapsed ? `Expand ${group.name}` : `Collapse ${group.name}`}
          aria-expanded={!isCollapsed}
          onClick={() => onToggleCollapse()}
        >
          <ChevronDown
            size={12}
            className={`soundboard-manager__collapse-chevron${isCollapsed ? ' soundboard-manager__collapse-chevron--collapsed' : ''}`}
          />
        </button>
        <span
          className={`soundboard-manager__grip${disabled ? ' soundboard-manager__grip--disabled' : ''}`}
          title="Drag to reorder this group. Order decides which hotkey positions its clips take."
          aria-label={`Drag group ${group.name}`}
          onPointerDown={(e) => onGroupGripPointerDown(group.id, e)}
        >
          <GripVertical size={14} />
        </span>
        {renaming ? (
          <input
            className="input mod-row__select"
            {...name.inputProps}
            disabled={disabled}
            autoFocus
            onFocus={(e) => e.target.select()}
          />
        ) : (
          <span className="soundboard-manager__group-name" title={group.name} onClick={() => onToggleCollapse()}>
            {group.name}
          </span>
        )}
        <span className="hint soundboard-manager__group-count">{count}</span>
        <span className="soundboard-manager__spacer" />
        <span className="soundboard-manager__key-slot">
          {groupHotkey && <kbd className="kbd soundboard-manager__kbd">{groupHotkey}</kbd>}
        </span>
        <button
          type="button"
          className="icon-btn"
          disabled={disabled || adding}
          title={`Add a sound to "${group.name}"`}
          aria-label={`Add a sound to ${group.name}`}
          onClick={() => {
            onToggleCollapse(false);
            addFiles(group.id);
          }}
        >
          <Plus size={14} />
        </button>
        {/* Hidden, not removed, when empty: the slot keeps the switches in one column. */}
        <span className="soundboard-manager__switch-slot">
          {shareState !== 'empty' && (
            <Toggle
              on={shareState === 'all'}
              mixed={shareState === 'partial'}
              disabled={disabled}
              label={`Share ${group.name}`}
              title={`${groupToggleTurnsOn(shareState) ? 'Share' : 'Retract'} "${group.name}"`}
              onClick={() => toggleGroup(group.id)}
            />
          )}
        </span>
        <button
          type="button"
          className="icon-btn"
          disabled={disabled}
          title="More"
          aria-label={`More actions for ${group.name}`}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            onGroupMenu(group.id, r.left, r.bottom);
          }}
        >
          <MoreHorizontal size={14} />
        </button>
      </div>

      {addError && <RowMessage lines={addError} onDismiss={clearAddError} />}
      {rowContext.notice?.at === group.id && (
        <RowMessage lines={[rowContext.notice.text]} title={rowContext.notice.title ?? rowContext.notice.text} />
      )}

      {!isCollapsed && (
        <ClipDropZone
          dropKey={group.id}
          clips={clips}
          disabled={disabled}
          {...rowContext}
        />
      )}
    </div>
  );
}
