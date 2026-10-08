/** The shared folder being browsed, if any: the one copy, so any row or menu opens it and the host renders it. */
let target: { userId: string; name: string } | null = null;
const listeners = new Set<() => void>();

export function readFolderBrowser(): { userId: string; name: string } | null {
  return target;
}

export function subscribeFolderBrowser(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function write(next: { userId: string; name: string } | null): void {
  if (next?.userId === target?.userId && next?.name === target?.name) return;
  target = next;
  for (const listener of listeners) listener();
}

export function openFolderBrowser(userId: string, name: string): void {
  write({ userId, name });
}

export function closeFolderBrowser(): void {
  write(null);
}
