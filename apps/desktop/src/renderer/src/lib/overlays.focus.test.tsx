// @vitest-environment jsdom
import { useRef, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, renderHook, screen } from '@testing-library/react';

vi.mock('./panelLayout', () => ({ setOverlayWidth: vi.fn() }));

import { useOverlay } from './overlays';

/** A dialog frame as the real ones are: a focusable root handed to the stack. */
function Dialog({ children }: { children?: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  useOverlay({ root });
  return (
    <div ref={root} tabIndex={-1} data-testid="dialog">
      <button>First</button>
      {children}
      <button>Last</button>
    </div>
  );
}

/** Dispatches Tab as the window sees it; returns whether something prevented it. */
function tab(shiftKey = false, alreadyHandled = false): boolean {
  const event = new KeyboardEvent('keydown', { key: 'Tab', shiftKey, cancelable: true });
  if (alreadyHandled) event.preventDefault();
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

const focused = (): Element | null => document.activeElement;

afterEach(cleanup);

describe('a dialog in the overlay stack', () => {
  it('takes focus as it opens, and gives it back to what had it as it closes', () => {
    render(<button>Opener</button>);
    screen.getByText('Opener').focus();

    const dialog = render(<Dialog />);
    expect(focused()).toBe(screen.getByTestId('dialog'));

    dialog.unmount();
    expect(focused()).toBe(screen.getByText('Opener'));
  });

  // A click on the scrim leaves nothing focused, and that close must still give focus back.
  it('gives focus back after a close that left nothing focused', () => {
    render(<button>Opener</button>);
    screen.getByText('Opener').focus();
    const dialog = render(<Dialog />);

    (focused() as HTMLElement).blur();
    dialog.unmount();

    expect(focused()).toBe(screen.getByText('Opener'));
  });

  it('leaves focus on a field the dialog focused itself', () => {
    render(
      <Dialog>
        <input aria-label="Name" autoFocus />
      </Dialog>,
    );
    expect(focused()).toBe(screen.getByLabelText('Name'));
  });

  it('wraps Tab and Shift+Tab inside it', () => {
    render(<Dialog />);

    screen.getByText('Last').focus();
    expect(tab()).toBe(true);
    expect(focused()).toBe(screen.getByText('First'));

    expect(tab(true)).toBe(true);
    expect(focused()).toBe(screen.getByText('Last'));

    screen.getByTestId('dialog').focus();
    tab(true);
    expect(focused()).toBe(screen.getByText('Last'));
  });

  it('lets Tab move between its controls on its own', () => {
    render(<Dialog />);
    screen.getByText('First').focus();
    expect(tab()).toBe(false);
  });

  it('brings focus that got out back in', () => {
    render(<button>Behind</button>);
    render(<Dialog />);

    screen.getByText('Behind').focus();
    tab();
    expect(focused()).toBe(screen.getByText('First'));

    screen.getByText('Behind').focus();
    tab(true);
    expect(focused()).toBe(screen.getByText('Last'));
  });

  it('skips a Tab a field already handled', () => {
    render(<Dialog />);
    screen.getByText('Last').focus();

    tab(false, true);

    expect(focused()).toBe(screen.getByText('Last'));
  });

  // Menus keep their own roving focus.
  it('leaves Tab alone while a menu sits over it', () => {
    render(<Dialog />);
    renderHook(() => useOverlay());
    screen.getByText('Last').focus();

    expect(tab()).toBe(false);
    expect(focused()).toBe(screen.getByText('Last'));
  });
});
