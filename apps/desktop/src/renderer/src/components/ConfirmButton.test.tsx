// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Trash2 } from 'lucide-react';
import { ConfirmButton } from './ConfirmButton';

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function setup(props: Partial<React.ComponentProps<typeof ConfirmButton>> = {}) {
  const onConfirm = vi.fn();
  const { container } = render(
    <ConfirmButton
      className="menu-item"
      icon={Trash2}
      confirmLabel="Sure?"
      onConfirm={onConfirm}
      {...props}
    >
      Delete
    </ConfirmButton>,
  );
  const btn = container.querySelector('button')!;
  return { btn, onConfirm };
}

const advance = (ms: number): void => {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
};

describe('ConfirmButton', () => {
  it('first click arms: confirm label and data-armed, no confirm yet', () => {
    const { btn, onConfirm } = setup();
    expect(btn.querySelector('span')!.textContent).toBe('Delete');
    expect(btn.hasAttribute('data-armed')).toBe(false);
    fireEvent.click(btn);
    expect(btn.querySelector('span')!.textContent).toBe('Sure?');
    expect(btn.hasAttribute('data-armed')).toBe(true);
    expect(btn.style.getPropertyValue('--arm-ms')).toBe('4000ms');
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('a second click after 300 ms confirms once and disarms', () => {
    const { btn, onConfirm } = setup();
    fireEvent.click(btn);
    advance(300);
    fireEvent.click(btn);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(btn.hasAttribute('data-armed')).toBe(false);
    expect(btn.querySelector('span')!.textContent).toBe('Delete');
  });

  it('a second click within 300 ms is ignored', () => {
    const { btn, onConfirm } = setup();
    fireEvent.click(btn);
    advance(100);
    fireEvent.click(btn);
    expect(onConfirm).not.toHaveBeenCalled();
    expect(btn.hasAttribute('data-armed')).toBe(true);
  });

  it('blur disarms', () => {
    const { btn } = setup();
    fireEvent.click(btn);
    fireEvent.blur(btn);
    expect(btn.hasAttribute('data-armed')).toBe(false);
  });

  it('disarms by itself after 4 s', () => {
    const { btn, onConfirm } = setup();
    fireEvent.click(btn);
    advance(4000);
    expect(btn.hasAttribute('data-armed')).toBe(false);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('shows title idle and none while armed', () => {
    const { btn } = setup({ title: 'Idle tip' });
    expect(btn.title).toBe('Idle tip');
    fireEvent.click(btn);
    expect(btn.hasAttribute('title')).toBe(false);
  });

  it('shows armedTitle only while armed', () => {
    const { btn } = setup({ armedTitle: 'Click again' });
    expect(btn.hasAttribute('title')).toBe(false);
    fireEvent.click(btn);
    expect(btn.title).toBe('Click again');
  });

  it('passes disabled through', () => {
    const { btn } = setup({ disabled: true });
    expect(btn.disabled).toBe(true);
  });
});
