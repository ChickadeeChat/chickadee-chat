// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { CustomSelect, placeSelectMenu } from './CustomSelect';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const VH = 600;
// 8px margin and no gap on either side of a trigger spanning 400..420.
const TRIGGER = { top: 400, bottom: 420 };

describe('placeSelectMenu', () => {
  it('opens below when the menu fits there, with the room below as its cap', () => {
    expect(placeSelectMenu(TRIGGER, 100, VH)).toEqual({ top: 420, room: 172 });
    expect(placeSelectMenu(TRIGGER, 172, VH)).toEqual({ top: 420, room: 172 });
  });

  it('opens above, growing up from the trigger, when only the space above fits it', () => {
    expect(placeSelectMenu(TRIGGER, 173, VH)).toEqual({ bottom: 200, room: 392 });
  });

  it('takes the roomier side, and scrolls, when the menu fits on neither', () => {
    expect(placeSelectMenu({ top: 100, bottom: 120 }, 500, VH)).toEqual({ top: 120, room: 472 });
    expect(placeSelectMenu({ top: 500, bottom: 520 }, 500, VH)).toEqual({ bottom: 100, room: 492 });
  });

  it('never reports negative room for a trigger at the very edge', () => {
    expect(placeSelectMenu({ top: 590, bottom: 610 }, 50, VH)).toEqual({ bottom: 10, room: 582 });
  });

  it('stays inside its surface, 8px in from its edge', () => {
    expect(placeSelectMenu(TRIGGER, 100, VH, { top: 300, bottom: 560 })).toEqual({ top: 420, room: 132 });
    expect(placeSelectMenu(TRIGGER, 200, VH, { top: 100, bottom: 560 })).toEqual({ bottom: 200, room: 292 });
  });

  it('clips the surface to the window', () => {
    expect(placeSelectMenu(TRIGGER, 100, VH, { top: -50, bottom: 900 })).toEqual(placeSelectMenu(TRIGGER, 100, VH));
  });

  it('falls back to the window when the surface would leave barely a row', () => {
    expect(placeSelectMenu(TRIGGER, 200, VH, { top: 380, bottom: 480 })).toEqual(placeSelectMenu(TRIGGER, 200, VH));
    // A short menu that fits the small room still stays in.
    expect(placeSelectMenu(TRIGGER, 40, VH, { top: 380, bottom: 480 })).toEqual({ top: 420, room: 52 });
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
    expect(menu.style.bottom).toBe('200px');
    expect(menu.style.top).toBe('');
    expect(menu.style.getPropertyValue('--menu-room')).toBe('392px');
    expect(menu.style.left).toBe('50px');
  });

  it('caps its menu to the card it sits in', () => {
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(VH);
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(100);
    const { container } = render(
      <div className="settings-card">
        <CustomSelect value="0" onChange={() => {}} options={OPTIONS} />
      </div>,
    );
    vi.spyOn(container.querySelector('.settings-card')!, 'getBoundingClientRect').mockReturnValue(
      DOMRect.fromRect({ x: 0, y: 300, width: 400, height: 260 }),
    );
    const trigger = screen.getByRole('button', { name: 'Unlimited' });
    vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue(
      DOMRect.fromRect({ x: 50, y: TRIGGER.top, width: 120, height: TRIGGER.bottom - TRIGGER.top }),
    );
    fireEvent.click(trigger);

    expect(document.querySelector<HTMLElement>('.custom-select__menu')!.style.getPropertyValue('--menu-room')).toBe('132px');
  });

  it('marks the selected option and shows its detail in the trigger', () => {
    const options = [
      { value: '', label: 'System Default', detail: 'Speakers (Focusrite)' },
      { value: 'a', label: 'Headset' },
    ];
    render(<CustomSelect value="" onChange={() => {}} options={options} />);
    const trigger = screen.getByRole('button', { name: /System Default/ });
    expect(trigger.querySelector('.custom-select__detail')?.textContent).toBe('· Speakers (Focusrite)');
    fireEvent.click(trigger);
    const selected = document.querySelectorAll('.custom-select__option--selected');
    expect(selected).toHaveLength(1);
    expect(selected[0].textContent).toContain('System Default');
    expect(selected[0].querySelector('svg')).not.toBeNull();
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
