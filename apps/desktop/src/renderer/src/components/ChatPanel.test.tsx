// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatImageMeta } from '@chickadee/shared';
import type { ChatIdentity, ChatMessage } from '../lib/chatTypes';
import { writeSettings } from '../lib/settings';
import { clearDraft, readDraft, writeDraft } from '../lib/chatDrafts';
import type { ChatImageState } from '../hooks/useChatImageFetch';
import type { ChatRowActions } from './chat/ChatMessageRow';
import type { ChatTarget } from '../lib/chatTarget';
import { readOpenModal, resetModals } from '../lib/modals';
import { ChatPanel } from './ChatPanel';

// The row behind the real one's default shallow memo, so a render here is a row
// the panel handed a changed prop.
const rows = vi.hoisted(() => ({ rendered: [] as string[], actions: null as ChatRowActions | null, fresh: {} as Record<string, boolean> }));
vi.mock('./chat/ChatMessageRow', async () => {
  const { memo } = await import('react');
  return {
    ChatMessageRow: memo(({ msg, actions, fresh }: { msg: ChatMessage; actions: ChatRowActions; fresh: boolean }) => {
      rows.rendered.push(msg.id);
      rows.fresh[msg.id] = fresh;
      rows.actions = actions;
      return null;
    }),
  };
});
vi.mock('./SidePanel', () => ({
  SidePanel: ({ children, className, style }: { children?: React.ReactNode; className?: string; style?: React.CSSProperties }) => (
    <div className={className} style={style}>{children}</div>
  ),
}));
const composer = vi.hoisted(() => ({
  rendered: false,
  imagesEnabled: undefined as boolean | undefined,
  reply: undefined as { id: string; name: string; text: string } | undefined,
  disabled: undefined as boolean | undefined,
  placeholder: undefined as string | undefined,
  onEditLast: undefined as (() => void) | undefined,
}));
vi.mock('./chat/ChatComposer', () => ({
  ChatComposer: ({ imagesEnabled, reply, disabled, placeholder, onEditLast }: { onEditLast?: () => void; imagesEnabled: boolean; reply?: { id: string; name: string; text: string }; disabled: boolean; placeholder?: string }) => {
    composer.rendered = true;
    composer.imagesEnabled = imagesEnabled;
    composer.reply = reply;
    composer.disabled = disabled;
    composer.placeholder = placeholder;
    composer.onEditLast = onEditLast;
    return null;
  },
}));
vi.mock('./InviteCodeField', () => ({ InviteCodeField: () => <div data-testid="key-entry" /> }));

const OPEN = { kind: 'open' } as const;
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
const handlers = { onDeleteLocal: vi.fn(), onLoadImage: vi.fn() };
const targetFor = (draftKey = 'test', over: Partial<ChatTarget> = {}): ChatTarget => ({
  draftKey,
  send: vi.fn(),
  revise: vi.fn(),
  clearLog: () => {},
  memberNames,
  ...over,
});

const panel = (messages: ChatMessage[], imageStateFor: (hash: string) => ChatImageState, draftKey = 'test') => (
  <ChatPanel
    {...handlers}
    messages={messages}
    composer={OPEN}
    imageStateFor={imageStateFor}
    identities={identities}
    selfName="Me"
    roomId="lobby"
    target={targetFor(draftKey)}
  />
);

beforeEach(() => {
  writeSettings({ chatFontSize: 14, chatShowAvatars: true, chatImageDownload: 'auto' });
  rows.rendered = [];
  rows.actions = null;
  composer.rendered = false;
  composer.reply = undefined;
});

afterEach(() => {
  cleanup();
  clearDraft('test');
  clearDraft('other');
  resetModals();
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
    expect(screen.getByText('Reply')).toBeTruthy();
    expect(screen.queryByText('Copy text')).toBeNull();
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

describe('ChatPanel gap separator', () => {
  const withGap = (gapBefore: string) => <ChatPanel {...handlers} messages={log} composer={OPEN} imageStateFor={() => 'ready'} identities={identities} selfName="Me" roomId="lobby" target={targetFor()} gapBefore={gapBefore} />;

  it('draws above the gapBefore row', () => {
    const { container } = render(withGap('m3'));
    const sep = container.querySelector('.chat-gap-sep');
    expect(sep?.textContent).toBe('Earlier messages missed');
    expect(sep?.parentElement).toBe(container.querySelectorAll('.chat-msg-wrap')[2]);
  });

  it('is left out when that row is the first', () => {
    expect(render(withGap('m1')).container.querySelector('.chat-gap-sep')).toBeNull();
  });
});

describe('ChatPanel edit last', () => {
  it('skips our latest message when it is a roll and edits the one before', () => {
    const roll = { id: 'r1', userId: 'u-me', senderName: 'Me', text: '🎲 rolled 1d20: 9', at: AT + 5, self: true, roll: { spec: { count: 1, sides: 20, modifier: 0 }, values: [9] } };
    render(panel([...log, roll], () => 'ready'));
    act(() => composer.onEditLast!());
    expect(readDraft('test').editing?.id).toBe('m5');
  });
});

describe('ChatPanel reply draft', () => {
  it('follows the draftKey of the mounted panel', () => {
    writeDraft('test', { replyToId: 'm1' });
    writeDraft('other', { replyToId: 'm4' });
    const { rerender } = render(panel(log, () => 'ready'));
    expect(composer.reply).toMatchObject({ id: 'm1', name: 'Ada', text: 'hi' });
    rerender(panel(log, () => 'ready', 'other'));
    expect(composer.reply).toMatchObject({ id: 'm4', text: 'bye' });
    rerender(panel(log, () => 'ready', 'none'));
    expect(composer.reply).toBeUndefined();
  });

  it('ignores a stored id whose message is absent, and shows it once it arrives', () => {
    writeDraft('test', { replyToId: 'late' });
    const { rerender } = render(panel(log, () => 'ready'));
    expect(composer.reply).toBeUndefined();
    const late: ChatMessage = { id: 'late', userId: 'u-ada', senderName: 'Ada', text: 'arrived', at: AT + 9, self: false };
    rerender(panel([...log, late], () => 'ready'));
    expect(composer.reply).toMatchObject({ id: 'late', text: 'arrived' });
  });
});

describe('ChatPanel channel tabs', () => {
  const tabs = [
    { value: 'space' as const, label: 'Space', unread: false },
    { value: 'room' as const, label: 'general', unread: true },
  ];
  const withTabs = (onChannel = vi.fn()) => (
    <ChatPanel
      {...handlers}
      messages={log}
      composer={OPEN}
      imageStateFor={() => 'ready'}
      identities={identities}
      selfName="Me"
      roomId="general"
      target={targetFor()}
      tabs={tabs}
      channel="space"
      onChannel={onChannel}
    />
  );

  it('renders none unless given, as in the lobby', () => {
    const { container } = render(panel(log, () => 'ready'));
    expect(container.querySelector('.chat-panel__tabs')).toBeNull();
  });

  it('marks only the tab with unread, and switches on click', () => {
    const onChannel = vi.fn();
    const { container } = render(withTabs(onChannel));
    expect(container.querySelectorAll('.chat-tab__dot')).toHaveLength(1);
    const roomTab = screen.getByText('general').closest('button')!;
    expect(roomTab.querySelector('.chat-tab__dot')).not.toBeNull();
    expect(screen.getByText('Space').closest('button')!.textContent).toBe('Space');
    expect(screen.getByText('Space').closest('button')!.getAttribute('aria-selected')).toBe('true');
    fireEvent.click(roomTab);
    expect(onChannel).toHaveBeenCalledWith('room');
  });
});

describe('ChatPanel header', () => {
  const tabs = [
    { value: 'space' as const, label: 'Space', unread: false },
    { value: 'room' as const, label: 'general', unread: false },
  ];
  const withHeader = (extra: Partial<React.ComponentProps<typeof ChatPanel>> = {}) => (
    <ChatPanel
      {...handlers}
      messages={log}
      composer={OPEN}
      imageStateFor={() => 'ready'}
      identities={identities}
      selfName="Me"
      roomId="lobby"
      target={targetFor()}
      tabs={tabs}
      channel="space"
      onChannel={() => {}}
      {...extra}
    />
  );

  it('unfolds the search over the tabs and folds it back on close', () => {
    const { container } = render(withHeader());
    fireEvent.click(screen.getByLabelText('Search and settings'));
    expect(container.querySelector('.chat-panel__tabs')).toBeNull();
    expect(document.activeElement).toBe(container.querySelector('.panel-search .search-field__input'));
    fireEvent.click(screen.getByLabelText('Close search'));
    expect(container.querySelector('.chat-panel__tabs')).not.toBeNull();
  });

  it('folds back on one Escape, clearing the query', () => {
    const { container } = render(withHeader());
    fireEvent.click(screen.getByLabelText('Search and settings'));
    const input = container.querySelector<HTMLInputElement>('.panel-search .search-field__input')!;
    fireEvent.change(input, { target: { value: 'ada' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(container.querySelector('.panel-search')).toBeNull();
    expect(container.querySelector('.chat-panel__tabs')).not.toBeNull();
    fireEvent.click(screen.getByLabelText('Search and settings'));
    expect(container.querySelector<HTMLInputElement>('.panel-search .search-field__input')!.value).toBe('');
  });

  it('counts matches as n/m, and 0/0 for none', () => {
    const { container } = render(withHeader());
    fireEvent.click(screen.getByLabelText('Search and settings'));
    const input = container.querySelector<HTMLInputElement>('.panel-search .search-field__input')!;
    fireEvent.change(input, { target: { value: 'ada' } });
    expect(container.querySelector('.panel-search__count')!.textContent).toBe('1/2');
    fireEvent.change(input, { target: { value: 'zzzz-no-such-text' } });
    expect(container.querySelector('.panel-search__count')!.textContent).toBe('0/0');
  });

  it('opens chat settings from the cog inside the search bar', () => {
    render(withHeader({}));
    fireEvent.click(screen.getByLabelText('Search and settings'));
    fireEvent.click(screen.getByLabelText('Chat settings'));
    expect(readOpenModal()).toEqual({ kind: 'settings', tab: 'chat' });
  });

  it('searches a body by query: opens a whispers field, passes the query, folds back', () => {
    const body = vi.fn((q: string) => <div data-testid="body">{q}</div>);
    const { container } = render(withHeader({ body }));
    fireEvent.click(screen.getByLabelText('Search and settings'));
    const input = container.querySelector<HTMLInputElement>('.panel-search .search-field__input')!;
    expect(input.placeholder).toBe('Search whispers…');
    fireEvent.change(input, { target: { value: 'ada' } });
    expect(screen.getByTestId('body').textContent).toBe('ada');
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(container.querySelector('.panel-search')).toBeNull();
    expect(screen.getByTestId('body').textContent).toBe('');
  });
});

describe('ChatPanel settings', () => {
  it('takes its type scale, avatars and image switch from the settings', () => {
    writeSettings({ chatFontSize: 17, chatShowAvatars: false, chatImageDownload: 'off' });
    const { container } = render(panel(log, () => 'ready'));
    const root = container.firstElementChild as HTMLElement;
    expect(root.className).toContain('chat-panel--no-avatars');
    expect(root.style.getPropertyValue('--chat-font-size')).toBe('17');
    expect(composer.imagesEnabled).toBe(false);

    act(() => writeSettings({ chatImageDownload: 'manual' }));
    expect(composer.imagesEnabled).toBe(true);
  });

  it('refuses images while the composer is off, and disables it with its reason', () => {
    render(
      <ChatPanel
        {...handlers}
        messages={log}
        composer={{ kind: 'off', placeholder: 'Chat is off for this room' }}
        imageStateFor={() => 'ready'}
        identities={identities}
        selfName="Me"
        roomId="lobby"
        target={targetFor()}
      />,
    );
    expect(composer.imagesEnabled).toBe(false);
    expect(composer.disabled).toBe(true);
    expect(composer.placeholder).toBe('Chat is off for this room');
  });

  it('renders no composer without a chat target', () => {
    render(
      <ChatPanel {...handlers} messages={log} target={null} composer={OPEN} imageStateFor={() => 'ready'} identities={identities} selfName="Me" roomId="lobby" />,
    );
    expect(composer.rendered).toBe(false);
  });

  it('shows the invite-code field and no composer while the Space key is missing', () => {
    render(
      <ChatPanel
        {...handlers}
        messages={log}
        composer={{ kind: 'needs-key' }}
        imageStateFor={() => 'ready'}
        identities={identities}
        selfName="Me"
        roomId="lobby"
        target={targetFor()}
      />,
    );
    expect(screen.getByTestId('key-entry')).toBeTruthy();
    expect(composer.rendered).toBe(false);
  });
});

describe('ChatPanel room switch', () => {
  // U1: the panel outlives a room switch (its key is the channel), so its mount time is the first room's.
  it.fails('animates the next room\'s restored history as live arrivals once it postdates the panel\'s first mount', () => {
    const t0 = Date.now();
    const at = (roomId: string, messages: ChatMessage[]) => (
      <ChatPanel {...handlers} messages={messages} composer={OPEN} imageStateFor={() => 'ready'} identities={identities} selfName="Me" roomId={roomId} target={targetFor()} />
    );
    vi.useFakeTimers({ now: t0 });
    try {
      const { rerender } = render(at('room-a', []));
      // Ten minutes in room A; room B chatted five minutes ago, and its replay lands on the switch.
      vi.setSystemTime(t0 + 10 * 60_000);
      const replayed: ChatMessage[] = [
        { id: 'b1', userId: 'u-ada', senderName: 'Ada', text: 'earlier in B', at: t0 + 5 * 60_000, self: false },
        { id: 'b2', userId: 'u-ada', senderName: 'Ada', text: 'also earlier', at: t0 + 5 * 60_000 + 1, self: false },
      ];
      rerender(at('room-b', replayed));
      expect(rows.fresh).toMatchObject({ b1: false, b2: false });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('ChatPanel whispers', () => {
  it('shows a count on a tab, a header under the tabs, and a body in place of the log', () => {
    const { container } = render(
      <ChatPanel
        {...handlers}
        messages={log}
        composer={OPEN}
        imageStateFor={() => 'ready'}
        identities={identities}
        selfName="Me"
        roomId="general"
        target={targetFor()}
        tabs={[{ value: 'whispers', label: 'Whispers', unread: false, count: 3 }]}
        channel="whispers"
        onChannel={vi.fn()}
        header={<div data-testid="head" />}
        body={() => <div data-testid="body" />}
      />,
    );
    expect(container.querySelector('.chat-tab .chat-badge')?.textContent).toBe('3');
    expect(screen.getByTestId('head')).toBeTruthy();
    expect(screen.getByTestId('body')).toBeTruthy();
    expect(container.querySelector('.chat-panel__log')).toBeNull();
    expect(rows.rendered).toEqual([]);
  });

  it("sets the To row from a preview's Reply instead of a reply chip, leaving out who left the Space", () => {
    const preview: ChatMessage = { ...log[0]!, thread: '["u-ada","u-gone"]' };
    const ada = { userId: 'u-ada', name: 'Ada', color: '#ff6700', inRoom: true, reachable: true };
    const onToChange = vi.fn();
    render(
      <ChatPanel
        {...handlers}
        messages={[preview]}
        composer={OPEN}
        imageStateFor={() => 'ready'}
        identities={identities}
        selfName="Me"
        roomId="general"
        target={targetFor('test', { whisper: { to: [], setTo: onToChange, candidates: [ada], roomOnly: true, lastMembers: [] } })}
        channel="room"
      />,
    );
    act(() => rows.actions!.reply(preview));
    expect(onToChange).toHaveBeenCalledWith(['u-ada']);
    expect(composer.reply).toBeUndefined();
  });
});
