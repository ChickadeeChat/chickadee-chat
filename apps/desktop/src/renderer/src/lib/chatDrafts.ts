import type { ChatImageMeta } from '@chickadee/shared';
import { useSlice } from '../hooks/useSlice';
import type { ChatMessage } from './chatTypes';
import { createModuleStore } from './moduleStore';

export interface ChatDraft {
  text: string;
  replyToId: string | null;
  attachments: ChatImageMeta[];
  /** The own message being edited; `stash` is the draft it displaced, restored when the edit ends. */
  editing: { id: string; stash: { text: string; replyToId: string | null; attachments: ChatImageMeta[] } } | null;
}

const EMPTY: ChatDraft = Object.freeze({ text: '', replyToId: null, attachments: [], editing: null }) as ChatDraft;

// Memory-only on purpose: unsent text never touches disk.
const drafts = createModuleStore<ReadonlyMap<string, ChatDraft>>(new Map());

export function readDraft(key: string): ChatDraft {
  return drafts.read().get(key) ?? EMPTY;
}

/** One field of a draft by key; the panel outlives a room switch, so only a key read can follow it. */
export function useChatDraft<T>(key: string, select: (d: ChatDraft) => T, isEqual?: (a: T, b: T) => boolean): T {
  return useSlice(drafts.subscribe, () => readDraft(key), select, isEqual);
}

export function writeDraft(key: string, patch: Partial<ChatDraft>): void {
  const prev = readDraft(key);
  const next = { ...prev, ...patch };
  if (next.text === prev.text && next.replyToId === prev.replyToId && next.attachments === prev.attachments && next.editing === prev.editing) return;
  const copy = new Map(drafts.read());
  if (next.text === '' && next.replyToId === null && next.attachments.length === 0 && next.editing === null) copy.delete(key);
  else copy.set(key, next);
  drafts.write(copy);
}

export function clearDraft(key: string): void {
  if (!drafts.read().has(key)) return;
  const copy = new Map(drafts.read());
  copy.delete(key);
  drafts.write(copy);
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
