// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import type { ChatImageMeta } from '@chickadee/shared';
import type { ChatMessage } from './chatTypes';
import { clearDraft, endEdit, readDraft, startEdit, useChatDraft, writeDraft } from './chatDrafts';

const image: ChatImageMeta = { hash: 'a'.repeat(64), mime: 'image/webp', width: 1, height: 1, sizeBytes: 1 };

afterEach(() => {
  cleanup();
  clearDraft('a');
  clearDraft('b');
});

describe('chatDrafts', () => {
  it('reads an empty draft for an absent key', () => {
    expect(readDraft('a')).toEqual({ text: '', replyToId: null, attachments: [], editing: null });
  });

  it('merges patches', () => {
    writeDraft('a', { text: 'hi' });
    writeDraft('a', { replyToId: 'm1' });
    writeDraft('a', { attachments: [image] });
    expect(readDraft('a')).toEqual({ text: 'hi', replyToId: 'm1', attachments: [image], editing: null });
  });

  it('drops the entry once every field is empty', () => {
    writeDraft('a', { text: 'hi' });
    writeDraft('a', { text: '' });
    expect(readDraft('a')).toEqual({ text: '', replyToId: null, attachments: [], editing: null });
  });

  it('clears all three fields', () => {
    writeDraft('a', { text: 'hi', replyToId: 'm1', attachments: [image] });
    clearDraft('a');
    expect(readDraft('a')).toEqual({ text: '', replyToId: null, attachments: [], editing: null });
  });

  it('re-renders a subscriber on a write to its key, and only for the field it selects', () => {
    let textRenders = 0;
    let seen = '';
    function Probe() {
      seen = useChatDraft('a', (d) => d.text);
      textRenders++;
      return null;
    }
    render(createElement(Probe));
    expect(textRenders).toBe(1);
    act(() => writeDraft('a', { text: 'hi' }));
    expect(seen).toBe('hi');
    expect(textRenders).toBe(2);
    act(() => writeDraft('a', { replyToId: 'm1' }));
    act(() => writeDraft('a', { attachments: [image] }));
    act(() => writeDraft('b', { text: 'elsewhere' }));
    expect(textRenders).toBe(2);
    act(() => writeDraft('a', { text: 'hi' }));
    expect(textRenders).toBe(2);
    act(() => clearDraft('a'));
    expect(seen).toBe('');
    expect(textRenders).toBe(3);
  });

  it('keeps keys independent', () => {
    writeDraft('a', { text: 'one' });
    writeDraft('b', { text: 'two' });
    clearDraft('a');
    expect(readDraft('a').text).toBe('');
    expect(readDraft('b').text).toBe('two');
  });

  it('stashes the draft while editing and restores it, reply and images included, when the edit ends', () => {
    const own = { id: 'm9', userId: 'u', senderName: 'Me', text: 'old text', at: 1, self: true } as ChatMessage;
    writeDraft('a', { text: 'half typed', replyToId: 'm1', attachments: [image] });
    startEdit('a', own);
    expect(readDraft('a')).toEqual({
      text: 'old text',
      replyToId: null,
      attachments: [],
      editing: { id: 'm9', stash: { text: 'half typed', replyToId: 'm1', attachments: [image] } },
    });
    startEdit('a', { ...own, id: 'm8' });
    expect(readDraft('a').editing!.stash.text).toBe('half typed');
    endEdit('a');
    expect(readDraft('a')).toEqual({ text: 'half typed', replyToId: 'm1', attachments: [image], editing: null });
  });

  it('drops the entry when an edit of nothing ends', () => {
    startEdit('a', { id: 'm9', userId: 'u', senderName: 'Me', text: 'x', at: 1, self: true });
    endEdit('a');
    expect(readDraft('a').editing).toBeNull();
    expect(readDraft('a').text).toBe('');
  });
});
