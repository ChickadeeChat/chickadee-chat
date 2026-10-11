// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { CustomSelect, placeSelectMenu } from './CustomSelect';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const VH = 600;
// 8px margin and 4px gap on either side of a trigger spanning 400..420.
const TRIGGER = { top: 400, bottom: 420 };

describe('placeSelectMenu', () => {
  it('opens below when the menu fits there, with the room below as its cap', () => {
    expect(placeSelectMenu(TRIGGER, 100, VH)).toEqual({ top: 424, room: 168 });
    expect(placeSelectMenu(TRIGGER, 168, VH)).toEqual({ top: 424, room: 168 });
  });

  it('opens above, growing up from the trigger, when only the space above fits it', () => {
    expect(placeSelectMenu(TRIGGER, 169, VH)).toEqual({ bottom: 204, room: 388 });
  });

  it('takes the roomier side, and scrolls, when the menu fits on neither', () => {
    expect(placeSelectMenu({ top: 100, bottom: 120 }, 500, VH)).toEqual({ top: 124, room: 468 });
    expect(placeSelectMenu({ top: 500, bottom: 520 }, 500, VH)).toEqual({ bottom: 104, room: 488 });
  });

  it('never reports negative room for a trigger at the very edge', () => {
    expect(placeSelectMenu({ top: 590, bottom: 610 }, 50, VH)).toEqual({ bottom: 14, room: 578 });
  });
});

describe('CustomSelect', () => {
  const OPTIONS = ['Unlimited', '5 Mbps', '10 Mbps'].map((label, i) => ({ value: String(i), label }));

  it('opens upward from a trigger near the bottom of the window', () => {
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(VH);
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(180);
    render(<CustomSelect value="0" onChange={() => {}} options={OPTIONS} />);
    const trigger = screen.getByRole('button', { name: 'Unlimited' });
    vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue(
      DOMRect.fromRect({ x: 50, y: TRIGGER.top, width: 120, height: TRIGGER.bottom - TRIGGER.top }),
    );
    fireEvent.click(trigger);

    const menu = document.querySelector<HTMLElement>('.custom-select__menu')!;
    expect(menu.style.bottom).toBe('204px');
    expect(menu.style.top).toBe('');
    expect(menu.style.getPropertyValue('--menu-room')).toBe('388px');
    expect(menu.style.left).toBe('50px');
  });

  it('closes on a pick and reports it', () => {
    const onChange = vi.fn();
    render(<CustomSelect value="0" onChange={onChange} options={OPTIONS} />);
    fireEvent.click(screen.getByRole('button', { name: 'Unlimited' }));
    fireEvent.click(screen.getByRole('button', { name: '10 Mbps' }));
    expect(onChange).toHaveBeenCalledWith('2');
    expect(screen.queryByRole('list')).toBeNull();
  });
});
