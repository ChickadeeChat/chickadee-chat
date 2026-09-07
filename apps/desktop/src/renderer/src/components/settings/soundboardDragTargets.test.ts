// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { UNGROUPED_GROUP_ID } from '@chickadee/shared';
import { resolveGroupDropTarget, resolveClipDropTarget } from './soundboardDragTargets';

/** One group row containing a clip zone with the given clip hashes. */
function groupRow(id: string, hashes: string[]): HTMLElement {
  const row = document.createElement('div');
  row.dataset.soundboardGroupRow = id;
  const zone = document.createElement('div');
  zone.dataset.soundboardGroup = id;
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
const zoneEl = (row: HTMLElement): HTMLElement => row.querySelector<HTMLElement>('[data-soundboard-group]')!;

/** getBoundingClientRect is a stub in jsdom, so rows get an explicit box. */
function withBox(el: HTMLElement, top: number, height: number): void {
  el.getBoundingClientRect = () => ({ top, height, bottom: top + height, left: 0, right: 0, width: 0, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
}

afterEach(() => { document.body.innerHTML = ''; });

describe('resolveClipDropTarget', () => {
  it('inserts before the row it lands on', () => {
    const row = groupRow('cat-a', ['h1', 'h2']);
    expect(resolveClipDropTarget(clipEl(row, 'h2'), 'h1')).toEqual({
      kind: 'clip',
      groupId: 'cat-a',
      beforeHash: 'h2',
      highlightKey: 'h2',
    });
  });

  /**
   * The hit test fires once at the pointerdown position, which IS the dragged
   * row — so without this a plain click on the grip would silently move the clip
   * to the end of its own group.
   */
  it('is a no-op over the dragged row itself', () => {
    const row = groupRow('cat-a', ['h1', 'h2']);
    expect(resolveClipDropTarget(clipEl(row, 'h1'), 'h1')).toBeNull();
  });

  it('appends when it lands on a zone but not a row', () => {
    const row = groupRow('cat-a', ['h1']);
    expect(resolveClipDropTarget(zoneEl(row), 'h9')).toEqual({
      kind: 'clip',
      groupId: 'cat-a',
      beforeHash: null,
      highlightKey: 'cat-a',
    });
  });

  it('is null outside any zone', () => {
    const stray = document.createElement('div');
    document.body.appendChild(stray);
    expect(resolveClipDropTarget(stray, 'h1')).toBeNull();
  });

  it('falls back to Ungrouped when a row has no owning zone', () => {
    const orphan = document.createElement('div');
    orphan.dataset.soundboardHash = 'h1';
    document.body.appendChild(orphan);
    expect(resolveClipDropTarget(orphan, 'h9')?.groupId).toBe(UNGROUPED_GROUP_ID);
  });
});

describe('resolveGroupDropTarget', () => {
  it('lands before the hovered row in its top half', () => {
    const row = groupRow('cat-b', []);
    withBox(row, 100, 40);
    expect(resolveGroupDropTarget(row, 'cat-a', 110)).toEqual({
      kind: 'group',
      beforeId: 'cat-b',
      highlightKey: 'above:cat-b',
    });
  });

  /** Without the midpoint split, the last position would be unreachable — and
   *  group order is what assigns hotkey position blocks. */
  it('lands after the hovered row in its bottom half, at the end when it is last', () => {
    const row = groupRow('cat-b', []);
    withBox(row, 100, 40);
    expect(resolveGroupDropTarget(row, 'cat-a', 135)).toEqual({
      kind: 'group',
      beforeId: null,
      highlightKey: 'below:cat-b',
    });
  });

  it('targets the following row when the bottom half has a successor', () => {
    const first = groupRow('cat-b', []);
    groupRow('cat-c', []);
    withBox(first, 100, 40);
    expect(resolveGroupDropTarget(first, 'cat-a', 135)?.beforeId).toBe('cat-c');
  });

  it('is a no-op over the dragged group, and over a drop that would not move it', () => {
    const first = groupRow('cat-a', []);
    groupRow('cat-b', []);
    withBox(first, 100, 40);
    expect(resolveGroupDropTarget(first, 'cat-a', 110)).toBeNull();
    // Bottom half of the row directly above the dragged one: already in place.
    expect(resolveGroupDropTarget(first, 'cat-b', 135)).toBeNull();
  });

  it('is null outside any group row', () => {
    const stray = document.createElement('div');
    document.body.appendChild(stray);
    expect(resolveGroupDropTarget(stray, 'cat-a', 0)).toBeNull();
  });
});
