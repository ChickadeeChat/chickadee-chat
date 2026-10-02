// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ROOM_ICONS, RoomIcon } from './RoomIcon';

afterEach(cleanup);

describe('RoomIcon', () => {
  // A replaced SVG under a press loses the click: the room row re-renders on pointerdown.
  it('keeps the same SVG node across a re-render', () => {
    const { container, rerender } = render(<RoomIcon name={ROOM_ICONS[0]!} />);
    const svg = container.querySelector('svg');
    expect(svg).not.toBeNull();
    rerender(<RoomIcon name={ROOM_ICONS[0]!} size={24} />);
    expect(container.querySelector('svg')).toBe(svg);
  });
});
