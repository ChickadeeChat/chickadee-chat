// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { MAX_PEERS_HYBRID } from '@chickadee/shared';
import { RoomLayout } from './RoomLayout';

const tiles = (
  <>
    <li data-tile="a" />
    <li data-tile="b" />
    <li data-tile="c" />
  </>
);

const layout = (stage: React.ReactNode | null, count = 3) => (
  <RoomLayout stage={stage} count={count} tiles={tiles} toasts={null} />
);

const tileNodes = (c: HTMLElement): Element[] => Array.from(c.querySelectorAll('li[data-tile]'));

describe('RoomLayout', () => {
  afterEach(cleanup);

  it('keeps the same tile nodes across gallery <-> theater', () => {
    const { container, rerender } = render(layout(null));
    const before = tileNodes(container);
    expect(before).toHaveLength(3);
    expect(container.querySelector('ul')?.className).toContain('grid');

    rerender(layout(<div data-stage />));
    expect(container.querySelector('ul')?.className).toContain('filmstrip');
    const theater = tileNodes(container);
    before.forEach((n, i) => {
      expect(theater[i]).toBe(n);
      expect(document.contains(n)).toBe(true);
    });

    rerender(layout(null));
    expect(container.querySelector('ul')?.className).toContain('grid');
    const back = tileNodes(container);
    before.forEach((n, i) => expect(back[i]).toBe(n));
  });

  it('clamps data-count at the room cap', () => {
    const { container } = render(layout(null, MAX_PEERS_HYBRID + 5));
    expect(container.querySelector('ul')?.getAttribute('data-count')).toBe(String(MAX_PEERS_HYBRID));
  });
});
