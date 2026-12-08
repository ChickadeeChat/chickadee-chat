// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { SpaceInfo } from '@chickadee/shared';
import { writeSettings } from '../../lib/settings';
import { patchSpace, readSpace } from '../../lib/spaceRecord';
import { SpaceNoteBar } from './SpaceNote';

afterEach(cleanup);

const seed = (over: Partial<SpaceInfo> = {}): void =>
  writeSettings({ spaces: [{ id: 's', name: 'S', ownerId: 'a', rooms: [], ...over }] });

function renderBar(isOwner = false) {
  const view = render(<SpaceNoteBar space={readSpace('s')!} isOwner={isOwner} />);
  return () => view.rerender(<SpaceNoteBar space={readSpace('s')!} isOwner={isOwner} />);
}

describe('SpaceNoteBar chip', () => {
  it('renders nothing for a non-owner with no note, and "Pin a note" for the owner', () => {
    seed();
    const { container } = render(<SpaceNoteBar space={readSpace('s')!} isOwner={false} />);
    expect(container.firstChild).toBeNull();
    cleanup();
    renderBar(true);
    const chip = screen.getByRole('button', { name: 'Pin a note' });
    expect(chip.className).not.toContain('--new');
  });

  it.each([
    ['Pinned note', { note: 'a', noteSeen: 'a' }, false],
    ['Note updated', { note: 'b', noteSeen: 'a' }, true],
    ['New note', { note: 'a' }, true],
  ] as const)('reads "%s"', (label, over, isNew) => {
    seed(over);
    renderBar();
    expect(screen.getByRole('button', { name: label }).className.includes('space-note-pin__btn--new')).toBe(isNew);
  });
});

describe('SpaceNoteBar seen mark', () => {
  it('opening the chip marks the note seen, so hiding it leaves "Pinned note"', () => {
    seed({ note: 'a' });
    const rerender = renderBar();
    fireEvent.click(screen.getByRole('button', { name: 'New note' }));
    expect(readSpace('s')!.noteSeen).toBe('a');

    fireEvent.click(screen.getByRole('button', { name: 'Hide note' }));
    rerender();
    expect(screen.getByRole('button', { name: 'Pinned note' }).className).not.toContain('--new');
  });

  it('marks an edit that arrives while open seen at once', () => {
    seed({ note: 'a', noteSeen: 'a' });
    const rerender = renderBar();
    fireEvent.click(screen.getByRole('button', { name: 'Pinned note' }));

    act(() => void patchSpace('s', { note: 'b' }));
    rerender();
    expect(readSpace('s')!.noteSeen).toBe('b');

    fireEvent.click(screen.getByRole('button', { name: 'Hide note' }));
    rerender();
    expect(screen.getByRole('button', { name: 'Pinned note' })).toBeTruthy();
  });
});
