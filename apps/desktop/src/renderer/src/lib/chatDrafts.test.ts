import { afterEach, describe, expect, it } from 'vitest';
import type { ChatImageMeta } from '@chickadee/shared';
import { clearDraft, readDraft, writeDraft } from './chatDrafts';

const image: ChatImageMeta = { hash: 'a'.repeat(64), mime: 'image/webp', width: 1, height: 1, sizeBytes: 1 };

afterEach(() => {
  clearDraft('a');
  clearDraft('b');
});

describe('chatDrafts', () => {
  it('reads an empty draft for an absent key', () => {
    expect(readDraft('a')).toEqual({ text: '', replyToId: null, attachments: [] });
  });

  it('merges patches', () => {
    writeDraft('a', { text: 'hi' });
    writeDraft('a', { replyToId: 'm1' });
    writeDraft('a', { attachments: [image] });
    expect(readDraft('a')).toEqual({ text: 'hi', replyToId: 'm1', attachments: [image] });
  });

  it('drops the entry once every field is empty', () => {
    writeDraft('a', { text: 'hi' });
    writeDraft('a', { text: '' });
    expect(readDraft('a')).toEqual({ text: '', replyToId: null, attachments: [] });
  });

  it('clears a draft', () => {
    writeDraft('a', { text: 'hi', replyToId: 'm1' });
    clearDraft('a');
    expect(readDraft('a').text).toBe('');
    expect(readDraft('a').replyToId).toBeNull();
  });

  it('keeps keys independent', () => {
    writeDraft('a', { text: 'one' });
    writeDraft('b', { text: 'two' });
    clearDraft('a');
    expect(readDraft('a').text).toBe('');
    expect(readDraft('b').text).toBe('two');
  });
});
