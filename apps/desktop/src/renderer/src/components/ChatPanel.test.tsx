// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatImageMeta } from '@chickadee/shared';
import type { ChatIdentity, ChatMessage } from '../lib/chatTypes';
import type { ChatImageState } from '../hooks/useChatImageFetch';
import type { ChatRowActions } from './chat/ChatMessageRow';
import { ChatPanel } from './ChatPanel';

// The row behind the real one's default shallow memo, so a render here is a row
// the panel handed a changed prop.
const rows = vi.hoisted(() => ({ rendered: [] as string[], actions: null as ChatRowActions | null }));
vi.mock('./chat/ChatMessageRow', async () => {
  const { memo } = await import('react');
  return {
    ChatMessageRow: memo(({ msg, actions }: { msg: ChatMessage; actions: ChatRowActions }) => {
      rows.rendered.push(msg.id);
      rows.actions = actions;
      return null;
    }),
  };
});
vi.mock('./SidePanel', () => ({ SidePanel: ({ children }: { children?: React.ReactNode }) => <div>{children}</div> }));
vi.mock('./chat/ChatComposer', () => ({ ChatComposer: () => null }));

const AT = Date.now() - 60_000;
const image: ChatImageMeta = { hash: 'ab'.repeat(32), mime: 'image/webp', width: 1600, height: 900, sizeBytes: 5000 };
const log: ChatMessage[] = [
  { id: 'm1', userId: 'u-ada', senderName: 'Ada', text: 'hi', at: AT, self: false },
  { id: 'm2', userId: 'u-me', senderName: 'Me', text: 'hello', at: AT + 1, self: true, replyTo: 'm1' },
  { id: 'm3', userId: 'u-ada', senderName: 'Ada', text: '', at: AT + 2, self: false, image },
  { id: 'm4', userId: 'u-gone', senderName: 'Gus', text: 'bye', at: AT + 3, self: false },
  { id: 'm5', userId: 'u-me', senderName: 'Me', text: 'ok', at: AT + 4, self: true, replyTo: 'gone' },
];
const identities = new Map<string, ChatIdentity>([
  ['u-ada', { name: 'Ada', color: '#ff6700', avatarUrl: null, role: null }],
  ['u-me', { name: 'Me', color: '#3366ff', avatarUrl: null, role: 'owner' }],
]);
const memberNames = ['Ada'];
const handlers = { onSend: vi.fn(), onDeleteLocal: vi.fn(), onLoadImage: vi.fn(), onImageError: vi.fn() };

const panel = (messages: ChatMessage[], imageStateFor: (hash: string) => ChatImageState) => (
  <ChatPanel
    {...handlers}
    messages={messages}
    chatOff={false}
    imageStateFor={imageStateFor}
    imagesEnabled
    identities={identities}
    selfName="Me"
    memberNames={memberNames}
    showAvatars
    roomId="lobby"
  />
);

beforeEach(() => {
  rows.rendered = [];
  rows.actions = null;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('ChatPanel rows', () => {
  it('renders only the new row when a message arrives', () => {
    const stateFor = (): ChatImageState => 'ready';
    const { rerender } = render(panel(log, stateFor));
    rows.rendered = [];
    rerender(panel([...log, { id: 'm6', userId: 'u-ada', senderName: 'Ada', text: 'new', at: Date.now(), self: false }], stateFor));
    expect(rows.rendered).toEqual(['m6']);
  });

  it("renders only an image's own row when its state changes", () => {
    const { rerender } = render(panel(log, () => 'loading'));
    rows.rendered = [];
    rerender(panel(log, () => 'ready'));
    expect(rows.rendered).toEqual(['m3']);
  });

  it('offers the image actions only once the image is here, even with the menu open', () => {
    const { rerender } = render(panel(log, () => 'loading'));
    act(() => rows.actions!.openMenu(log[2]!, 10, 10, null));
    expect(screen.getByText('Copy text')).toBeTruthy();
    expect(screen.queryByText('Copy image')).toBeNull();
    rerender(panel(log, () => 'ready'));
    expect(screen.getByText('Copy image')).toBeTruthy();
  });

  // A peer's message id is only clamped, so it reaches the image lookup's selector raw.
  it('copies an image and closes the menu whatever its message id holds', () => {
    // jsdom has no CSS.escape; this one escapes everything but word characters, as Chromium's does here.
    vi.stubGlobal('CSS', { escape: (s: string) => s.replace(/[^\w-]/g, (c) => `\\${c}`) });
    const odd = { ...log[2]!, id: 'a"] b' };
    render(panel([odd], () => 'ready'));
    act(() => rows.actions!.openMenu(odd, 10, 10, null));
    fireEvent.click(screen.getByText('Copy image'));
    expect(screen.queryByText('Copy image')).toBeNull();
  });
});
