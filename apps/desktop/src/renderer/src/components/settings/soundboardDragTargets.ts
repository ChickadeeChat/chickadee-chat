import { UNGROUPED_GROUP_ID } from '@chickadee/shared';

/**
 * Drag-target resolution for the sounds manager's custom pointer-events
 * drag-and-drop. Split out of the manager because it is the one part with no
 * React in it: given a point and what is being dragged, decide what a drop
 * there would do.
 */
/** Which list a drag is reordering. Kept explicit so a group drag can never resolve to a clip drop target, or vice versa. */
export type DragKind = 'clip' | 'group';

export interface DragStart {
  kind: DragKind;
  /** Clip hash, or group id for a group drag. */
  id: string;
  x: number;
  y: number;
}

export interface ClipDropTarget {
  kind: 'clip';
  groupId: string;
  beforeHash: string | null;
  /** What to compare against for highlighting — a clip hash (row-precise) or a group id. */
  highlightKey: string;
}

export interface GroupDropTarget {
  kind: 'group';
  beforeId: string | null;
  highlightKey: string;
}

export type DragTarget = ClipDropTarget | GroupDropTarget;

/**
 * Hit-test the element under (x, y) against the data attributes ClipDropZone
 * (data-soundboard-group) and ClipRow (data-soundboard-hash) render, to
 * resolve what a drop at this position would do. Landing on a row inserts
 * before it (within that row's own zone); landing on a zone's empty space
 * appends to its end; landing outside any zone is not a valid drop.
 */
export function resolveClipDropTarget(el: Element, draggingHash: string): ClipDropTarget | null {
  const rowEl = el.closest<HTMLElement>('[data-soundboard-hash]');
  if (rowEl) {
    const hash = rowEl.dataset.soundboardHash!;
    // Hovering (or releasing without ever moving — the initial apply() call
    // below fires at the pointerdown position, which IS the dragged row's own
    // grip) over the row being dragged is a no-op, not "append to end of my
    // own group": without this, a plain click on the grip — no movement
    // at all — silently bumped that clip to the bottom of its list.
    if (hash === draggingHash) return null;
    const zoneEl = rowEl.closest<HTMLElement>('[data-soundboard-group]');
    const groupId = zoneEl?.dataset.soundboardGroup ?? UNGROUPED_GROUP_ID;
    return { kind: 'clip', groupId, beforeHash: hash, highlightKey: hash };
  }

  const zoneEl = el.closest<HTMLElement>('[data-soundboard-group]');
  if (zoneEl) {
    const groupId = zoneEl.dataset.soundboardGroup ?? UNGROUPED_GROUP_ID;
    return { kind: 'clip', groupId, beforeHash: null, highlightKey: groupId };
  }

  return null;
}

/**
 * Resolve a group drag against the enclosing `data-soundboard-group-row`.
 * A clip zone lives inside its group's row, so hovering anywhere in a
 * group — header or clips — targets that group.
 *
 * Which HALF of the row the pointer is in decides before-vs-after. Without
 * that, "insert before the hovered row" makes the last position unreachable,
 * and group order is what assigns hotkey position blocks — so being unable
 * to move a group last would be a real functional gap, not a nicety.
 */
export function resolveGroupDropTarget(el: Element, draggingId: string, y: number): GroupDropTarget | null {
  const rowEl = el.closest<HTMLElement>('[data-soundboard-group-row]');
  if (!rowEl) return null;
  const id = rowEl.dataset.soundboardGroupRow!;
  if (id === draggingId) return null;

  const rect = rowEl.getBoundingClientRect();
  if (y <= rect.top + rect.height / 2) return { kind: 'group', beforeId: id, highlightKey: `above:${id}` };

  // Below the midpoint: land before whichever group follows this one, or at
  // the very end when there is none.
  const next = rowEl.nextElementSibling as HTMLElement | null;
  const nextId = next?.dataset.soundboardGroupRow ?? null;
  if (nextId === draggingId) return null; // already immediately after the target
  return { kind: 'group', beforeId: nextId, highlightKey: `below:${id}` };
}

export function resolveDropTarget(x: number, y: number, drag: DragStart): DragTarget | null {
  const el = document.elementFromPoint(x, y);
  if (!el) return null;
  return drag.kind === 'clip' ? resolveClipDropTarget(el, drag.id) : resolveGroupDropTarget(el, drag.id, y);
}

