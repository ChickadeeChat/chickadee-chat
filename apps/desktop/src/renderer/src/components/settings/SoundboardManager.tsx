import { useEffect, useState } from 'react';
import { GripVertical } from 'lucide-react';
import type {
  SoundboardCategory,
  SoundboardIconName,
  SoundboardLibraryClip,
  SoundboardStats,
} from '@chickadee/shared';
import {
  MAX_ACTIVE_SOUNDBOARD_CLIPS,
  MAX_LOCAL_SOUNDBOARD_CLIPS,
  canShareCategory,
} from '@chickadee/shared';
import type { ClipPositionBinding } from '../../lib/soundboardPositions';
import { SoundboardIconPicker } from './SoundboardIconPicker';
import { SoundboardColorPicker } from './SoundboardColorPicker';
import { CategoryGroup } from './SoundboardCategoryGroup';
import { resolveDropTarget, type DragStart, type DragTarget } from './soundboardDragTargets';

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
  return `${over} clip${over === 1 ? '' : 's'} over the ${MAX_ACTIVE_SOUNDBOARD_CLIPS}-clip limit: move or remove some first.`;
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
