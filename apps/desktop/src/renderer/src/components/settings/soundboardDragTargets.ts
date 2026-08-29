import { UNCATEGORIZED_CATEGORY_ID } from '@chickadee/shared';

/**
 * Drag-target resolution for the sounds manager's custom pointer-events
 * drag-and-drop. Split out of the manager because it is the one part with no
 * React in it: given a point and what is being dragged, decide what a drop
 * there would do.
 */
/** Which list a drag is reordering. Kept explicit so a category drag can never resolve to a clip drop target, or vice versa. */
export type DragKind = 'clip' | 'category';

export interface DragStart {
  kind: DragKind;
  /** Clip hash, or category id for a category drag. */
  id: string;
  x: number;
  y: number;
}

export interface ClipDropTarget {
  kind: 'clip';
  categoryId: string;
  beforeHash: string | null;
  /** What to compare against for highlighting — a clip hash (row-precise) or a category id. */
  highlightKey: string;
}

export interface CategoryDropTarget {
  kind: 'category';
  beforeId: string | null;
  highlightKey: string;
}

export type DragTarget = ClipDropTarget | CategoryDropTarget;

/**
 * Hit-test the element under (x, y) against the data attributes ClipDropZone
 * (data-soundboard-category) and ClipRow (data-soundboard-hash) render, to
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
export function resolveCategoryDropTarget(el: Element, draggingId: string, y: number): CategoryDropTarget | null {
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

export function resolveDropTarget(x: number, y: number, drag: DragStart): DragTarget | null {
  const el = document.elementFromPoint(x, y);
  if (!el) return null;
  return drag.kind === 'clip' ? resolveClipDropTarget(el, drag.id) : resolveCategoryDropTarget(el, drag.id, y);
}

