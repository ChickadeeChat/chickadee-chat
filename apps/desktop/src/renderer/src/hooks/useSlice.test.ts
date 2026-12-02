// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { useSlice } from './useSlice';

interface Store {
  value: { items: number[]; other: number };
  listeners: Set<() => void>;
  subscribe: (listener: () => void) => () => void;
  read: () => Store['value'];
  write: (next: Partial<Store['value']>) => void;
}

function makeStore(items: number[] = [1, 2]): Store {
  const store: Store = {
    value: { items, other: 0 },
    listeners: new Set(),
    subscribe: (listener) => {
      store.listeners.add(listener);
      return () => {
        store.listeners.delete(listener);
      };
    },
    read: () => store.value,
    write: (next) => {
      store.value = { ...store.value, ...next };
      for (const listener of store.listeners) listener();
    },
  };
  return store;
}

afterEach(cleanup);

describe('useSlice', () => {
  it('returns the selected value and re-renders when it changes', () => {
    const store = makeStore();
    const select = (s: Store['value']): number => s.other;
    const { result } = renderHook(() => useSlice(store.subscribe, store.read, select));
    expect(result.current).toBe(0);
    act(() => store.write({ other: 5 }));
    expect(result.current).toBe(5);
  });

  it('keeps the previous reference and skips the render while the slice stays equal', () => {
    const store = makeStore();
    let renders = 0;
    const select = (s: Store['value']): number[] => [...s.items];
    const same = (a: number[], b: number[]): boolean => a.length === b.length && a.every((v, i) => v === b[i]);
    const { result } = renderHook(() => {
      renders++;
      return useSlice(store.subscribe, store.read, select, same);
    });
    const first = result.current;
    const before = renders;
    act(() => store.write({ other: 1 }));
    expect(result.current).toBe(first);
    expect(renders).toBe(before);
    act(() => store.write({ items: [3] }));
    expect(result.current).toEqual([3]);
  });

  it('renders an inline selector that builds a fresh array without looping', () => {
    const store = makeStore();
    const { result } = renderHook(() => useSlice(store.subscribe, store.read, (s) => s.items.map((n) => n * 2)));
    expect(result.current).toEqual([2, 4]);
    act(() => store.write({ items: [5] }));
    expect(result.current).toEqual([10]);
  });

  it('re-subscribes and reads the new source when subscribe changes identity', () => {
    const a = makeStore([1]);
    const b = makeStore([9]);
    const { result, rerender } = renderHook(({ store }) => useSlice(store.subscribe, store.read, (s) => s.items[0]), {
      initialProps: { store: a },
    });
    expect(result.current).toBe(1);
    rerender({ store: b });
    expect(result.current).toBe(9);
    expect(a.listeners.size).toBe(0);
    act(() => b.write({ items: [7] }));
    expect(result.current).toBe(7);
  });
});
