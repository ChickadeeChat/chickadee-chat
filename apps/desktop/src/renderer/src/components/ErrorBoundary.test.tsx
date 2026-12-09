// @vitest-environment jsdom
import type { BridgeStub } from '../lib/bridgeStub';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeModal, openModal, readOpenModal, resetModals } from '../lib/modals';
import { readToasts, resetToasts } from '../lib/toasts';
import { ErrorBoundary, PanelCrash, WindowBoundary } from './ErrorBoundary';

vi.mock('../lib/natCheck', () => ({ checkNetwork: vi.fn().mockResolvedValue('open') }));

/** Throws while `broken.now` holds, as a render bug does. */
const broken = { now: true };
function Flaky({ text = 'Working' }: { text?: string }) {
  if (broken.now) throw new Error('render bug');
  return <span>{text}</span>;
}

beforeEach(() => {
  broken.now = true;
  resetModals();
  resetToasts();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  window.chickadee = {
    report: { status: vi.fn().mockResolvedValue({ crashAt: null }), discard: vi.fn(), preview: vi.fn(), send: vi.fn() },
  } satisfies BridgeStub as unknown as typeof window.chickadee;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('ErrorBoundary', () => {
  // App itself is what threw, so the crash screen opens the report on its own.
  it('shows the crash screen, which can open a report', async () => {
    render(
      <ErrorBoundary>
        <Flaky />
      </ErrorBoundary>,
    );
    expect(screen.getByText('Something went wrong')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Report a problem' }));

    expect(await screen.findByRole('dialog', { name: 'Report a problem' })).toBeTruthy();
  });

  it('tells its owner once per throw', () => {
    const onError = vi.fn();
    render(
      <ErrorBoundary fallback={() => null} onError={onError}>
        <Flaky />
      </ErrorBoundary>,
    );
    expect(onError).toHaveBeenCalledTimes(1);
  });
});

describe('a panel that throws', () => {
  it('keeps the trouble in its own frame, and Try again renders it anew', () => {
    render(
      <ErrorBoundary fallback={(reset) => <PanelCrash panel="chat" embedded onRetry={reset} />}>
        <Flaky text="Chat" />
      </ErrorBoundary>,
    );
    expect(screen.getByText('This panel ran into a problem.')).toBeTruthy();

    broken.now = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(screen.getByText('Chat')).toBeTruthy();
  });

  it('offers a report', () => {
    render(<PanelCrash panel="chat" embedded onRetry={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Report' }));
    expect(readOpenModal()).toEqual({ kind: 'report' });
  });
});

describe('a window that throws', () => {
  it('closes, says so with a way to report it, and the next window opens fresh', () => {
    openModal({ kind: 'about', tab: 'about' });
    const { rerender } = render(
      <WindowBoundary>
        <Flaky />
      </WindowBoundary>,
    );

    expect(readOpenModal()).toBeNull();
    const [toast] = readToasts();
    expect(toast?.text).toBe('That window ran into a problem and closed');
    toast!.action!.run();
    expect(readOpenModal()).toEqual({ kind: 'report' });

    closeModal();
    broken.now = false;
    openModal({ kind: 'about', tab: 'about' });
    rerender(
      <WindowBoundary>
        <Flaky text="About" />
      </WindowBoundary>,
    );
    expect(screen.getByText('About')).toBeTruthy();
  });
});
