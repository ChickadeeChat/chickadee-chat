// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useBentoDrag } from './useBentoDrag';

afterEach(cleanup);

function Host({ onClick }: { onClick: () => void }): React.JSX.Element {
  const { dragState, startBentoDrag } = useBentoDrag();
  return (
    <div onPointerDown={(e) => startBentoDrag('chat', e)} data-active={dragState ? 'yes' : 'no'} data-testid="row">
      <button onClick={onClick}>btn</button>
      <input aria-label="field" />
    </div>
  );
}

const move = (x: number, y: number): void => {
  act(() => {
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: x, clientY: y, buttons: 1 }));
  });
};
const up = (): void => {
  act(() => {
    window.dispatchEvent(new MouseEvent('pointerup'));
  });
};
const press = (el: Element): void => {
  fireEvent.pointerDown(el, { clientX: 0, clientY: 0, button: 0, buttons: 1 });
};

describe('useBentoDrag', () => {
  it('swallows the click that ends a drag of 5px or more', () => {
    const onClick = vi.fn();
    render(<Host onClick={onClick} />);
    const btn = screen.getByText('btn');
    press(btn);
    move(10, 0);
    expect(screen.getByTestId('row').dataset.active).toBe('yes');
    up();
    fireEvent.click(btn);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('lets the click through on a press under 5px', () => {
    const onClick = vi.fn();
    render(<Host onClick={onClick} />);
    const btn = screen.getByText('btn');
    press(btn);
    move(3, 0);
    up();
    fireEvent.click(btn);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('starts nothing from a press in a text field', () => {
    render(<Host onClick={() => {}} />);
    press(screen.getByLabelText('field'));
    move(10, 0);
    expect(screen.getByTestId('row').dataset.active).toBe('no');
  });
});
