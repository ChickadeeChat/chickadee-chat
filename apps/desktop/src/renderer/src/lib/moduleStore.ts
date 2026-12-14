export interface ModuleStore<T> {
  read: () => T;
  subscribe: (listener: () => void) => () => void;
  /** A value `isEqual` calls the same as the current one is dropped: the old reference stays and no one is notified. */
  write: (next: T) => void;
}

export function createModuleStore<T>(initial: T, isEqual: (a: T, b: T) => boolean = Object.is): ModuleStore<T> {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    read: () => value,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    write: (next) => {
      if (isEqual(value, next)) return;
      value = next;
      for (const listener of listeners) listener();
    },
  };
}

/** Both null, or flat objects holding the same values under the same keys. */
export function sameFields<T extends object>(a: T | null, b: T | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const keys = Object.keys(a) as (keyof T)[];
  return keys.length === Object.keys(b).length && keys.every((key) => Object.is(a[key], b[key]));
}
