import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, GripVertical, Pencil, Play, Shapes } from 'lucide-react';
import type {
  SoundboardCategory,
  SoundboardIconName,
  SoundboardLibraryClip,
  SoundboardStats,
} from '@chickadee/shared';
import {
  MAX_ACTIVE_SOUNDBOARD_CLIPS,
  MAX_LOCAL_SOUNDBOARD_CLIPS,
  UNCATEGORIZED_CATEGORY_ID,
  canShareCategory,
} from '@chickadee/shared';
import { useDismissTimeout } from '../../hooks/useDismissTimeout';
import { SOUNDBOARD_ICONS } from '../../lib/soundboardIcons';
import { playClip } from '../../lib/soundboardPlayer';
import type { ClipPositionBinding } from '../../lib/soundboardPositions';
import { KeybindRow } from '../KeybindRow';
import { SoundboardIconPicker } from './SoundboardIconPicker';
import { SoundboardColorPicker } from './SoundboardColorPicker';

/** Which list a drag is reordering. Kept explicit so a category drag can never resolve to a clip drop target, or vice versa. */
type DragKind = 'clip' | 'category';

interface DragStart {
  kind: DragKind;
  /** Clip hash, or category id for a category drag. */
  id: string;
  x: number;
  y: number;
}

interface ClipDropTarget {
  kind: 'clip';
  categoryId: string;
  beforeHash: string | null;
  /** What to compare against for highlighting — a clip hash (row-precise) or a category id. */
  highlightKey: string;
}

interface CategoryDropTarget {
  kind: 'category';
  beforeId: string | null;
  highlightKey: string;
}

type DragTarget = ClipDropTarget | CategoryDropTarget;

/**
 * Hit-test the element under (x, y) against the data attributes ClipDropZone
 * (data-soundboard-category) and ClipRow (data-soundboard-hash) render, to
 * resolve what a drop at this position would do. Landing on a row inserts
 * before it (within that row's own zone); landing on a zone's empty space
 * appends to its end; landing outside any zone is not a valid drop.
 */
function resolveClipDropTarget(el: Element, draggingHash: string): ClipDropTarget | null {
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
    return { kind: 'clip', categoryId, beforeHash: hash, highlightKey: hash };
  }

  const zoneEl = el.closest<HTMLElement>('[data-soundboard-category]');
  if (zoneEl) {
    const categoryId = zoneEl.dataset.soundboardCategory ?? UNCATEGORIZED_CATEGORY_ID;
    return { kind: 'clip', categoryId, beforeHash: null, highlightKey: categoryId };
  }

  return null;
}

/**
 * Resolve a category drag against the enclosing `data-soundboard-category-row`.
 * A clip zone lives inside its category's row, so hovering anywhere in a
 * category — header or clips — targets that category.
 *
 * Which HALF of the row the pointer is in decides before-vs-after. Without
 * that, "insert before the hovered row" makes the last position unreachable,
 * and category order is what assigns hotkey position blocks — so being unable
 * to move a category last would be a real functional gap, not a nicety.
 */
function resolveCategoryDropTarget(el: Element, draggingId: string, y: number): CategoryDropTarget | null {
  const rowEl = el.closest<HTMLElement>('[data-soundboard-category-row]');
  if (!rowEl) return null;
  const id = rowEl.dataset.soundboardCategoryRow!;
  if (id === draggingId) return null;

  const rect = rowEl.getBoundingClientRect();
  if (y <= rect.top + rect.height / 2) return { kind: 'category', beforeId: id, highlightKey: `above:${id}` };

  // Below the midpoint: land before whichever category follows this one, or at
  // the very end when there is none.
  const next = rowEl.nextElementSibling as HTMLElement | null;
  const nextId = next?.dataset.soundboardCategoryRow ?? null;
  if (nextId === draggingId) return null; // already immediately after the target
  return { kind: 'category', beforeId: nextId, highlightKey: `below:${id}` };
}

function resolveDropTarget(x: number, y: number, drag: DragStart): DragTarget | null {
  const el = document.elementFromPoint(x, y);
  if (!el) return null;
  return drag.kind === 'clip' ? resolveClipDropTarget(el, drag.id) : resolveCategoryDropTarget(el, drag.id, y);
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
  onReorderCategory: (id: string, beforeId: string | null) => void;
  /** clip hash -> the trigger position it occupies + the key bound there; absent when the clip holds no position (i.e. its category is Inactive). */
  positionBindings: Record<string, ClipPositionBinding>;
  /** Bind (or clear, with '') the key for one position — the same value Settings → Keybindings edits. */
  onBindPositionKey: (position: number, key: string) => void;
  onRenameClip: (hash: string, name: string) => void;
  selfColor: string;
  onSetClipIcon: (hash: string, icon: SoundboardIconName | null) => void;
  onSetClipColor: (hash: string, color: string | null) => void;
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

/**
 * Why activating `categoryId` is currently blocked, or null if it's allowed —
 * mirrors the main-process guard exactly (@chickadee/shared's canShareCategory)
 * so the UI can never disagree with the enforced result. Names the overage
 * rather than restating the limit: the fix is "move or remove N clips", and the
 * user shouldn't have to do the subtraction to find N.
 */
function blockedShareReason(
  clips: SoundboardLibraryClip[],
  categories: SoundboardCategory[],
  activeClipCount: number,
  categoryId: string,
): string | null {
  if (canShareCategory(clips, categories, categoryId).ok) return null;
  const over = activeClipCount + clipsInCategory(clips, categoryId).length - MAX_ACTIVE_SOUNDBOARD_CLIPS;
  return `${over} clip${over === 1 ? '' : 's'} over the ${MAX_ACTIVE_SOUNDBOARD_CLIPS}-clip limit — move or remove some first.`;
}

/**
 * The "sounds manager" in Settings → Soundboard: a lightweight category
 * organizer over the user's local clip library (up to MAX_LOCAL_SOUNDBOARD_CLIPS
 * clips). Sharing is whole-category (one Active/Inactive toggle per category)
 * with no per-clip enable switch, and no cap on how MANY categories are active —
 * only on the MAX_ACTIVE_SOUNDBOARD_CLIPS total they add up to. Categories never
 * reach the trigger panel: they are organization here and ordering on the wire.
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
  onReorderCategory,
  positionBindings,
  onBindPositionKey,
  onRenameClip,
  selfColor,
  onSetClipIcon,
  onSetClipColor,
}: SoundboardManagerProps): React.JSX.Element {
  const [newCategoryName, setNewCategoryName] = useState('');
  /** Hash of the clip whose icon picker is open, or null for closed. */
  const [iconEditHash, setIconEditHash] = useState<string | null>(null);
  /** Hash of the clip whose color picker is open, or null for closed. */
  const [colorEditHash, setColorEditHash] = useState<string | null>(null);
  const [dragStart, setDragStart] = useState<DragStart | null>(null);
  const [dragPos, setDragPos] = useState<{ x: number; y: number } | null>(null);
  const [dragOverKey, setDragOverKey] = useState<string | null>(null);
  const draggingHash = dragStart?.kind === 'clip' ? dragStart.id : null;
  const draggingCategoryId = dragStart?.kind === 'category' ? dragStart.id : null;

  function handleCreate(): void {
    const name = newCategoryName.trim();
    if (!name) return;
    onCreateCategory(name);
    setNewCategoryName('');
  }

  function handleGripPointerDown(hash: string, e: React.PointerEvent): void {
    if (disabled || e.button !== 0) return;
    e.preventDefault(); // no native drag, no text selection
    setDragStart({ kind: 'clip', id: hash, x: e.clientX, y: e.clientY });
  }

  function handleCategoryGripPointerDown(id: string, e: React.PointerEvent): void {
    if (disabled || e.button !== 0) return;
    e.preventDefault();
    setDragStart({ kind: 'category', id, x: e.clientX, y: e.clientY });
  }

  useEffect(() => {
    if (!dragStart) return;
    let target: DragTarget | null = null;
    let rafId: number | null = null;
    let pending: { x: number; y: number } | null = null;

    function apply(x: number, y: number): void {
      const resolved = resolveDropTarget(x, y, dragStart!);
      target = resolved;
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
      if (target?.kind === 'clip') onMoveClip(dragStart!.id, target.categoryId, target.beforeHash);
      else if (target?.kind === 'category') onReorderCategory(dragStart!.id, target.beforeId);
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
  }, [dragStart, onMoveClip, onReorderCategory]);

  const dragContext = { draggingHash, dragOverKey, onGripPointerDown: handleGripPointerDown };
  // Resolved from the live list rather than snapshotted, so the picker reflects
  // the icon it just set and closes on its own if the clip is removed
  // underneath it (e.g. the manifest changes while it's open).
  const iconEditClip = iconEditHash === null ? null : (clips.find((c) => c.hash === iconEditHash) ?? null);
  const colorEditClip = colorEditHash === null ? null : (clips.find((c) => c.hash === colorEditHash) ?? null);

  return (
    <div className="soundboard-manager">
      <p className="hint">
        <strong className={statClass(stats.activeClipCount, MAX_ACTIVE_SOUNDBOARD_CLIPS)}>
          {stats.activeClipCount}/{MAX_ACTIVE_SOUNDBOARD_CLIPS}
        </strong>{' '}
        active clips across <strong className="soundboard-manager__stat">{stats.sharedCategoryCount}</strong> categories
        (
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
          blockedReason={category.shared ? null : blockedShareReason(clips, categories, stats.activeClipCount, category.id)}
          onAddFiles={onAddFiles}
          onAddFilesFromPaths={onAddFilesFromPaths}
          isAddingFiles={isAddingFiles}
          onRemoveClip={onRemoveClip}
          onRenameClip={onRenameClip}
          onEditIcon={setIconEditHash}
          onRenameCategory={onRenameCategory}
          onDeleteCategory={onDeleteCategory}
          onSetCategoryShared={onSetCategoryShared}
          positionBindings={positionBindings}
          onBindPositionKey={onBindPositionKey}
          onCategoryGripPointerDown={handleCategoryGripPointerDown}
          isCategoryDragging={draggingCategoryId === category.id}
          onEditColor={setColorEditHash}
          {...dragContext}
        />
      ))}

      {dragStart && dragPos && (
        <div className="soundboard-manager__drag-ghost" style={{ left: dragPos.x, top: dragPos.y }}>
          <GripVertical size={14} />
        </div>
      )}

      {/* Rendered HERE — a sibling of the whole category list — and not inside
          a row, so no ancestor carries a `data-soundboard-*` attribute and the
          drag's elementFromPoint hit-test can never resolve the picker as a
          drop target. Its backdrop also covers every grip while it's open. */}
      {iconEditClip && (
        <SoundboardIconPicker
          clipName={iconEditClip.name}
          current={iconEditClip.icon ?? null}
          onPick={(icon) => {
            onSetClipIcon(iconEditClip.hash, icon);
            setIconEditHash(null);
          }}
          onClose={() => setIconEditHash(null)}
        />
      )}

      {colorEditClip && (
        <SoundboardColorPicker
          clipName={colorEditClip.name}
          current={colorEditClip.color ?? null}
          selfColor={selfColor}
          onPick={(color) => {
            onSetClipColor(colorEditClip.hash, color);
            setColorEditHash(null);
          }}
          onClose={() => setColorEditHash(null)}
        />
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
  /** Open the icon picker for this clip. Owned by SoundboardManager so the picker renders outside every drop-target subtree. */
  onEditIcon: (hash: string) => void;
  /** Open the color picker for this clip. Owned by SoundboardManager so the picker renders outside every drop-target subtree. */
  onEditColor: (hash: string) => void;
  onRenameCategory: (id: string, name: string) => void;
  onDeleteCategory: (id: string) => void;
  onSetCategoryShared: (id: string, shared: boolean) => void;
  onCategoryGripPointerDown: (id: string, e: React.PointerEvent) => void;
  positionBindings: Record<string, ClipPositionBinding>;
  onBindPositionKey: (position: number, key: string) => void;
  isCategoryDragging: boolean;
}

function CategoryGroup({
  category,
  clips,
  positionBindings,
  onBindPositionKey,
  onCategoryGripPointerDown,
  isCategoryDragging,
  disabled,
  soundboardVolume,
  blockedReason,
  onAddFiles,
  onAddFilesFromPaths,
  isAddingFiles,
  onRemoveClip,
  onRenameClip,
  onEditIcon,
  onEditColor,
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
        <button
          className={`seg-btn ${category.shared ? 'seg-btn--soundboard-active' : 'seg-btn--soundboard-inactive'}`}
          disabled={disabled || shareBlocked}
          title={shareBlocked ? (blockedReason ?? undefined) : undefined}
          onClick={() => onSetCategoryShared(category.id, !category.shared)}
        >
          {category.shared ? 'Active' : 'Inactive'}
        </button>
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
  onEditIcon: (hash: string) => void;
  onEditColor: (hash: string) => void;
  positionBindings: Record<string, ClipPositionBinding>;
  onBindPositionKey: (position: number, key: string) => void;
}

/** One category's clip list — always rendered, even empty, so it's always a valid drop target (both for the internal pointer-based clip drag, and for OS files dragged in from Explorer). */
function ClipDropZone({
  dropKey,
  clips,
  positionBindings,
  onBindPositionKey,
  disabled,
  soundboardVolume,
  onAddFilesFromPaths,
  onRemoveClip,
  onRenameClip,
  onEditIcon,
  onEditColor,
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
            binding={positionBindings[clip.hash]}
            onBindPositionKey={onBindPositionKey}
            disabled={disabled}
            soundboardVolume={soundboardVolume}
            onRemoveClip={onRemoveClip}
            onRenameClip={onRenameClip}
            onEditIcon={onEditIcon}
            onEditColor={onEditColor}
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
  /** The trigger position this clip occupies + its key. Absent when the clip holds no position, which is the one case with nothing to bind. */
  binding?: ClipPositionBinding;
  onBindPositionKey: (position: number, key: string) => void;
  disabled: boolean;
  soundboardVolume: number;
  onRemoveClip: (hash: string) => void;
  onRenameClip: (hash: string, name: string) => void;
  onEditIcon: (hash: string) => void;
  onEditColor: (hash: string) => void;
  isDragging: boolean;
  isDragOver: boolean;
  onGripPointerDown: (hash: string, e: React.PointerEvent) => void;
}

function ClipRow({
  clip,
  binding,
  onBindPositionKey,
  disabled,
  soundboardVolume,
  onRemoveClip,
  onRenameClip,
  onEditIcon,
  onEditColor,
  isDragging,
  isDragOver,
  onGripPointerDown,
}: ClipRowProps): React.JSX.Element {
  const [name, setName] = useState(clip.name);
  // Exact lookup, NOT resolveSoundboardIcon: here "no icon" must stay visually
  // distinct from "has an icon", so an unset clip gets the Shapes placeholder
  // rather than the popover's fallback glyph.
  const ClipIcon = clip.icon ? SOUNDBOARD_ICONS[clip.icon] : null;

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
      {/* Left of the name, so the Preview/Remove cluster on the right stays put.
          A plain <button>: the grip's onPointerDown is on the grip alone and
          React events bubble UP, so clicking this can't start a drag. Clicking
          it also blurs the rename input below, firing its onBlur — an in-flight
          edit is committed, not lost. */}
      <button
        className={`icon-btn icon-btn--sm${ClipIcon ? '' : ' soundboard-manager__icon-btn--empty'}`}
        title={clip.icon ? `Icon: ${clip.icon.replace(/-/g, ' ')} — click to change` : 'Choose an icon'}
        aria-label={`Choose an icon for ${clip.name}`}
        disabled={disabled}
        onClick={() => onEditIcon(clip.hash)}
      >
        {ClipIcon ? <ClipIcon size={14} /> : <Shapes size={14} />}
      </button>
      <button
        type="button"
        className={`soundboard-manager__color-swatch${clip.color ? '' : ' soundboard-manager__color-swatch--empty'}`}
        style={clip.color ? { background: clip.color } : undefined}
        title={clip.color ? `Color: ${clip.color} — click to change` : 'Choose a color'}
        aria-label={`Choose a color for ${clip.name}`}
        disabled={disabled}
        onClick={() => onEditColor(clip.hash)}
      >
        {!clip.color && '+'}
      </button>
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
      {/* The same KeybindRow the Keybindings tab uses, so a key can be set from
          whichever menu the user is already in — one value, two entry points,
          like customSignalingUrl. It edits the POSITION, not the clip: a clip
          with no position (Inactive category) has nothing to bind, so the
          control is absent rather than dead. */}
      {binding && (
        <div
          className="soundboard-manager__keybind"
          title={`Trigger key for position ${binding.position + 1}, which currently plays ${clip.name}. Reordering moves it.`}
        >
          <KeybindRow
            value={binding.key}
            onChange={(key) => onBindPositionKey(binding.position, key)}
            clearLabel={`Position ${binding.position + 1} keybind`}
            disabled={disabled}
          />
        </div>
      )}
      <button className="seg-btn" disabled={disabled} onClick={() => onRemoveClip(clip.hash)}>
        Remove
      </button>
    </div>
  );
}
