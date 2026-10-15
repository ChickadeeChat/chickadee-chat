// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { ColorPicker } from './ColorPicker';
import { USER_COLORS } from '../lib/userColors';

const setup = (value: string | null = null, extra: Partial<React.ComponentProps<typeof ColorPicker>> = {}) => {
  const onPick = vi.fn();
  const view = render(<ColorPicker value={value} onPick={onPick} label="color" {...extra} />);
  return { onPick, container: view.container };
};

describe('ColorPicker', () => {
  afterEach(cleanup);

  it('renders every preset', () => {
    const { container } = setup();
    expect(container.querySelectorAll('.accent-swatch').length).toBe(USER_COLORS.length);
  });

  it('a click picks that color', () => {
    const { onPick, container } = setup();
    fireEvent.click(container.querySelector('[aria-label="Use color #14a38f"]')!);
    expect(onPick).toHaveBeenCalledWith('#14a38f');
  });

  it('marks the matching swatch active, case-insensitively', () => {
    const { container } = setup('#14A38F');
    const active = container.querySelectorAll('.accent-swatch--active');
    expect(active.length).toBe(1);
    expect(active[0].getAttribute('aria-label')).toBe('Use color #14a38f');
  });

  it('a value outside the presets marks nothing and adds no swatch', () => {
    const { container } = setup('#123456');
    expect(container.querySelector('.accent-swatch--active')).toBeNull();
    expect(container.querySelectorAll('.accent-swatch').length).toBe(USER_COLORS.length);
  });

  it('Reset calls onReset', () => {
    const onReset = vi.fn();
    const { container } = setup(null, { onReset });
    fireEvent.click(container.querySelector('.accent-swatch--action')!);
    expect(onReset).toHaveBeenCalledTimes(1);
  });

  it('presets overrides the list', () => {
    const { container } = setup(null, { presets: ['#111111', '#222222'] });
    expect(container.querySelectorAll('.accent-swatch').length).toBe(2);
  });
});
