import { useSyncExternalStore } from 'react';
import type { ChatImageMeta } from '@chickadee/shared';

export interface ChatDraft {
  text: string;
  replyToId: string | null;
  attachments: ChatImageMeta[];
}

const EMPTY: ChatDraft = Object.freeze({ text: '', replyToId: null, attachments: [] }) as ChatDraft;

// Memory-only on purpose: unsent text never touches disk.
const drafts = new Map<string, ChatDraft>();
const listeners = new Set<() => void>();

export function readDraft(key: string): ChatDraft {
  return drafts.get(key) ?? EMPTY;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function notify(): void {
  for (const listener of listeners) listener();
}

/** One field of a draft by key; the panel outlives a room switch, so only a key read can follow it. */
export function useChatDraft<T>(key: string, select: (d: ChatDraft) => T): T {
  return useSyncExternalStore(subscribe, () => select(readDraft(key)));
}

export function writeDraft(key: string, patch: Partial<ChatDraft>): void {
  const prev = readDraft(key);
  const next = { ...prev, ...patch };
  if (next.text === prev.text && next.replyToId === prev.replyToId && next.attachments === prev.attachments) return;
  if (next.text === '' && next.replyToId === null && next.attachments.length === 0) drafts.delete(key);
  else drafts.set(key, next);
  notify();
}

export function clearDraft(key: string): void {
  if (drafts.delete(key)) notify();
}
