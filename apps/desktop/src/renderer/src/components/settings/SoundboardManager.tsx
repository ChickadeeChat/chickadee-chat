import { useEffect, useState } from 'react';
import { AlertTriangle, GripVertical } from 'lucide-react';
import type { SoundboardGroup, SoundboardIconName, SoundboardLibraryClip } from '@chickadee/shared';
import { MAX_ACTIVE_SOUNDBOARD_CLIPS, MAX_LOCAL_SOUNDBOARD_CLIPS, remainingActiveSlots } from '@chickadee/shared';
import { SoundboardIconPicker } from './SoundboardIconPicker';
import { SoundboardColorPicker } from './SoundboardColorPicker';
import { GroupGroup } from './SoundboardGroupRow';
import { SoundboardHotkeyProfile } from './SoundboardHotkeyProfile';
import { resolveDropTarget, type DragStart, type DragTarget } from './soundboardDragTargets';

interface SoundboardManagerProps {
  clips: SoundboardLibraryClip[];
  groups: SoundboardGroup[];
  activeClipCount: number;
  /** Transient feedback for the last action — rendered in the totals row, which is always one line, so it can never shift the list. */
  notice: string | null;
  disabled: boolean;
  soundboardVolume: number;
  onAddFiles: (groupId?: string) => void;
  onAddFilesFromPaths: (paths: string[], groupId?: string) => void;
  isAddingFiles: boolean;
  onRemoveClip: (hash: string) => void;
  onCreateGroup: (name: string) => void;
  onRenameGroup: (id: string, name: string) => void;
  onDeleteGroup: (id: string) => void;
  onSetClipShared: (hash: string, shared: boolean) => void;
  onSetGroupShared: (id: string, shared: boolean) => void;
  onMoveClip: (hash: string, groupId: string, beforeHash: string | null) => void;
  onReorderGroup: (id: string, beforeId: string | null) => void;
  /** Active clips in display order — index N is what trigger position N plays. Drives the hotkey-profile column. */
  activeOwnClips: SoundboardLibraryClip[];
  /** Index-aligned accelerators for the trigger positions, already normalized. */
  hotkeys: string[];
  /** Bind (or clear, with '') the key for one position — the same value Settings → Keybindings edits. */
  onBindPositionKey: (position: number, key: string) => void;
  midiNotes: (number | null)[];
  onBindPositionMidiNote: (position: number, note: number | null) => void;
  learnPosition: number | null;
  onLearnPosition: (position: number | null) => void;
  onRenameClip: (hash: string, name: string) => void;
  selfColor: string;
  onSetClipIcon: (hash: string, icon: SoundboardIconName | null) => void;
  onSetClipColor: (hash: string, color: string | null) => void;
  /** Index-aligned tile colours for the trigger positions, or null when colouring by clip. */
  positionColors: string[] | null;
  /** Set (or clear, with null) one position's colour. */
  onSetPositionColor: (position: number, color: string | null) => void;
  groupHotkeys: Record<string, string>;
  onBindGroupKey: (groupId: string, key: string) => void;
  groupMidiNotes: Record<string, number | null>;
  onBindGroupMidiNote: (groupId: string, note: number | null) => void;
  midiEnabled: boolean;
  midiAvailable: boolean;
  learnGroup: string | null;
  onLearnGroup: (groupId: string | null) => void;
  collapsedGroups: Set<string>;
  onToggleCollapseGroup: (groupId: string, collapsed?: boolean) => void;
}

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
 * The "sounds manager" in Settings → Soundboard: a lightweight group
 * organizer over the user's local clip library (up to MAX_LOCAL_SOUNDBOARD_CLIPS
 * clips). Sharing is PER CLIP; a group's Active/Partial/Inactive button is
 * derived from its clips and bulk-writes them, filling to the
 * MAX_ACTIVE_SOUNDBOARD_CLIPS cap rather than refusing, so the only blocked
 * control here is an individual clip's own switch. Groups never reach the
 * trigger panel: they are organization here and ordering on the wire.
 *
 * A first run is seeded with one "Ungrouped" group so a new user has
 * somewhere to drop a sound, but nothing is permanent: every row is renameable,
 * reorderable and deletable, and deleting them all is a legal state the user
 * leaves by adding one. Deleting the LAST group is the one case worth
 * flagging, since its clips have nowhere to cascade to and go with it — which is
 * why that button's armed state reads "Delete sounds?" rather than "Confirm?".
 *
 * Clips move between groups, and reorder within one, via a CUSTOM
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
  groups,
  activeClipCount,
  notice,
  disabled,
  soundboardVolume,
  onAddFiles,
  onAddFilesFromPaths,
  isAddingFiles,
  onRemoveClip,
  onCreateGroup,
  onRenameGroup,
  onDeleteGroup,
  onSetClipShared,
  onSetGroupShared,
  onMoveClip,
  onReorderGroup,
  activeOwnClips,
  hotkeys,
  onBindPositionKey,
  midiNotes,
  onBindPositionMidiNote,
  learnPosition,
  onLearnPosition,
  onRenameClip,
  selfColor,
  onSetClipIcon,
  onSetClipColor,
  positionColors,
  onSetPositionColor,
  groupHotkeys,
  onBindGroupKey,
  groupMidiNotes,
  onBindGroupMidiNote,
  midiEnabled,
  midiAvailable,
  learnGroup,
  onLearnGroup,
  collapsedGroups,
  onToggleCollapseGroup,
}: SoundboardManagerProps): React.JSX.Element {
  const [newGroupName, setNewGroupName] = useState('');
  /** Hash of the clip whose icon picker is open, or null for closed. */
  const [iconEditHash, setIconEditHash] = useState<string | null>(null);
  /**
   * Which colour picker is open, or null for closed. A union rather than two
   * nullable states so "one picker at a time" holds by construction — the same
   * shape `DragStart` uses just below.
   */
  const [colorEdit, setColorEdit] = useState<{ kind: 'clip'; hash: string } | { kind: 'position'; position: number } | null>(null);
  const [dragStart, setDragStart] = useState<DragStart | null>(null);
  const [dragPos, setDragPos] = useState<{ x: number; y: number } | null>(null);
  const [dragOverKey, setDragOverKey] = useState<string | null>(null);
  const draggingHash = dragStart?.kind === 'clip' ? dragStart.id : null;
  const draggingGroupId = dragStart?.kind === 'group' ? dragStart.id : null;

  function handleCreate(): void {
    const name = newGroupName.trim();
    if (!name) return;
    onCreateGroup(name);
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
        onMoveClip(dragStart!.id, target.groupId, target.beforeHash);
        onToggleCollapseGroup(target.groupId, false);
      } else if (target?.kind === 'group') {
        onReorderGroup(dragStart!.id, target.beforeId);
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
  }, [dragStart, onMoveClip, onReorderGroup]);

  const dragContext = { draggingHash, dragOverKey, onGripPointerDown: handleGripPointerDown };
  const clipBlocked = clipBlockedReason(clips);
  // Resolved from the live list rather than snapshotted, so the picker reflects
  // the icon it just set and closes on its own if the clip is removed
  // underneath it (e.g. the manifest changes while it's open).
  const iconEditClip = iconEditHash === null ? null : (clips.find((c) => c.hash === iconEditHash) ?? null);
  const colorEditClip = colorEdit?.kind === 'clip' ? (clips.find((c) => c.hash === colorEdit.hash) ?? null) : null;
  // One target, so the overlay has ONE mount site rather than two near-identical
  // blocks. Position colours live in settings, clip colours in the manifest, which is
  // the only thing that differs between the two arms.
  const colorTarget =
    colorEdit?.kind === 'position'
      ? {
          heading: `Color for position ${colorEdit.position + 1}`,
          current: positionColors?.[colorEdit.position] || null,
          commit: (color: string | null) => onSetPositionColor(colorEdit.position, color),
        }
      : colorEditClip
        ? {
            heading: `Color for “${colorEditClip.name}”`,
            current: colorEditClip.color ?? null,
            commit: (color: string | null) => onSetClipColor(colorEditClip.hash, color),
          }
        : null;

  return (
    <div className="soundboard-manager">
      {/* The notice shares the ALWAYS-PRESENT totals line rather than getting a
          row of its own: a row that appears and vanishes pushes the whole clip
          list down and back, which is exactly what made the old per-group
          message disruptive. Both halves are single-line and nowrap, so this
          row's height is fixed whether or not there is anything to say — and
          the notice lands beside the counter it is explaining. */}
      <p className="hint soundboard-manager__totals">
        <span className="soundboard-manager__counts">
          <strong className={statClass(activeClipCount, MAX_ACTIVE_SOUNDBOARD_CLIPS)}>
            {activeClipCount}/{MAX_ACTIVE_SOUNDBOARD_CLIPS}
          </strong>{' '}
          active clips (
          <strong className={statClass(clips.length, MAX_LOCAL_SOUNDBOARD_CLIPS)}>
            {clips.length}/{MAX_LOCAL_SOUNDBOARD_CLIPS}
          </strong>{' '}
          total clips)
        </span>
        {notice && (
          <span className="soundboard-manager__notice" role="status" title={notice}>
            <AlertTriangle size={12} />
            {notice}
          </span>
        )}
      </p>


      {/* Two columns, two scrollbars: the catalog on the left and every
          trigger position on the right. Positional bindings re-point
          themselves whenever clips are activated or reordered, which is the
          launchpad behaviour the feature wants — but it was previously
          readable only by scanning the whole catalog for active clips and
          reading a key off each row. Putting the positions in their own list
          beside it makes the whole mapping visible at a glance, and is why
          the per-clip keybind control in a catalog row is gone. */}
      <div className="soundboard-manager__columns">
        <section className="soundboard-manager__column">
          <h4 className="soundboard-manager__column-title">Sound Catalog</h4>
          <div className="soundboard-manager__column-body">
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
              empty column. */}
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
              onAddFiles={onAddFiles}
              onAddFilesFromPaths={onAddFilesFromPaths}
              isAddingFiles={isAddingFiles}
              onRemoveClip={onRemoveClip}
              onRenameClip={onRenameClip}
              onEditIcon={setIconEditHash}
              onRenameGroup={onRenameGroup}
              onDeleteGroup={onDeleteGroup}
              onSetClipShared={onSetClipShared}
              onSetGroupShared={onSetGroupShared}
              isLastGroup={groups.length === 1}
              onGroupGripPointerDown={handleGroupGripPointerDown}
              isGroupDragging={draggingGroupId === group.id}
              isCollapsed={collapsedGroups.has(group.id)}
              onToggleCollapse={(val) => onToggleCollapseGroup(group.id, val)}
              onEditColor={(hash) => setColorEdit({ kind: 'clip', hash })}
              showColor={!positionColors}
              {...dragContext}
            />
          ))}
          </div>
        </section>

        <section className="soundboard-manager__column">
          <h4 className="soundboard-manager__column-title">Hotkey Profile</h4>
          <div className="soundboard-manager__column-body">
            <SoundboardHotkeyProfile
              activeOwnClips={activeOwnClips}
              hotkeys={hotkeys}
              onBindPositionKey={onBindPositionKey}
              midiNotes={midiNotes}
              onBindPositionMidiNote={onBindPositionMidiNote}
              learnPosition={learnPosition}
              onLearnPosition={onLearnPosition}
              positionColors={positionColors}
              onEditPositionColor={(position) => setColorEdit({ kind: 'position', position })}
              groups={groups}
              groupHotkeys={groupHotkeys}
              onBindGroupKey={onBindGroupKey}
              groupMidiNotes={groupMidiNotes}
              onBindGroupMidiNote={onBindGroupMidiNote}
              midiEnabled={midiEnabled}
              midiAvailable={midiAvailable}
              learnGroup={learnGroup}
              onLearnGroup={onLearnGroup}
              disabled={disabled}
            />
          </div>
        </section>
      </div>

      {dragStart && dragPos && (
        <div className="soundboard-manager__drag-ghost" style={{ left: dragPos.x, top: dragPos.y }}>
          <GripVertical size={14} />
        </div>
      )}

      {/* Rendered HERE — a sibling of the whole group list — and not inside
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

      {colorTarget && (
        <SoundboardColorPicker
          heading={colorTarget.heading}
          current={colorTarget.current}
          selfColor={selfColor}
          onPick={(color) => {
            colorTarget.commit(color);
            setColorEdit(null);
          }}
          onClose={() => setColorEdit(null)}
        />
      )}
    </div>
  );
}
