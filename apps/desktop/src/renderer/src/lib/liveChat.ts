import { useSlice } from '../hooks/useSlice';
import type { Chat } from '../hooks/useChat';
import { createModuleStore } from './moduleStore';

/** The chat as `useChat` last returned it, null before the first publish. `ChatEngine` (hooks/useChat.ts) is the only writer. */
const chat = createModuleStore<Chat | null>(null);

export const readLiveChat = chat.read;

export const subscribeLiveChat = chat.subscribe;

/** One slice of the live chat; its reader re-renders only when the slice changes by `isEqual`. */
export function useLiveChat<T>(select: (chat: Chat | null) => T, isEqual: (a: T, b: T) => boolean = Object.is): T {
  return useSlice(subscribeLiveChat, readLiveChat, select, isEqual);
}

export const publishLiveChat = chat.write;
