import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, GripVertical, Palette, Pencil, Scissors, Trash2, X } from 'lucide-react';
import type { SoundboardLibraryClip } from '@chickadee/shared';
import { MAX_ACTIVE_SOUNDBOARD_CLIPS, MAX_LOCAL_SOUNDBOARD_CLIPS, remainingActiveSlots } from '@chickadee/shared';
import { useArmThenConfirm } from '../../hooks/useArmThenConfirm';
import { useSoundboardBindings } from '../../hooks/useSoundboardBindings';
import { useSoundboardLibrary, useSoundboardLibraryStatus } from '../../hooks/useSoundboardLibrary';
import {
  createGroup,
  deleteGroup,
  moveClip,
  removeClip,
  reorderGroup,
  setClipColor,
  setClipIcon,
} from '../../lib/soundboardLibrary';
import { ContextMenu } from '../ContextMenu';
import { SegmentedGroup } from '../SegmentedGroup';
import { SoundboardAppearancePicker } from './SoundboardAppearancePicker';
import { SoundboardTrimEditor } from './SoundboardTrimEditor';
import { GroupGroup } from './SoundboardGroupRow';
import { SoundboardPositionsView } from './SoundboardPositionsView';
import { resolveDropTarget, type DragStart, type DragTarget } from './soundboardDragTargets';
import { sectionTitle } from './settingsRows';
import { stopClipPreview } from '../../lib/soundboardPlayer';

interface SoundboardManagerProps {
  disabled: boolean;
  soundboardVolume: number;
  selfColor: string;
  /** Index-aligned tile colours for the trigger positions, or null when colouring by clip. */
  positionColors: string[] | null;
  /** Set (or clear, with null) one position's colour. */
  onSetPositionColor: (position: number, color: string | null) => void;
  collapsedGroups: Set<string>;
  onToggleCollapseGroup: (groupId: string, collapsed?: boolean) => void;
  /** The section a Settings jump is targeting; the Positions view opens itself for its own. */
  openSectionId?: string | null;
}

const POSITIONS_SECTION = 'section-soundboard-positions';

type RowMenu =
  | { kind: 'clip'; hash: string; x: number; y: number }
  | { kind: 'group'; id: string; x: number; y: number };

function clipsInGroup(clips: SoundboardLibraryClip[], groupId: string): SoundboardLibraryClip[] {
  return clips.filter((c) => c.groupId === groupId);
}

/** Flags a running-totals counter red once it's hit its cap, so the limit is visible at a glance rather than only discovered via a blocked action. */
function statClass(current: number, max: number): string {
  return `soundboard-manager__stat${current >= max ? ' soundboard-manager__stat--max' : ''}`;
}

/**
 * Why a single clip can't be activated, or null. Library-wide — one more clip is
 * the same question on every inactive row — and the ONLY disabled-with-a-reason
 * state left: the GROUP button fills to the cap instead of refusing, so it is
 * never blocked and reports what didn't fit afterwards.
 */
function clipBlockedReason(clips: SoundboardLibraryClip[]): string | null {
  if (remainingActiveSlots(clips) > 0) return null;
  return `All ${MAX_ACTIVE_SOUNDBOARD_CLIPS} active slots are in use. Deactivate another sound first.`;
}

/**
 * The "sounds manager" in Settings → Soundboard: one full-width list of groups
 * and their clips over the user's local library (up to MAX_LOCAL_SOUNDBOARD_CLIPS
 * clips), with a Sounds | Positions switch for the trigger mapping. Sharing is
 * PER CLIP; a group's switch is derived from its clips and bulk-writes them,
 * filling to the MAX_ACTIVE_SOUNDBOARD_CLIPS cap rather than refusing, so the
 * only blocked control is an individual clip's own switch.
 *
 * Clips move between groups, and reorder within one, via a CUSTOM
 * pointer-events drag, never native HTML5 DnD (see docs/agents/soundboard.md):
 * it starts on the grip's pointerdown, tracks window-level pointermove/up, and
 * hit-tests drop targets with `elementFromPoint` against the `data-soundboard-*`
 * attributes. Every overlay and menu below therefore renders as a SIBLING of the
 * group list, so no ancestor of one carries such an attribute.
 */
export function SoundboardManager({
  disabled,
  soundboardVolume,
  selfColor,
  positionColors,
  onSetPositionColor,
  collapsedGroups,
  onToggleCollapseGroup,
  openSectionId,
}: SoundboardManagerProps): React.JSX.Element {
  const { clips, groups, active } = useSoundboardLibrary();
  const { hotkeys, groupHotkeys } = useSoundboardBindings();
  // Transient feedback for the last action, shown in place of the header's
  // counts; the header is always one line, so it can never shift the list.
  const { notice } = useSoundboardLibraryStatus();
  const [view, setView] = useState<'sounds' | 'positions'>(openSectionId === POSITIONS_SECTION ? 'positions' : 'sounds');
  const [newGroupName, setNewGroupName] = useState('');
  const [trimEditHash, setTrimEditHash] = useState<string | null>(null);
  const [menu, setMenu] = useState<RowMenu | null>(null);
  const [renamingHash, setRenamingHash] = useState<string | null>(null);
  const [renamingGroupId, setRenamingGroupId] = useState<string | null>(null);
  /**
   * Which appearance picker is open, or null for closed. A union rather than
   * separate nullable states so "one picker at a time" holds by construction —
   * the same shape `DragStart` uses just below.
   */
  const [appearanceEdit, setAppearanceEdit] = useState<
    { kind: 'clip'; hash: string } | { kind: 'position'; position: number } | null
  >(null);
  const [dragStart, setDragStart] = useState<DragStart | null>(null);
  const [dragPos, setDragPos] = useState<{ x: number; y: number } | null>(null);
  const [dragOverKey, setDragOverKey] = useState<string | null>(null);
  const draggingHash = dragStart?.kind === 'clip' ? dragStart.id : null;
  const draggingGroupId = dragStart?.kind === 'group' ? dragStart.id : null;
  const positionOf = useMemo(() => new Map(active.map((c, i) => [c.hash, i])), [active]);

  useEffect(() => stopClipPreview, []);

  useEffect(() => {
    if (openSectionId === POSITIONS_SECTION) setView('positions');
    else if (openSectionId === 'section-soundboard-catalog') setView('sounds');
  }, [openSectionId]);

  // Lands where the sidebar's Trigger Positions link does, so the view always opens at the same place.
  function showPositions(): void {
    setView('positions');
    setTimeout(() => document.getElementById(POSITIONS_SECTION)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0);
  }

  function handleCreate(): void {
    const name = newGroupName.trim();
    if (!name) return;
    createGroup(name);
    setNewGroupName('');
  }

  function handleGripPointerDown(hash: string, e: React.PointerEvent): void {
    if (disabled || e.button !== 0) return;
    e.preventDefault(); // no native drag, no text selection
    setDragStart({ kind: 'clip', id: hash, x: e.clientX, y: e.clientY });
  }

  function handleGroupGripPointerDown(id: string, e: React.PointerEvent): void {
    if (disabled || e.button !== 0) return;
    e.preventDefault();
    setDragStart({ kind: 'group', id, x: e.clientX, y: e.clientY });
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
      if (target?.kind === 'clip') {
        moveClip(dragStart!.id, target.groupId, target.beforeHash);
        onToggleCollapseGroup(target.groupId, false);
      } else if (target?.kind === 'group') {
        reorderGroup(dragStart!.id, target.beforeId);
      }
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
  }, [dragStart]);

  const rowContext = {
    draggingHash,
    dragOverKey,
    onGripPointerDown: handleGripPointerDown,
    onEditAppearance: (hash: string) => setAppearanceEdit({ kind: 'clip', hash }),
    onEditTrim: setTrimEditHash,
    onClipMenu: (hash: string, x: number, y: number) => setMenu({ kind: 'clip', hash, x, y }),
    renamingHash,
    onRenameClip: setRenamingHash,
    positionOf,
    positionColors,
    hotkeys,
    onShowPositions: showPositions,
  };
  const clipBlocked = clipBlockedReason(clips);
  // Resolved from the live list rather than snapshotted, so the picker reflects
  // what it just set and closes on its own if the clip is removed underneath it.
  const trimEditClip = trimEditHash === null ? null : (clips.find((c) => c.hash === trimEditHash) ?? null);
  const appearanceClip = appearanceEdit?.kind === 'clip' ? (clips.find((c) => c.hash === appearanceEdit.hash) ?? null) : null;
  const menuClip = menu?.kind === 'clip' ? (clips.find((c) => c.hash === menu.hash) ?? null) : null;
  const menuGroup = menu?.kind === 'group' ? (groups.find((g) => g.id === menu.id) ?? null) : null;

  return (
    <div className="soundboard-manager" id="section-soundboard-catalog">
      {/* Both sections anchor above the view switch, so a jump to either never scrolls it out of sight. */}
      <span id="section-soundboard-positions" aria-hidden />
      <div className="soundboard-manager__header">
        <h4 className="soundboard-manager__title">{sectionTitle('section-soundboard-catalog')}</h4>
        <SegmentedGroup
          value={view}
          onChange={setView}
          options={[
            { value: 'sounds', label: 'Sounds' },
            { value: 'positions', label: 'Positions' },
          ]}
        />
        {notice ? (
          <span
            className="soundboard-manager__notice"
            role="status"
            title={(typeof notice === 'string' ? notice : notice.title) ?? (typeof notice === 'string' ? notice : notice.text)}
          >
            <AlertTriangle size={12} />
            {typeof notice === 'string' ? notice : notice.text}
          </span>
        ) : (
          <span className="soundboard-manager__counts">
            <strong className={statClass(active.length, MAX_ACTIVE_SOUNDBOARD_CLIPS)}>{active.length}</strong> /{' '}
            {MAX_ACTIVE_SOUNDBOARD_CLIPS} active ·{' '}
            <strong className={statClass(clips.length, MAX_LOCAL_SOUNDBOARD_CLIPS)}>{clips.length}</strong> /{' '}
            {MAX_LOCAL_SOUNDBOARD_CLIPS} stored
          </span>
        )}
      </div>

      {view === 'sounds' ? (
        <>
          <div className="mod-row">
            <input
              className="input mod-row__select"
              placeholder="New group name"
              value={newGroupName}
              disabled={disabled}
              onChange={(e) => setNewGroupName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleCreate();
              }}
            />
            <button className="seg-btn" disabled={disabled || !newGroupName.trim()} onClick={handleCreate}>
              Add Group
            </button>
          </div>

          {/* Deleting every group is allowed, so this is a state the user
              can reach deliberately — say what to do rather than leaving an
              empty list. */}
          {groups.length === 0 && (
            <p className="soundboard-manager__empty-hint">
              No groups yet. Add one above to start building your soundboard.
            </p>
          )}

          {groups.map((group) => (
            <GroupGroup
              key={group.id}
              group={group}
              clips={clipsInGroup(clips, group.id)}
              disabled={disabled}
              soundboardVolume={soundboardVolume}
              clipBlockedReason={clipBlocked}
              groupHotkey={groupHotkeys[group.id] ?? ''}
              onGroupMenu={(id, x, y) => setMenu({ kind: 'group', id, x, y })}
              renaming={renamingGroupId === group.id}
              onRenameGroup={(on) => setRenamingGroupId(on ? group.id : null)}
              onGroupGripPointerDown={handleGroupGripPointerDown}
              isGroupDragging={draggingGroupId === group.id}
              isCollapsed={collapsedGroups.has(group.id)}
              onToggleCollapse={(val) => onToggleCollapseGroup(group.id, val)}
              {...rowContext}
            />
          ))}
        </>
      ) : (
        <SoundboardPositionsView
          positionColors={positionColors}
          onEditPositionColor={(position) => setAppearanceEdit({ kind: 'position', position })}
          disabled={disabled}
        />
      )}

      {dragStart && dragPos && (
        <div className="soundboard-manager__drag-ghost" style={{ left: dragPos.x, top: dragPos.y }}>
          <GripVertical size={14} />
        </div>
      )}

      {/* Menus and overlays render HERE — siblings of the whole group list —
          and not inside a row, so no ancestor carries a `data-soundboard-*`
          attribute and the drag's elementFromPoint hit-test can never resolve
          one as a drop target. A backdrop also covers every grip while open. */}
      {menuClip && (
        <ContextMenu x={menu!.x} y={menu!.y} nested onClose={() => setMenu(null)}>
          <button
            className="menu-item"
            onClick={() => {
              setRenamingHash(menuClip.hash);
              setMenu(null);
            }}
          >
            <Pencil size={14} />
            Rename
          </button>
          <button
            className="menu-item"
            onClick={() => {
              setTrimEditHash(menuClip.hash);
              setMenu(null);
            }}
          >
            <Scissors size={14} />
            Trim…
          </button>
          <button
            className="menu-item"
            onClick={() => {
              setAppearanceEdit({ kind: 'clip', hash: menuClip.hash });
              setMenu(null);
            }}
          >
            <Palette size={14} />
            Icon and color…
          </button>
          <hr className="ctx-menu__divider" />
          <button
            className="menu-item menu-item--danger"
            onClick={() => {
              removeClip(menuClip.hash);
              setMenu(null);
            }}
          >
            <X size={14} />
            Remove from library
          </button>
        </ContextMenu>
      )}

      {menuGroup && (
        <GroupMenu
          x={menu!.x}
          y={menu!.y}
          groupId={menuGroup.id}
          soundCount={clipsInGroup(clips, menuGroup.id).length}
          isLastGroup={groups.length === 1}
          onRename={() => setRenamingGroupId(menuGroup.id)}
          onClose={() => setMenu(null)}
        />
      )}

      {trimEditClip && (
        <SoundboardTrimEditor
          clip={trimEditClip}
          soundboardVolume={soundboardVolume}
          onClose={() => setTrimEditHash(null)}
        />
      )}

      {appearanceClip && (
        <SoundboardAppearancePicker
          heading={`Appearance of “${appearanceClip.name}”`}
          icon={{ current: appearanceClip.icon ?? null, onPick: (icon) => setClipIcon(appearanceClip.hash, icon) }}
          color={
            positionColors
              ? undefined
              : {
                  current: appearanceClip.color ?? null,
                  selfColor,
                  onPick: (color) => {
                    setClipColor(appearanceClip.hash, color);
                    setAppearanceEdit(null);
                  },
                }
          }
          onShowPositions={() => {
            setAppearanceEdit(null);
            showPositions();
          }}
          onClose={() => setAppearanceEdit(null)}
        />
      )}

      {appearanceEdit?.kind === 'position' && (
        <SoundboardAppearancePicker
          heading={`Color for position ${appearanceEdit.position + 1}`}
          color={{
            current: positionColors?.[appearanceEdit.position] || null,
            selfColor,
            onPick: (color) => {
              onSetPositionColor(appearanceEdit.position, color);
              setAppearanceEdit(null);
            },
          }}
          onClose={() => setAppearanceEdit(null)}
        />
      )}
    </div>
  );
}

interface GroupMenuProps {
  x: number;
  y: number;
  groupId: string;
  soundCount: number;
  /** The last group has nowhere to move its sounds to, so only deleting them with it is offered. */
  isLastGroup: boolean;
  onRename: () => void;
  onClose: () => void;
}

/** A component of its own so the arm state dies with the menu. */
function GroupMenu({ x, y, groupId, soundCount, isLastGroup, onRename, onClose }: GroupMenuProps): React.JSX.Element {
  const del = useArmThenConfirm();
  const sounds = `${soundCount} sound${soundCount === 1 ? '' : 's'}`;
  return (
    <ContextMenu x={x} y={y} nested onClose={onClose}>
      <button
        className="menu-item"
        onClick={() => {
          onRename();
          onClose();
        }}
      >
        <Pencil size={14} />
        Rename
      </button>
      <hr className="ctx-menu__divider" />
      {(soundCount === 0 || !isLastGroup) && (
        <button
          className="menu-item menu-item--danger"
          title={soundCount > 0 ? 'Its sounds move to the first other group.' : undefined}
          onClick={() => {
            deleteGroup(groupId);
            onClose();
          }}
        >
          <Trash2 size={14} />
          Delete group
        </button>
      )}
      {soundCount > 0 && (
        // The one item whose first click must not close the menu, like UserContextMenu's Ban.
        <button
          className={`menu-item menu-item--danger${del.armed ? ' menu-item--armed-danger' : ''}`}
          onClick={() =>
            del.press(() => {
              deleteGroup(groupId, true);
              onClose();
            })
          }
        >
          {del.armed ? (
            <>
              <AlertTriangle size={14} />
              Click again to delete {sounds}
            </>
          ) : (
            <>
              <Trash2 size={14} />
              Delete group and its {sounds}
            </>
          )}
        </button>
      )}
    </ContextMenu>
  );
}
