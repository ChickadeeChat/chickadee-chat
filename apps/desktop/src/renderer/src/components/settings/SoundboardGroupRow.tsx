import { useEffect, useState } from 'react';
import { AlertTriangle, ChevronDown, GripVertical, Pencil, Plus, Trash2 } from 'lucide-react';
import type { SoundboardGroup, SoundboardLibraryClip } from '@chickadee/shared';
import { groupShareState } from '@chickadee/shared';
import { useDismissTimeout } from '../../hooks/useDismissTimeout';
import { ClipDropZone } from './SoundboardClipDropZone';

export interface DragContext {
  draggingHash: string | null;
  dragOverKey: string | null;
  onGripPointerDown: (hash: string, e: React.PointerEvent) => void;
}

interface GroupGroupProps extends DragContext {
  group: SoundboardGroup;
  clips: SoundboardLibraryClip[];
  disabled: boolean;
  soundboardVolume: number;
  /** Why activating ONE more clip is blocked, or null. Library-wide, so it's the same string for every row. */
  clipBlockedReason: string | null;
  showColor: boolean;
  onAddFiles: (groupId?: string) => void;
  onAddFilesFromPaths: (paths: string[], groupId?: string) => void;
  isAddingFiles: boolean;
  onRemoveClip: (hash: string) => void;
  onRenameClip: (hash: string, name: string) => void;
  /** Open the icon picker for this clip. Owned by SoundboardManager so the picker renders outside every drop-target subtree. */
  onEditIcon: (hash: string) => void;
  /** Open the color picker for this clip. Owned by SoundboardManager so the picker renders outside every drop-target subtree. */
  onEditColor: (hash: string) => void;
  /** Open the trim editor for this clip, owned by SoundboardManager for the same reason. */
  onEditTrim: (hash: string) => void;
  onRenameGroup: (id: string, name: string) => void;
  onDeleteGroup: (id: string) => void;
  onSetClipShared: (hash: string, shared: boolean) => void;
  onSetGroupShared: (id: string, shared: boolean) => void;
  /** The last group can't cascade its clips anywhere, so deleting it takes them with it. */
  isLastGroup: boolean;
  onGroupGripPointerDown: (id: string, e: React.PointerEvent) => void;
  isGroupDragging: boolean;
  isCollapsed: boolean;
  onToggleCollapse: (collapsed?: boolean) => void;
}

export function GroupGroup({
  group,
  clips,
  onGroupGripPointerDown,
  isGroupDragging,
  disabled,
  soundboardVolume,
  clipBlockedReason,
  showColor,
  onAddFiles,
  onAddFilesFromPaths,
  isAddingFiles,
  onRemoveClip,
  onRenameClip,
  onEditIcon,
  onEditColor,
  onEditTrim,
  onRenameGroup,
  onDeleteGroup,
  onSetClipShared,
  onSetGroupShared,
  isLastGroup,
  isCollapsed,
  onToggleCollapse,
  ...dragContext
}: GroupGroupProps): React.JSX.Element {
  const [name, setName] = useState(group.name);
  const [isEditingName, setIsEditingName] = useState(false);
  const [deleteArmed, setDeleteArmed] = useState(false);
  const { arm: armDelete, cancel: cancelArmDelete } = useDismissTimeout(() => setDeleteArmed(false));
  // Deleting the last group has nowhere to cascade to, so its clips go with
  // it — a different enough outcome to say so on the button itself, not only in
  // the title a hover would reveal.
  const deleteDestroysClips = isLastGroup && clips.length > 0;

  // Keep the local edit buffer in sync with confirmed renames (incl. this
  // device's own, once the main-process round trip lands) or another source
  // (there is none today, but this keeps the field from ever drifting stale).
  useEffect(() => {
    setName(group.name);
  }, [group.name]);

  function commitRename(): void {
    const trimmed = name.trim();
    if (trimmed && trimmed !== group.name) onRenameGroup(group.id, trimmed);
    else setName(group.name);
    setIsEditingName(false);
  }

  function cancelRename(): void {
    setName(group.name);
    setIsEditingName(false);
  }

  // Arm-then-confirm (mirrors the sidebar's Delete/Leave Space button):
  // one click grows this into a labeled danger state instead of a native
  // window.confirm(); a second click within the window (or the timeout
  // lapsing) resolves it.
  function handleDeleteClick(): void {
    if (deleteArmed) {
      cancelArmDelete();
      setDeleteArmed(false);
      onDeleteGroup(group.id);
    } else {
      setDeleteArmed(true);
      armDelete(4000);
    }
  }

  // Derived from the clips, never stored: a group is order plus this bulk
  // switch, so "Active" has to mean "all of these are", not a flag that can
  // disagree with them. **Only a fully-inactive group turns ON** — anything
  // partly lit turns fully off, the way a tri-state checkbox behaves: the
  // button reads as one switch, and "some are on" is nearer on than off. It is
  // never disabled by the cap: main fills as many as fit and reports the rest,
  // so a group too big for the free slots still activates as far as it can
  // (landing on Partial, from which one more click clears it).
  const shareState = groupShareState(clips, group.id);
  const shareTurnsOn = shareState === 'none';
  const shareLabel = shareState === 'all' ? 'Active' : shareState === 'partial' ? 'Partial' : 'Inactive';
  const shareClass = `seg-btn soundboard-manager__state-btn seg-btn--soundboard-${shareLabel.toLowerCase()}`;

  const isGroupDropTarget = dragContext.dragOverKey === group.id && isCollapsed;

  return (
    <div
      className={`soundboard-manager__group${isGroupDragging ? ' soundboard-manager__group--dragging' : ''}${isGroupDropTarget ? ' soundboard-manager__group--drop' : ''}`}
      data-soundboard-group-row={group.id}
      data-soundboard-group={group.id}
    >
      <div className="mod-row">
        <button
          type="button"
          className="soundboard-manager__collapse-btn"
          disabled={disabled}
          title={isCollapsed ? `Expand "${group.name}"` : `Collapse "${group.name}"`}
          aria-label={isCollapsed ? `Expand ${group.name}` : `Collapse ${group.name}`}
          aria-expanded={!isCollapsed}
          onClick={() => onToggleCollapse()}
        >
          <ChevronDown
            size={14}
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
        {isEditingName ? (
          <input
            className="input mod-row__select"
            value={name}
            disabled={disabled}
            autoFocus
            onFocus={(e) => e.target.select()}
            onChange={(e) => setName(e.target.value)}
            onBlur={commitRename}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
              else if (e.key === 'Escape') cancelRename();
            }}
          />
        ) : (
          <span className="soundboard-manager__group-title">
            <span
              className="soundboard-manager__group-name"
              title={group.name}
              onClick={() => onToggleCollapse()}
            >
              {group.name}
            </span>
            <button
              type="button"
              className="icon-btn icon-btn--sm soundboard-manager__rename-btn"
              disabled={disabled}
              title={`Rename group "${group.name}"`}
              aria-label={`Rename group ${group.name}`}
              onClick={(e) => {
                e.stopPropagation();
                setIsEditingName(true);
              }}
            >
              <Pencil size={13} />
            </button>
          </span>
        )}
        <span className="hint soundboard-manager__count">
          {clips.length} clip{clips.length === 1 ? '' : 's'}
        </span>
        {/* Add and Delete are icon-only: the catalog is one of two columns now, and
            "Add Sound" + "Delete" as text left almost nothing for the group
            name. Both keep their titles, and Delete still expands to a labelled
            danger state when armed — a bare icon is no place to confirm. */}
        <button
          type="button"
          className="icon-btn icon-btn--sm"
          disabled={disabled || isAddingFiles}
          title={`Add a sound to "${group.name}"`}
          aria-label={`Add a sound to ${group.name}`}
          onClick={() => {
            onToggleCollapse(false);
            onAddFiles(group.id);
          }}
        >
          <Plus size={14} strokeWidth={2.5} />
        </button>
        {shareState !== 'empty' && (
          <button
            type="button"
            className={shareClass}
            disabled={disabled}
            title={`${shareTurnsOn ? 'Share' : 'Retract'} every sound in "${group.name}"`}
            onClick={() => onSetGroupShared(group.id, shareTurnsOn)}
          >
            <span>{shareLabel}</span>
          </button>
        )}
        <button
          type="button"
          className={deleteArmed ? 'seg-btn seg-btn--armed-danger' : 'icon-btn icon-btn--sm soundboard-manager__remove-btn'}
          disabled={disabled}
          title={
            deleteArmed
              ? undefined
              : isLastGroup
                ? `Delete "${group.name}"? It's your last group, so its ${clips.length} sound${clips.length === 1 ? '' : 's'} are deleted with it.`
                : `Delete group "${group.name}"? Its clips move to the first group.`
          }
          aria-label={`Delete group ${group.name}`}
          onClick={handleDeleteClick}
        >
          {deleteArmed ? (
            <>
              <AlertTriangle size={12} />
              <span>{deleteDestroysClips ? 'Delete sounds?' : 'Confirm?'}</span>
            </>
          ) : (
            <Trash2 size={14} />
          )}
        </button>
      </div>

      {!isCollapsed && (
        <ClipDropZone
          dropKey={group.id}
          clips={clips}
          disabled={disabled}
          soundboardVolume={soundboardVolume}
          onAddFilesFromPaths={onAddFilesFromPaths}
          onRemoveClip={onRemoveClip}
          onRenameClip={onRenameClip}
          onEditIcon={onEditIcon}
          onEditColor={onEditColor}
          onEditTrim={onEditTrim}
          onSetClipShared={onSetClipShared}
          blockedReason={clipBlockedReason}
          showColor={showColor}
          {...dragContext}
        />
      )}
    </div>
  );
}

