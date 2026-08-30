import { useEffect, useState } from 'react';
import { AlertTriangle, GripVertical, Pencil } from 'lucide-react';
import type { SoundboardCategory, SoundboardLibraryClip } from '@chickadee/shared';
import { UNCATEGORIZED_CATEGORY_ID, categoryShareState } from '@chickadee/shared';
import { useDismissTimeout } from '../../hooks/useDismissTimeout';
import type { ClipPositionBinding } from '../../lib/soundboardPositions';
import { ClipDropZone } from './SoundboardClipDropZone';

export interface DragContext {
  draggingHash: string | null;
  dragOverKey: string | null;
  onGripPointerDown: (hash: string, e: React.PointerEvent) => void;
}

interface CategoryGroupProps extends DragContext {
  category: SoundboardCategory;
  clips: SoundboardLibraryClip[];
  disabled: boolean;
  soundboardVolume: number;
  /** Why activating this WHOLE category is blocked, or null — a different question from one clip's. */
  blockedReason: string | null;
  /** Why activating ONE more clip is blocked, or null. Library-wide, so it's the same string for every row. */
  clipBlockedReason: string | null;
  onAddFiles: (categoryId?: string) => void;
  onAddFilesFromPaths: (paths: string[], categoryId?: string) => void;
  isAddingFiles: boolean;
  onRemoveClip: (hash: string) => void;
  onRenameClip: (hash: string, name: string) => void;
  /** Open the icon picker for this clip. Owned by SoundboardManager so the picker renders outside every drop-target subtree. */
  onEditIcon: (hash: string) => void;
  /** Open the color picker for this clip. Owned by SoundboardManager so the picker renders outside every drop-target subtree. */
  onEditColor: (hash: string) => void;
  onRenameCategory: (id: string, name: string) => void;
  onDeleteCategory: (id: string) => void;
  onSetClipShared: (hash: string, shared: boolean) => void;
  onSetCategoryShared: (id: string, shared: boolean) => void;
  onCategoryGripPointerDown: (id: string, e: React.PointerEvent) => void;
  positionBindings: Record<string, ClipPositionBinding>;
  onBindPositionKey: (position: number, key: string) => void;
  isCategoryDragging: boolean;
}

export function CategoryGroup({
  category,
  clips,
  positionBindings,
  onBindPositionKey,
  onCategoryGripPointerDown,
  isCategoryDragging,
  disabled,
  soundboardVolume,
  blockedReason,
  clipBlockedReason,
  onAddFiles,
  onAddFilesFromPaths,
  isAddingFiles,
  onRemoveClip,
  onRenameClip,
  onEditIcon,
  onEditColor,
  onRenameCategory,
  onDeleteCategory,
  onSetClipShared,
  onSetCategoryShared,
  ...dragContext
}: CategoryGroupProps): React.JSX.Element {
  const [name, setName] = useState(category.name);
  const [isEditingName, setIsEditingName] = useState(false);
  const [deleteArmed, setDeleteArmed] = useState(false);
  const { arm: armDelete, cancel: cancelArmDelete } = useDismissTimeout(() => setDeleteArmed(false));
  const isPermanent = category.id === UNCATEGORIZED_CATEGORY_ID;

  // Keep the local edit buffer in sync with confirmed renames (incl. this
  // device's own, once the main-process round trip lands) or another source
  // (there is none today, but this keeps the field from ever drifting stale).
  useEffect(() => {
    setName(category.name);
  }, [category.name]);

  function commitRename(): void {
    const trimmed = name.trim();
    if (trimmed && trimmed !== category.name) onRenameCategory(category.id, trimmed);
    else setName(category.name);
    setIsEditingName(false);
  }

  function cancelRename(): void {
    setName(category.name);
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
      onDeleteCategory(category.id);
    } else {
      setDeleteArmed(true);
      armDelete(4000);
    }
  }

  // Derived from the clips, never stored: a category is order plus this bulk
  // switch, so "Active" has to mean "all of these are", not a flag that can
  // disagree with them. Partial flips the rest ON — the only reading where one
  // click can't silently retract clips the user just activated by hand, and the
  // reason a Partial category at the cap is disabled: its only action is the
  // blocked one, and blockedReason points at the per-clip switches below.
  const shareState = categoryShareState(clips, category.id);
  const shareBlocked = shareState !== 'all' && blockedReason !== null;
  const shareLabel = shareState === 'all' ? 'Active' : shareState === 'partial' ? 'Partial' : 'Inactive';
  const shareClass = `seg-btn seg-btn--soundboard-${shareLabel.toLowerCase()}`;

  return (
    <div
      className={`soundboard-manager__category${isCategoryDragging ? ' soundboard-manager__category--dragging' : ''}`}
      data-soundboard-category-row={category.id}
    >
      <div className="mod-row">
        <span
          className={`soundboard-manager__grip${disabled ? ' soundboard-manager__grip--disabled' : ''}`}
          title="Drag to reorder this category. Order decides which hotkey positions its clips take."
          aria-label={`Drag category ${category.name}`}
          onPointerDown={(e) => onCategoryGripPointerDown(category.id, e)}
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
          <>
            <span className="soundboard-manager__category-name" title={category.name}>
              {category.name}
            </span>
            <button
              className="icon-btn icon-btn--sm"
              disabled={disabled}
              title={`Rename category "${category.name}"`}
              aria-label={`Rename category ${category.name}`}
              onClick={() => setIsEditingName(true)}
            >
              <Pencil size={13} />
            </button>
          </>
        )}
        <span className="hint" title={`${clips.length} clip${clips.length === 1 ? '' : 's'}`}>
          {clips.length}
        </span>
        {shareState !== 'empty' && (
          <button
            className={shareClass}
            disabled={disabled || shareBlocked}
            title={
              shareBlocked
                ? (blockedReason ?? undefined)
                : `${shareState === 'all' ? 'Retract' : 'Share'} every sound in "${category.name}"`
            }
            onClick={() => onSetCategoryShared(category.id, shareState !== 'all')}
          >
            {shareLabel}
          </button>
        )}
        <button
          className="seg-btn seg-btn--primary"
          disabled={disabled || isAddingFiles}
          title={`Add sound to "${category.name}"`}
          onClick={() => onAddFiles(category.id)}
        >
          Add Sound
        </button>
        {!isPermanent && (
          <button
            className={`seg-btn${deleteArmed ? ' seg-btn--armed-danger' : ''}`}
            disabled={disabled}
            title={deleteArmed ? undefined : `Delete category "${category.name}"? Its clips move to Uncategorized.`}
            onClick={handleDeleteClick}
          >
            {deleteArmed ? (
              <>
                <AlertTriangle size={12} />
                <span>Confirm delete?</span>
              </>
            ) : (
              'Delete'
            )}
          </button>
        )}
      </div>

      {/* Inline, not just the button's `title`: a disabled button is easy to
          hover past, and this is the one message that tells the user what to
          DO about the cap. */}
      {shareBlocked && (
        <div className="soundboard-manager__blocked">
          <AlertTriangle size={12} />
          <span>{blockedReason}</span>
        </div>
      )}

      <ClipDropZone
        dropKey={category.id}
        positionBindings={positionBindings}
        onBindPositionKey={onBindPositionKey}
        clips={clips}
        disabled={disabled}
        soundboardVolume={soundboardVolume}
        onAddFilesFromPaths={onAddFilesFromPaths}
        onRemoveClip={onRemoveClip}
        onRenameClip={onRenameClip}
        onEditIcon={onEditIcon}
        onEditColor={onEditColor}
        onSetClipShared={onSetClipShared}
        blockedReason={clipBlockedReason}
        {...dragContext}
      />
    </div>
  );
}

