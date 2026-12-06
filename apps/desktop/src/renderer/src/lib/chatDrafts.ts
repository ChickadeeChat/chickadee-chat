import type { ChatImageMeta } from '@chickadee/shared';
import { useSlice } from '../hooks/useSlice';
import type { ChatMessage } from './chatTypes';

export interface ChatDraft {
  text: string;
  replyToId: string | null;
  attachments: ChatImageMeta[];
  /** The own message being edited; `stash` is the draft it displaced, restored when the edit ends. */
  editing: { id: string; stash: { text: string; replyToId: string | null; attachments: ChatImageMeta[] } } | null;
}

const EMPTY: ChatDraft = Object.freeze({ text: '', replyToId: null, attachments: [], editing: null }) as ChatDraft;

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
export function useChatDraft<T>(key: string, select: (d: ChatDraft) => T, isEqual?: (a: T, b: T) => boolean): T {
  return useSlice(subscribe, () => readDraft(key), select, isEqual);
}

export function writeDraft(key: string, patch: Partial<ChatDraft>): void {
  const prev = readDraft(key);
  const next = { ...prev, ...patch };
  if (next.text === prev.text && next.replyToId === prev.replyToId && next.attachments === prev.attachments && next.editing === prev.editing) return;
  if (next.text === '' && next.replyToId === null && next.attachments.length === 0 && next.editing === null) drafts.delete(key);
  else drafts.set(key, next);
  notify();
}

export function clearDraft(key: string): void {
  if (drafts.delete(key)) notify();
}

export function startEdit(key: string, msg: ChatMessage): void {
  const { text, replyToId, attachments, editing } = readDraft(key);
  const stash = editing?.stash ?? { text, replyToId, attachments };
  writeDraft(key, { text: msg.text, replyToId: null, attachments: [], editing: { id: msg.id, stash } });
}

export function endEdit(key: string): void {
  const { editing } = readDraft(key);
  if (editing) writeDraft(key, { ...editing.stash, editing: null });
}
