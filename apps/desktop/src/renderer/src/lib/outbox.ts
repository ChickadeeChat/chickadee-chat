import type { NonMirrorMessage } from '@chickadee/shared';

export type OutboxMessage = NonMirrorMessage;

const listeners = new Set<(message: OutboxMessage) => void>();

/** Local intents' messages, forwarded to the live socket by useSpaces. */
export function subscribeOutbox(listener: (message: OutboxMessage) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function emit(message: OutboxMessage): void {
  for (const listener of listeners) listener(message);
}
