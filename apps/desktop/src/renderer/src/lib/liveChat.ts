import { useSlice } from '../hooks/useSlice';
import type { Chat } from '../hooks/useChat';

/** The chat as `useChat` last returned it, null before the first publish. `ChatEngine` (hooks/useChat.ts) is the only writer. */
let chat: Chat | null = null;
const listeners = new Set<() => void>();

export function readLiveChat(): Chat | null {
  return chat;
}

export function subscribeLiveChat(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** One slice of the live chat; its reader re-renders only when the slice changes by `isEqual`. */
export function useLiveChat<T>(select: (chat: Chat | null) => T, isEqual: (a: T, b: T) => boolean = Object.is): T {
  return useSlice(subscribeLiveChat, readLiveChat, select, isEqual);
}

export function publishLiveChat(next: Chat | null): void {
  chat = next;
  for (const listener of listeners) listener();
}
