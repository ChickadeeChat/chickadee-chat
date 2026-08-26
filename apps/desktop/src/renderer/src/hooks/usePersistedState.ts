import { useCallback, useState } from 'react';

/**
 * Collapses the `useState(() => store.getX())` + `applyX` boilerplate that
 * otherwise multiplies across App.tsx. `read`/`write` are the module-level (so
 * stable) store accessors; the returned setter persists AND sets state in one call.
 */
export function usePersistedState<T>(
  read: () => T,
  write: (value: T) => void,
): [T, (value: T) => void] {
  const [value, setValue] = useState(read);
  const apply = useCallback(
    (next: T) => {
      setValue(next);
      write(next);
    },
    [write],
  );
  return [value, apply];
}
