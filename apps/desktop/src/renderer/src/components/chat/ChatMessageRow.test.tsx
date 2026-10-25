// @vitest-environment jsdom
import { afterEach, describe, it, expect, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import type { ChatIdentity, ChatMessage } from '../../lib/chatTypes';
import { ChatMessageRow, type ChatRowProps } from './ChatMessageRow';

const msg: ChatMessage = { id: 'msg-1', userId: 'u-alice', senderName: 'Alice', text: 'Hello world', at: Date.now(), self: false };
const alice: ChatIdentity = { name: 'Alice', color: '#ff6700', avatarUrl: null };

const baseProps: ChatRowProps = {
  msg,
  identityFor: () => alice,
  startsGroup: true,
  fresh: false,
  flashing: false,
  showAvatar: true,
  timeFormat: 'system',
  selfName: 'Bob',
  highlight: '',
  actions: {
    copy: vi.fn(),
    reply: vi.fn(),
    delete: vi.fn(),
    edit: vi.fn(),
    remove: vi.fn(),
    jumpToReply: vi.fn(),
    openMenu: vi.fn(),
    loadImage: vi.fn(),
    openImage: vi.fn(),
    saveImage: vi.fn(),
    openWhisper: vi.fn(),
    keepPinned: vi.fn(),
  },
};

const withRole = (role: ChatIdentity['role']): Partial<ChatRowProps> => ({ identityFor: () => ({ ...alice, role }) });

describe('ChatMessageRow role crowns', () => {
  it('renders Space Owner gold crown when role is owner in group header', () => {
    const { container } = render(<ChatMessageRow {...baseProps} {...withRole('owner')} />);
    const star = container.querySelector('.role-star');
    expect(star).not.toBeNull();
    expect(star?.classList.contains('role-star--owner')).toBe(true);
    expect(star?.getAttribute('title')).toBe('Space Owner');
  });

  it('renders Room Moderator silver crown when role is moderator in group header', () => {
    const { container } = render(<ChatMessageRow {...baseProps} {...withRole('moderator')} />);
    const star = container.querySelector('.role-star');
    expect(star).not.toBeNull();
    expect(star?.classList.contains('role-star--mod')).toBe(true);
    expect(star?.getAttribute('title')).toBe('Room Moderator');
  });

  it('does not render crown when role is null or undefined', () => {
    const { container } = render(<ChatMessageRow {...baseProps} {...withRole(null)} />);
    expect(container.querySelector('.role-star')).toBeNull();
  });

  it('does not render crown in follow-up message when startsGroup is false', () => {
    const { container } = render(<ChatMessageRow {...baseProps} {...withRole('owner')} startsGroup={false} />);
    expect(container.querySelector('.role-star')).toBeNull();
  });
});

describe('ChatMessageRow reply chip', () => {
  const reply = { ...msg, id: 'msg-2', replyTo: 'msg-1' };
  const chip = (props: Partial<ChatRowProps>) =>
    render(<ChatMessageRow {...baseProps} msg={reply} {...props} />).container.querySelector<HTMLButtonElement>('.chat-reply');

  it("names the target's live sender, not the name it was sent under", () => {
    const target = { ...msg, senderName: 'Old name' };
    const button = chip({ replyTarget: target, identityFor: (m) => ({ ...alice, name: m === target ? 'New name' : 'Alice' }) });
    expect(button?.querySelector('.chat-reply__name')?.textContent).toBe('New name');
    expect(button?.querySelector('.chat-reply__excerpt')?.textContent).toBe('Hello world');
  });

  it('quotes a caption-less image as a photo', () => {
    const image = { hash: 'ab'.repeat(32), mime: 'image/webp' as const, width: 4, height: 3, sizeBytes: 9 };
    const button = chip({ replyTarget: { ...msg, text: '', image } });
    expect(button?.querySelector('.chat-reply__excerpt')?.textContent).toBe('Photo');
  });

  it('says so, and cannot jump, once the target has left the buffer', () => {
    const button = chip({});
    expect(button?.disabled).toBe(true);
    expect(button?.textContent).toContain('Original message unavailable');
  });
});

describe('ChatMessageRow whisper', () => {
  const names: Record<string, string> = { 'u-alice': 'Alice', 'u-cy': 'Cy', 'u-dee': 'Dee' };
  const identityFor = (m: ChatMessage): ChatIdentity => ({ ...alice, name: names[m.userId] ?? m.senderName });
  const thread = (...members: string[]): string => JSON.stringify(members.sort());
  const row = (props: Partial<ChatRowProps>) =>
    render(<ChatMessageRow {...baseProps} identityFor={identityFor} preview {...props} />).container;

  it('tags a received whisper "to you", with the others in a group', () => {
    const direct = row({ msg: { ...msg, thread: thread('u-alice') } });
    expect(direct.querySelector('.chat-msg--whisper')).not.toBeNull();
    expect(direct.querySelector('.chat-msg__whisper-tag')?.textContent).toBe('to you');
    cleanup();
    const group = row({ msg: { ...msg, thread: thread('u-alice', 'u-cy', 'u-dee') } });
    expect(group.querySelector('.chat-msg__whisper-tag')?.textContent).toBe('to you + Cy, Dee');
  });

  it('tags our own whisper with every member', () => {
    const own = row({ msg: { ...msg, self: true, thread: thread('u-cy', 'u-dee') } });
    expect(own.querySelector('.chat-msg__whisper-tag')?.textContent).toBe('to Cy, Dee');
  });

  it('is an ordinary row without the preview flag', () => {
    const plain = row({ msg: { ...msg, thread: thread('u-alice') }, preview: false });
    expect(plain.querySelector('.chat-msg--whisper')).toBeNull();
    expect(plain.querySelector('.chat-msg__whisper-tag')).toBeNull();
  });

  it('shows an image as a one-line Photo, never the picture', () => {
    const image = { hash: 'ab'.repeat(32), mime: 'image/webp' as const, width: 4, height: 3, sizeBytes: 9 };
    const c = row({ msg: { ...msg, text: '', image, thread: thread('u-alice') }, imageState: 'ready' });
    expect(c.querySelector('.chat-img')).toBeNull();
    expect(c.querySelector('.chat-img-line')?.textContent).toBe('Photo');
  });

  it('opens its thread on a click on the row, but not on a button in it', () => {
    const openWhisper = vi.fn();
    const m = { ...msg, thread: thread('u-alice') };
    const c = row({ msg: m, actions: { ...baseProps.actions, openWhisper } });
    fireEvent.click(c.querySelector('.chat-msg__body')!);
    expect(openWhisper).toHaveBeenCalledWith(m);
    openWhisper.mockClear();
    fireEvent.click(c.querySelector('button[aria-label="Reply"]')!);
    expect(openWhisper).not.toHaveBeenCalled();
  });

  it('says who an undelivered whisper missed, in a preview and a thread row alike', () => {
    const m = { ...msg, self: true, thread: thread('u-cy', 'u-dee'), undelivered: ['u-cy'] };
    expect(row({ msg: m }).querySelector('.chat-msg__undelivered')?.textContent).toBe("Cy didn't get this (offline)");
    cleanup();
    expect(row({ msg: m, preview: false }).querySelector('.chat-msg__undelivered')?.textContent).toBe("Cy didn't get this (offline)");
  });
});

describe('ChatMessageRow image actions', () => {
  const image = { hash: 'ab'.repeat(32), mime: 'image/webp' as const, width: 4, height: 3, sizeBytes: 9 };
  const bar = (props: Partial<ChatRowProps>) =>
    render(<ChatMessageRow {...baseProps} {...props} />).container.querySelector('.chat-msg__actions')!;

  it('offers save but not copy on a caption-less image', () => {
    const saveImage = vi.fn();
    const m = { ...msg, text: '', image };
    const actions = bar({ msg: m, imageState: 'ready', actions: { ...baseProps.actions, saveImage } });
    expect(actions.querySelector('[aria-label="Copy message"]')).toBeNull();
    fireEvent.click(actions.querySelector('[aria-label="Save image as…"]')!);
    expect(saveImage).toHaveBeenCalledWith(m);
  });

  it('offers both on a captioned image, and save only once the image is here', () => {
    const captioned = bar({ msg: { ...msg, image }, imageState: 'ready' });
    expect(captioned.querySelector('[aria-label="Copy message"]')).not.toBeNull();
    expect(captioned.querySelector('[aria-label="Save image as…"]')).not.toBeNull();
    cleanup();
    expect(bar({ msg: { ...msg, image }, imageState: 'loading' }).querySelector('[aria-label="Save image as…"]')).toBeNull();
  });
});

describe('ChatMessageRow person colors', () => {
  it("hands the name and each mention their person's accent, and leaves an unknown mention to the app's", () => {
    const colors: Record<string, string> = { ada: '#3e76e8' };
    const { container } = render(
      <ChatMessageRow
        {...baseProps}
        msg={{ ...msg, text: '@Ada and @Nobody' }}
        knownNames={['Ada', 'Nobody']}
        mentionColor={(name) => colors[name.toLowerCase()]}
      />,
    );
    const who = (el: Element | null | undefined): string => (el as HTMLElement).style.getPropertyValue('--who');
    expect(who(container.querySelector('.chat-msg__name'))).toBe('#ff6700');
    const [ada, nobody] = Array.from(container.querySelectorAll('.chat-mention'));
    expect(who(ada)).toBe('#3e76e8');
    expect(who(nobody)).toBe('');
    cleanup();
  });
});

describe('ChatMessageRow /me lines', () => {
  it('renders the action without its prefix, in the italic class', () => {
    const { container } = render(<ChatMessageRow {...baseProps} msg={{ ...msg, text: '/me waves' }} />);
    const text = container.querySelector('.chat-msg__text');
    expect(text?.textContent).toBe('waves');
    expect(text?.classList.contains('chat-msg__text--me')).toBe(true);
  });
});

describe('ChatMessageRow edit and delete', () => {
  const own = { ...msg, self: true };
  const actions = { ...baseProps.actions, edit: vi.fn(), remove: vi.fn(), delete: vi.fn() };
  const row = (props: Partial<ChatRowProps>) => render(<ChatMessageRow {...baseProps} actions={actions} {...props} />).container;
  const btn = (c: HTMLElement, label: string) => c.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`);
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('marks an edited message', () => {
    expect(row({ msg: { ...msg, rev: 1 } }).querySelector('.chat-msg__edited')?.textContent).toBe('(edited)');
    cleanup();
    expect(row({}).querySelector('.chat-msg__edited')).toBeNull();
  });

  it('offers Edit and an arm-then-confirm Delete on our own message when it can be revised', () => {
    vi.useFakeTimers();
    const c = row({ msg: own, canRevise: true });
    fireEvent.click(btn(c, 'Edit message')!);
    expect(actions.edit).toHaveBeenCalledWith(own);
    fireEvent.click(btn(c, 'Delete message')!);
    expect(actions.remove).not.toHaveBeenCalled();
    vi.advanceTimersByTime(400);
    fireEvent.click(c.querySelector<HTMLButtonElement>('[data-armed]')!);
    expect(actions.remove).toHaveBeenCalledWith(own);
    vi.useRealTimers();
  });

  it('deletes at once on Shift+click', () => {
    const c = row({ msg: own, canRevise: true });
    fireEvent.click(btn(c, 'Delete message')!, { shiftKey: true });
    expect(actions.remove).toHaveBeenCalledWith(own);
  });

  it('keeps Delete for me, and no Edit, without canRevise or on a message that is not ours', () => {
    const c = row({ msg: own });
    expect(btn(c, 'Edit message')).toBeNull();
    expect(btn(c, 'Delete message')).toBeNull();
    fireEvent.click(btn(c, 'Delete for me')!);
    expect(actions.delete).toHaveBeenCalledWith(own);
    cleanup();
    const other = row({ canRevise: true });
    expect(btn(other, 'Edit message')).toBeNull();
    expect(btn(other, 'Delete message')).toBeNull();
  });
});

describe('ChatMessageRow dice rolls', () => {
  const rollMsg = (spec: { count: number; sides: number; modifier: number }, values: number[], extra: Partial<ChatMessage['roll'] & object> = {}): ChatMessage => ({
    ...msg,
    text: 'rolled',
    roll: { spec, values, ...extra },
  });
  const show = (m: ChatMessage, props: Partial<ChatRowProps> = {}) => render(<ChatMessageRow {...baseProps} msg={m} {...props} />).container;
  const parts = (c: HTMLElement) => Array.from(c.querySelectorAll('.chat-roll > span'), (e) => e.textContent);

  it('renders the notation, a chip per die, the modifier and the total', () => {
    const c = show(rollMsg({ count: 2, sides: 6, modifier: 3 }, [4, 6]));
    expect(c.querySelector('.chat-roll > svg')).not.toBeNull();
    expect(parts(c)).toEqual(['2d6+3', '4', '6', '+3', '= 13']);
    expect(c.querySelectorAll('.chat-roll__die')).toHaveLength(2);
    expect(c.querySelector('.chat-msg__text')).toBeNull();
  });

  it('shows no total for a single die without a modifier', () => {
    expect(parts(show(rollMsg({ count: 1, sides: 20, modifier: 0 }, [17])))).toEqual(['1d20', '17']);
    cleanup();
    expect(parts(show(rollMsg({ count: 1, sides: 20, modifier: -2 }, [17])))).toEqual(['1d20-2', '17', '-2', '= 15']);
  });

  it('renders a typed roll line as plain text', () => {
    const c = show({ ...msg, text: '🎲 rolled 2d6: 6 + 6 = 12' });
    expect(c.querySelector('.chat-roll')).toBeNull();
    expect(c.querySelector('.chat-msg__text')?.textContent).toBe('🎲 rolled 2d6: 6 + 6 = 12');
  });

  it('marks only a verified roll, and the title follows', () => {
    const spec = { count: 1, sides: 20, modifier: 0 };
    const plain = show(rollMsg(spec, [5]));
    expect(plain.querySelectorAll('.chat-roll svg')).toHaveLength(1);
    expect(plain.querySelector('.chat-roll')?.getAttribute('title')).toBe("Rolled by this Space's signaling server");
    cleanup();
    const ok = show(rollMsg(spec, [5], { verified: true }));
    expect(ok.querySelectorAll('.chat-roll svg')).toHaveLength(2);
    expect(ok.querySelector('.chat-roll')?.getAttribute('title')).toBe("Rolled by Chickadee's server");
  });

  it('offers our own roll only Delete for me, even when it could be revised', () => {
    const c = show({ ...rollMsg({ count: 1, sides: 20, modifier: 0 }, [5]), self: true }, { canRevise: true });
    expect(c.querySelector('[aria-label="Edit message"]')).toBeNull();
    expect(c.querySelector('[aria-label="Delete message"]')).toBeNull();
    expect(c.querySelector('[aria-label="Delete for me"]')).not.toBeNull();
  });
});
