// @vitest-environment jsdom
import { act, cleanup, render, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { TransferTray } from '../components/TransferTray';
import { useTransferCards, type TransferCard } from './useTransferCards';

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const card = (id: string, direction: TransferCard['direction'] = 'send'): TransferCard => ({
  id,
  direction,
  peerName: 'Alice',
  fileName: 'a.txt',
  size: 100,
  bytesDone: 0,
  rateBps: 0,
  status: 'connecting',
});

function mount() {
  const onSettled = vi.fn();
  const hook = renderHook(() => useTransferCards({ onSettled }));
  const store = () => hook.result.current;
  const status = (id: string) => store().read().find((t) => t.id === id)?.status;
  return { store, status, onSettled };
}

describe('useTransferCards', () => {
  it('holds an id while its card is in the tray, and frees it on dismiss', () => {
    const { store } = mount();
    const dismissed = vi.fn();
    act(() => {
      store().open(card('a'), { dismissed });
    });
    expect(store().has('a')).toBe(true);
    act(() => store().dismiss('a'));
    expect(store().has('a')).toBe(false);
    expect(store().read()).toEqual([]);
    expect(dismissed).toHaveBeenCalledTimes(1);
  });

  it('flips to finishing at the card size, and changes nothing once settled', () => {
    const { store, status } = mount();
    let h!: ReturnType<ReturnType<typeof store>['open']>;
    act(() => {
      h = store().open(card('a'));
    });
    act(() => h.progress(40));
    expect(status('a')).toBe('transferring');
    act(() => h.progress(100));
    expect(status('a')).toBe('finishing');
    act(() => {
      h.settle('error', { error: 'x' });
      h.patch({ status: 'transferring' });
      h.progress(50);
    });
    expect(store().read()[0]).toMatchObject({ status: 'error', error: 'x', bytesDone: 100 });
  });

  it('settles once, clears its timer, and dismisses after the delay for its outcome', async () => {
    const { store, status, onSettled } = mount();
    const settled = vi.fn();
    const fired = vi.fn();
    let h!: ReturnType<ReturnType<typeof store>['open']>;
    act(() => {
      h = store().open(card('a', 'receive'), { settled });
      h.timer(1_000, fired);
    });
    act(() => {
      h.settle('done');
      store().settle('a', 'cancelled');
    });
    expect(status('a')).toBe('done');
    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(settled).toHaveBeenCalledWith('done');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(11_999);
    });
    expect(fired).not.toHaveBeenCalled();
    expect(status('a')).toBe('done');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(store().read()).toEqual([]);
  });

  it('keeps a retryable error until dismissed, and revives it with its timer cleared', async () => {
    const { store, status } = mount();
    let h!: ReturnType<ReturnType<typeof store>['open']>;
    const fired = vi.fn();
    act(() => {
      h = store().open(card('a'));
      h.timer(1_000, fired);
      h.settle('error', { canRetry: true });
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(status('a')).toBe('error');
    expect(fired).not.toHaveBeenCalled();
    act(() => h.revive({ status: 'queued', canRetry: undefined }));
    expect(status('a')).toBe('queued');
    act(() => h.settle('cancelled'));
    act(() => h.revive({ status: 'queued' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(status('a')).toBe('queued');
  });

  it('settles nothing for an id no card holds', () => {
    const { store, onSettled } = mount();
    act(() => store().settle('ghost', 'cancelled'));
    expect(onSettled).not.toHaveBeenCalled();
  });

  it('renders its owner once, however many progress patches land, while the tray sees every one', () => {
    let renders = 0;
    const hook = renderHook(() => {
      renders++;
      return useTransferCards({});
    });
    const noop = () => {};
    const tray = render(
      createElement(TransferTray, { cards: hook.result.current, onCancel: noop, onDismiss: noop, onShowInFolder: noop, onRetry: noop }),
    );
    let h!: ReturnType<ReturnType<typeof useTransferCards>['open']>;
    act(() => {
      h = hook.result.current.open(card('a'));
    });
    const before = renders;
    for (const bytes of [10, 20, 30]) act(() => h.progress(bytes));
    expect(renders).toBe(before);
    expect(tray.container.textContent).toContain('30 B / 100 B');
  });
});
