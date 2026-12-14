import { describe, expect, it, vi } from 'vitest';
import { createModuleStore, sameFields } from './moduleStore';

describe('createModuleStore', () => {
  it('reads the initial value', () => {
    expect(createModuleStore(3).read()).toBe(3);
  });

  it('notifies each subscriber once per write and reads the new value', () => {
    const store = createModuleStore(1);
    const a = vi.fn();
    const b = vi.fn();
    store.subscribe(a);
    store.subscribe(b);
    store.write(2);
    expect(store.read()).toBe(2);
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
  });

  it('drops an Object.is-equal write', () => {
    const store = createModuleStore(1);
    const listener = vi.fn();
    store.subscribe(listener);
    store.write(1);
    expect(listener).not.toHaveBeenCalled();
  });

  it('keeps the old reference when a custom isEqual calls the write the same', () => {
    const original = { n: 1 };
    const store = createModuleStore(original, (a, b) => a.n === b.n);
    const listener = vi.fn();
    store.subscribe(listener);
    store.write({ n: 1 });
    expect(store.read()).toBe(original);
    expect(listener).not.toHaveBeenCalled();
  });

  it('stops notifying after unsubscribe', () => {
    const store = createModuleStore(1);
    const listener = vi.fn();
    const off = store.subscribe(listener);
    off();
    store.write(2);
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('sameFields', () => {
  it('is true for two nulls', () => {
    expect(sameFields(null, null)).toBe(true);
  });

  it('is true for the same keys and values', () => {
    expect(sameFields({ a: 1, b: 'x' }, { a: 1, b: 'x' })).toBe(true);
  });

  it('is false for a different value', () => {
    expect(sameFields({ a: 1 }, { a: 2 })).toBe(false);
  });

  it('is false for a different key count', () => {
    expect(sameFields<Record<string, number>>({ a: 1 }, { a: 1, b: 2 })).toBe(false);
  });

  it('is false for one null', () => {
    expect(sameFields({ a: 1 }, null)).toBe(false);
    expect(sameFields(null, { a: 1 })).toBe(false);
  });
});
