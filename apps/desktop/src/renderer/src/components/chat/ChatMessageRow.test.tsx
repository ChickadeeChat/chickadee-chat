// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';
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
  selfName: 'Bob',
  highlight: '',
  actions: {
    copy: vi.fn(),
    reply: vi.fn(),
    delete: vi.fn(),
    jumpToReply: vi.fn(),
    openMenu: vi.fn(),
    loadImage: vi.fn(),
    openImage: vi.fn(),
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
