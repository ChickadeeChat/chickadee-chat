import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, GripVertical, Pencil, Play } from 'lucide-react';
import type { SoundboardCategory, SoundboardLibraryClip, SoundboardStats } from '@chickadee/shared';
import {
  MAX_ACTIVE_SOUNDBOARD_CLIPS,
  MAX_LOCAL_SOUNDBOARD_CLIPS,
  MAX_SHARED_SOUNDBOARD_CATEGORIES,
  UNCATEGORIZED_CATEGORY_ID,
  canShareCategory,
} from '@chickadee/shared';
import { useDismissTimeout } from '../../hooks/useDismissTimeout';
import { playClip } from '../../lib/soundboardPlayer';

interface DragStart {
  hash: string;
  x: number;
  y: number;
}

interface DragTarget {
  categoryId: string;
  beforeHash: string | null;
  /** What to compare against for highlighting — a clip hash (row-precise) or a category id. */
  highlightKey: string;
}

/**
 * Hit-test the element under (x, y) against the data attributes ClipDropZone
 * (data-soundboard-category) and ClipRow (data-soundboard-hash) render, to
 * resolve what a drop at this position would do. Landing on a row inserts
 * before it (within that row's own zone); landing on a zone's empty space
 * appends to its end; landing outside any zone is not a valid drop.
 */
function resolveDropTarget(x: number, y: number, draggingHash: string): DragTarget | null {
  const el = document.elementFromPoint(x, y);
  if (!el) return null;

  const rowEl = el.closest<HTMLElement>('[data-soundboard-hash]');
  if (rowEl) {
    const hash = rowEl.dataset.soundboardHash!;
    // Hovering (or releasing without ever moving — the initial apply() call
    // below fires at the pointerdown position, which IS the dragged row's own
    // grip) over the row being dragged is a no-op, not "append to end of my
    // own category": without this, a plain click on the grip — no movement
    // at all — silently bumped that clip to the bottom of its list.
    if (hash === draggingHash) return null;
    const zoneEl = rowEl.closest<HTMLElement>('[data-soundboard-category]');
    const categoryId = zoneEl?.dataset.soundboardCategory ?? UNCATEGORIZED_CATEGORY_ID;
    return { categoryId, beforeHash: hash, highlightKey: hash };
  }

  const zoneEl = el.closest<HTMLElement>('[data-soundboard-category]');
  if (zoneEl) {
    const categoryId = zoneEl.dataset.soundboardCategory ?? UNCATEGORIZED_CATEGORY_ID;
    return { categoryId, beforeHash: null, highlightKey: categoryId };
  }

  return null;
}

interface SoundboardManagerProps {
  clips: SoundboardLibraryClip[];
  categories: SoundboardCategory[];
  stats: SoundboardStats;
  disabled: boolean;
  soundboardVolume: number;
  onAddFiles: (categoryId?: string) => void;
  onAddFilesFromPaths: (paths: string[], categoryId?: string) => void;
  isAddingFiles: boolean;
  onRemoveClip: (hash: string) => void;
  onCreateCategory: (name: string) => void;
  onRenameCategory: (id: string, name: string) => void;
  onDeleteCategory: (id: string) => void;
  onSetCategoryShared: (id: string, shared: boolean) => void;
  onMoveClip: (hash: string, categoryId: string, beforeHash: string | null) => void;
  onRenameClip: (hash: string, name: string) => void;
}

/** Resolve OS filesystem paths for dropped Files (drag-and-drop from Explorer) via the sandbox-safe getPathForFile bridge; a File with no backing path (e.g. synthesized, not really dragged from disk) is silently skipped rather than failing the whole drop. */
function resolveDroppedPaths(files: FileList): string[] {
  const paths: string[] = [];
  for (const file of Array.from(files)) {
    const path = window.chickadee?.getPathForFile(file);
    if (path) paths.push(path);
  }
  return paths;
}

function clipsInCategory(clips: SoundboardLibraryClip[], categoryId: string): SoundboardLibraryClip[] {
  return clips.filter((c) => c.categoryId === categoryId);
}

/** Flags a running-totals counter red once it's hit its cap, so the limit is visible at a glance rather than only discovered via a blocked action. */
function statClass(current: number, max: number): string {
  return `soundboard-manager__stat${current >= max ? ' soundboard-manager__stat--max' : ''}`;
}

/** Why sharing `categoryId` is currently blocked, or null if it's allowed — mirrors the main-process guard exactly (@chickadee/shared's canShareCategory) so the UI can never disagree with the enforced result. */
function blockedShareReason(clips: SoundboardLibraryClip[], categories: SoundboardCategory[], categoryId: string): string | null {
  const check = canShareCategory(clips, categories, categoryId);
  if (check.ok) return null;
  return check.reason === 'too-many-shared-categories'
    ? 'You can already share 2 categories — unshare one first.'
    : 'Sharing this would exceed the 12-clip active limit.';
}

/**
 * The "sounds manager" in Settings → Soundboard: a lightweight category
 * organizer over the user's local clip library (up to 48 clips). Sharing is
 * whole-category (one Share/Unshare toggle per category, capped at 2 shared
 * categories / 12 active clips total — see @chickadee/shared's soundboard.ts)
 * — there's no per-clip enable switch.
 *
 * Every library always has the permanent "Uncategorized" category
 * (UNCATEGORIZED_CATEGORY_ID) at `categories[0]` — main seeds it on load
 * (ensureUncategorizedCategory) and it's otherwise a completely normal row
 * here (renameable, shareable, gets its own "Add Sound" button), just
 * un-deletable, so the manager always has at least one real category to show
 * — even before the user has added a single sound.
 *
 * Clips move between categories, and reorder within one, via a CUSTOM
 * pointer-events drag (deliberately NOT native HTML5 drag-and-drop, which was
 * tried first and rejected: on Windows it invokes real OS drag-drop
 * machinery, which composites its own cursor decorations — a "no-drop" badge
 * that flickers over any pixel lacking a preventDefault'd dragover handler,
 * plus (with no custom drag image) a generic placeholder box — neither
 * controllable from the page, since they're drawn by the OS compositor
 * outside the window's own content, not fixable via dataTransfer/CSS). This
 * implementation instead starts on the grip's pointerdown, tracks the
 * pointer via window-level pointermove/up listeners (rAF-throttled), hit-
 * tests drop targets with `elementFromPoint` against the `data-soundboard-*`
 * attributes below, renders its own small fixed-position ghost (just the
 * grip icon, pointer-events:none so it doesn't shadow the hit-test), and
 * forces a `grabbing` cursor via a body class — full control, no native
 * drag-drop cursor artifacts of any kind.
 */
export function SoundboardManager({
  clips,
  categories,
  stats,
  disabled,
  soundboardVolume,
  onAddFiles,
  onAddFilesFromPaths,
  isAddingFiles,
  onRemoveClip,
  onCreateCategory,
  onRenameCategory,
  onDeleteCategory,
  onSetCategoryShared,
  onMoveClip,
  onRenameClip,
}: SoundboardManagerProps): React.JSX.Element {
  const [newCategoryName, setNewCategoryName] = useState('');
  const [dragStart, setDragStart] = useState<DragStart | null>(null);
  const [dragPos, setDragPos] = useState<{ x: number; y: number } | null>(null);
  const [dragOverKey, setDragOverKey] = useState<string | null>(null);
  const draggingHash = dragStart?.hash ?? null;

  function handleCreate(): void {
    const name = newCategoryName.trim();
    if (!name) return;
    onCreateCategory(name);
    setNewCategoryName('');
  }

  function handleGripPointerDown(hash: string, e: React.PointerEvent): void {
    if (disabled || e.button !== 0) return;
    e.preventDefault(); // no native drag, no text selection
    setDragStart({ hash, x: e.clientX, y: e.clientY });
  }

  useEffect(() => {
    if (!dragStart) return;
    let target: { categoryId: string; beforeHash: string | null } | null = null;
    let rafId: number | null = null;
    let pending: { x: number; y: number } | null = null;

    function apply(x: number, y: number): void {
      const resolved = resolveDropTarget(x, y, dragStart!.hash);
      target = resolved ? { categoryId: resolved.categoryId, beforeHash: resolved.beforeHash } : null;
      setDragOverKey(resolved?.highlightKey ?? null);
      setDragPos({ x, y });
    }

    function onMove(e: PointerEvent): void {
      pending = { x: e.clientX, y: e.clientY };
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        if (pending) apply(pending.x, pending.y);
      });
    }

    function finish(): void {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (target) onMoveClip(dragStart!.hash, target.categoryId, target.beforeHash);
      setDragStart(null);
      setDragPos(null);
      setDragOverKey(null);
    }

    apply(dragStart.x, dragStart.y);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
    document.body.classList.add('soundboard-manager-dragging');
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      document.body.classList.remove('soundboard-manager-dragging');
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
    // dragStart is only ever set once per gesture (a fresh object at pointerdown,
    // null at drag end) so it's a stable effect-identity, not a per-frame dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dragStart, onMoveClip]);

  const dragContext = { draggingHash, dragOverKey, onGripPointerDown: handleGripPointerDown };

  return (
    <div className="soundboard-manager">
      <p className="hint">
        <strong className={statClass(stats.activeClipCount, MAX_ACTIVE_SOUNDBOARD_CLIPS)}>
          {stats.activeClipCount}/{MAX_ACTIVE_SOUNDBOARD_CLIPS}
        </strong>{' '}
        active clips across{' '}
        <strong className={statClass(stats.sharedCategoryCount, MAX_SHARED_SOUNDBOARD_CATEGORIES)}>
          {stats.sharedCategoryCount}/{MAX_SHARED_SOUNDBOARD_CATEGORIES}
        </strong>{' '}
        shared categories (
        <strong className={statClass(clips.length, MAX_LOCAL_SOUNDBOARD_CLIPS)}>
          {clips.length}/{MAX_LOCAL_SOUNDBOARD_CLIPS}
        </strong>{' '}
        total clips)
      </p>

      <div className="mod-row">
        <input
          className="input mod-row__select"
          placeholder="New category name"
          value={newCategoryName}
          disabled={disabled}
          onChange={(e) => setNewCategoryName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') handleCreate();
          }}
        />
        <button className="seg-btn" disabled={disabled || !newCategoryName.trim()} onClick={handleCreate}>
          Add Category
        </button>
      </div>

      {categories.map((category) => (
        <CategoryGroup
          key={category.id}
          category={category}
          clips={clipsInCategory(clips, category.id)}
          disabled={disabled}
          soundboardVolume={soundboardVolume}
          blockedReason={category.shared ? null : blockedShareReason(clips, categories, category.id)}
          onAddFiles={onAddFiles}
          onAddFilesFromPaths={onAddFilesFromPaths}
          isAddingFiles={isAddingFiles}
          onRemoveClip={onRemoveClip}
          onRenameClip={onRenameClip}
          onRenameCategory={onRenameCategory}
          onDeleteCategory={onDeleteCategory}
          onSetCategoryShared={onSetCategoryShared}
          {...dragContext}
        />
      ))}

      {draggingHash && dragPos && (
        <div className="soundboard-manager__drag-ghost" style={{ left: dragPos.x, top: dragPos.y }}>
          <GripVertical size={14} />
        </div>
      )}
    </div>
  );
}

interface DragContext {
  draggingHash: string | null;
  dragOverKey: string | null;
  onGripPointerDown: (hash: string, e: React.PointerEvent) => void;
}

interface CategoryGroupProps extends DragContext {
  category: SoundboardCategory;
  clips: SoundboardLibraryClip[];
  disabled: boolean;
  soundboardVolume: number;
  blockedReason: string | null;
  onAddFiles: (categoryId?: string) => void;
  onAddFilesFromPaths: (paths: string[], categoryId?: string) => void;
  isAddingFiles: boolean;
  onRemoveClip: (hash: string) => void;
  onRenameClip: (hash: string, name: string) => void;
  onRenameCategory: (id: string, name: string) => void;
  onDeleteCategory: (id: string) => void;
  onSetCategoryShared: (id: string, shared: boolean) => void;
}

function CategoryGroup({
  category,
  clips,
  disabled,
  soundboardVolume,
  blockedReason,
  onAddFiles,
  onAddFilesFromPaths,
  isAddingFiles,
  onRemoveClip,
  onRenameClip,
  onRenameCategory,
  onDeleteCategory,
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

  const shareBlocked = !category.shared && blockedReason !== null;

  return (
    <div className="soundboard-manager__category">
      <div className="mod-row">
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
        <button
          className={`seg-btn ${category.shared ? 'seg-btn--soundboard-active' : 'seg-btn--soundboard-inactive'}`}
          disabled={disabled || shareBlocked}
          title={shareBlocked ? (blockedReason ?? undefined) : undefined}
          onClick={() => onSetCategoryShared(category.id, !category.shared)}
        >
          {category.shared ? 'Active' : 'Inactive'}
        </button>
        <button
          className="seg-btn seg-btn--soundboard-add"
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

      <ClipDropZone
        dropKey={category.id}
        clips={clips}
        disabled={disabled}
        soundboardVolume={soundboardVolume}
        onAddFilesFromPaths={onAddFilesFromPaths}
        onRemoveClip={onRemoveClip}
        onRenameClip={onRenameClip}
        {...dragContext}
      />
    </div>
  );
}

interface ClipDropZoneProps extends DragContext {
  /** Identifies this zone — a category id — both for dragOverKey highlighting and as the data-soundboard-category hit-test attribute. */
  dropKey: string;
  clips: SoundboardLibraryClip[];
  disabled: boolean;
  soundboardVolume: number;
  onAddFilesFromPaths: (paths: string[], categoryId?: string) => void;
  onRemoveClip: (hash: string) => void;
  onRenameClip: (hash: string, name: string) => void;
}

/** One category's clip list — always rendered, even empty, so it's always a valid drop target (both for the internal pointer-based clip drag, and for OS files dragged in from Explorer). */
function ClipDropZone({
  dropKey,
  clips,
  disabled,
  soundboardVolume,
  onAddFilesFromPaths,
  onRemoveClip,
  onRenameClip,
  draggingHash,
  dragOverKey,
  onGripPointerDown,
}: ClipDropZoneProps): React.JSX.Element {
  const [osDragOver, setOsDragOver] = useState(false);
  // dragenter/dragleave fire per child element; a depth counter turns them
  // into one enter/leave pair for the whole zone (mirrors FriendRow's file-drop handling).
  const osDragDepthRef = useRef(0);
  const hasFiles = (e: React.DragEvent): boolean => e.dataTransfer.types.includes('Files');

  return (
    <div
      className={`mod-banlist soundboard-manager__clips${dragOverKey === dropKey || osDragOver ? ' soundboard-manager__clips--drop' : ''}`}
      data-soundboard-category={dropKey}
      onDragEnter={
        disabled
          ? undefined
          : (e) => {
              if (!hasFiles(e)) return;
              e.preventDefault();
              osDragDepthRef.current += 1;
              setOsDragOver(true);
            }
      }
      onDragOver={
        disabled
          ? undefined
          : (e) => {
              if (!hasFiles(e)) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = 'copy';
            }
      }
      onDragLeave={
        disabled
          ? undefined
          : () => {
              osDragDepthRef.current = Math.max(0, osDragDepthRef.current - 1);
              if (osDragDepthRef.current === 0) setOsDragOver(false);
            }
      }
      onDrop={
        disabled
          ? undefined
          : (e) => {
              e.preventDefault();
              osDragDepthRef.current = 0;
              setOsDragOver(false);
              const paths = resolveDroppedPaths(e.dataTransfer.files);
              if (paths.length > 0) onAddFilesFromPaths(paths, dropKey);
            }
      }
    >
      {clips.length === 0 ? (
        <p className="soundboard-manager__empty-hint">Drag sounds here</p>
      ) : (
        clips.map((clip) => (
          <ClipRow
            key={clip.hash}
            clip={clip}
            disabled={disabled}
            soundboardVolume={soundboardVolume}
            onRemoveClip={onRemoveClip}
            onRenameClip={onRenameClip}
            isDragging={draggingHash === clip.hash}
            isDragOver={dragOverKey === clip.hash}
            onGripPointerDown={onGripPointerDown}
          />
        ))
      )}
    </div>
  );
}

interface ClipRowProps {
  clip: SoundboardLibraryClip;
  disabled: boolean;
  soundboardVolume: number;
  onRemoveClip: (hash: string) => void;
  onRenameClip: (hash: string, name: string) => void;
  isDragging: boolean;
  isDragOver: boolean;
  onGripPointerDown: (hash: string, e: React.PointerEvent) => void;
}

function ClipRow({
  clip,
  disabled,
  soundboardVolume,
  onRemoveClip,
  onRenameClip,
  isDragging,
  isDragOver,
  onGripPointerDown,
}: ClipRowProps): React.JSX.Element {
  const [name, setName] = useState(clip.name);

  useEffect(() => {
    setName(clip.name);
  }, [clip.name]);

  function commitRename(): void {
    const trimmed = name.trim();
    if (trimmed && trimmed !== clip.name) onRenameClip(clip.hash, trimmed);
    else setName(clip.name);
  }

  return (
    <div
      className={`mod-row soundboard-manager__clip-row${isDragging ? ' soundboard-manager__clip-row--dragging' : ''}${isDragOver ? ' soundboard-manager__clip-row--drop' : ''}`}
      data-soundboard-hash={clip.hash}
    >
      <span
        className={`soundboard-manager__grip${disabled ? ' soundboard-manager__grip--disabled' : ''}`}
        title="Drag to reorder or move to another category"
        aria-label={`Drag ${clip.name}`}
        onPointerDown={(e) => onGripPointerDown(clip.hash, e)}
      >
        <GripVertical size={14} />
      </span>
      <input
        className="input mod-row__label"
        value={name}
        disabled={disabled}
        onChange={(e) => setName(e.target.value)}
        onBlur={commitRename}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        }}
      />
      <button
        className="icon-btn icon-btn--sm"
        title="Preview"
        aria-label={`Preview ${clip.name}`}
        disabled={disabled}
        onClick={() => void playClip(clip.hash, 'custom', soundboardVolume)}
      >
        <Play size={14} />
      </button>
      <button className="seg-btn" disabled={disabled} onClick={() => onRemoveClip(clip.hash)}>
        Remove
      </button>
    </div>
  );
}
