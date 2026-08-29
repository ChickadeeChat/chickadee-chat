// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { UNCATEGORIZED_CATEGORY_ID } from '@chickadee/shared';
import { resolveCategoryDropTarget, resolveClipDropTarget } from './soundboardDragTargets';

/** One category row containing a clip zone with the given clip hashes. */
function categoryRow(id: string, hashes: string[]): HTMLElement {
  const row = document.createElement('div');
  row.dataset.soundboardCategoryRow = id;
  const zone = document.createElement('div');
  zone.dataset.soundboardCategory = id;
  for (const hash of hashes) {
    const clip = document.createElement('div');
    clip.dataset.soundboardHash = hash;
    zone.appendChild(clip);
  }
  row.appendChild(zone);
  document.body.appendChild(row);
  return row;
}

const clipEl = (row: HTMLElement, hash: string): HTMLElement =>
  row.querySelector<HTMLElement>(`[data-soundboard-hash="${hash}"]`)!;
const zoneEl = (row: HTMLElement): HTMLElement => row.querySelector<HTMLElement>('[data-soundboard-category]')!;

/** getBoundingClientRect is a stub in jsdom, so rows get an explicit box. */
function withBox(el: HTMLElement, top: number, height: number): void {
  el.getBoundingClientRect = () => ({ top, height, bottom: top + height, left: 0, right: 0, width: 0, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
}

afterEach(() => { document.body.innerHTML = ''; });

describe('resolveClipDropTarget', () => {
  it('inserts before the row it lands on', () => {
    const row = categoryRow('cat-a', ['h1', 'h2']);
    expect(resolveClipDropTarget(clipEl(row, 'h2'), 'h1')).toEqual({
      kind: 'clip',
      categoryId: 'cat-a',
      beforeHash: 'h2',
      highlightKey: 'h2',
    });
  });

  /**
   * The hit test fires once at the pointerdown position, which IS the dragged
   * row — so without this a plain click on the grip would silently move the clip
   * to the end of its own category.
   */
  it('is a no-op over the dragged row itself', () => {
    const row = categoryRow('cat-a', ['h1', 'h2']);
    expect(resolveClipDropTarget(clipEl(row, 'h1'), 'h1')).toBeNull();
  });

  it('appends when it lands on a zone but not a row', () => {
    const row = categoryRow('cat-a', ['h1']);
    expect(resolveClipDropTarget(zoneEl(row), 'h9')).toEqual({
      kind: 'clip',
      categoryId: 'cat-a',
      beforeHash: null,
      highlightKey: 'cat-a',
    });
  });

  it('is null outside any zone', () => {
    const stray = document.createElement('div');
    document.body.appendChild(stray);
    expect(resolveClipDropTarget(stray, 'h1')).toBeNull();
  });

  it('falls back to Uncategorized when a row has no owning zone', () => {
    const orphan = document.createElement('div');
    orphan.dataset.soundboardHash = 'h1';
    document.body.appendChild(orphan);
    expect(resolveClipDropTarget(orphan, 'h9')?.categoryId).toBe(UNCATEGORIZED_CATEGORY_ID);
  });
});

describe('resolveCategoryDropTarget', () => {
  it('lands before the hovered row in its top half', () => {
    const row = categoryRow('cat-b', []);
    withBox(row, 100, 40);
    expect(resolveCategoryDropTarget(row, 'cat-a', 110)).toEqual({
      kind: 'category',
      beforeId: 'cat-b',
      highlightKey: 'above:cat-b',
    });
  });

  /** Without the midpoint split, the last position would be unreachable — and
   *  category order is what assigns hotkey position blocks. */
  it('lands after the hovered row in its bottom half, at the end when it is last', () => {
    const row = categoryRow('cat-b', []);
    withBox(row, 100, 40);
    expect(resolveCategoryDropTarget(row, 'cat-a', 135)).toEqual({
      kind: 'category',
      beforeId: null,
      highlightKey: 'below:cat-b',
    });
  });

  it('targets the following row when the bottom half has a successor', () => {
    const first = categoryRow('cat-b', []);
    categoryRow('cat-c', []);
    withBox(first, 100, 40);
    expect(resolveCategoryDropTarget(first, 'cat-a', 135)?.beforeId).toBe('cat-c');
  });

  it('is a no-op over the dragged category, and over a drop that would not move it', () => {
    const first = categoryRow('cat-a', []);
    categoryRow('cat-b', []);
    withBox(first, 100, 40);
    expect(resolveCategoryDropTarget(first, 'cat-a', 110)).toBeNull();
    // Bottom half of the row directly above the dragged one: already in place.
    expect(resolveCategoryDropTarget(first, 'cat-b', 135)).toBeNull();
  });

  it('is null outside any category row', () => {
    const stray = document.createElement('div');
    document.body.appendChild(stray);
    expect(resolveCategoryDropTarget(stray, 'cat-a', 0)).toBeNull();
  });
});
