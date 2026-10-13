import type { ChatImageMeta } from '@chickadee/shared';

export interface ChatDraft {
  text: string;
  replyToId: string | null;
  attachments: ChatImageMeta[];
}

const EMPTY: ChatDraft = Object.freeze({ text: '', replyToId: null, attachments: [] }) as ChatDraft;

// Memory-only on purpose: unsent text never touches disk.
const drafts = new Map<string, ChatDraft>();

export function readDraft(key: string): ChatDraft {
  return drafts.get(key) ?? EMPTY;
}

export function writeDraft(key: string, patch: Partial<ChatDraft>): void {
  const next = { ...readDraft(key), ...patch };
  if (next.text === '' && next.replyToId === null && next.attachments.length === 0) drafts.delete(key);
  else drafts.set(key, next);
}

export function clearDraft(key: string): void {
  drafts.delete(key);
}
