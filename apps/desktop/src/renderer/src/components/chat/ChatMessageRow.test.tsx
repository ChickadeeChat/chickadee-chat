// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';
import { ChatMessageRow, type ChatRowProps } from './ChatMessageRow';

const baseProps: ChatRowProps = {
  id: 'msg-1',
  text: 'Hello world',
  at: Date.now(),
  self: false,
  mentioned: false,
  startsGroup: true,
  fresh: false,
  name: 'Alice',
  color: '#ff6700',
  avatarUrl: null,
  showAvatar: true,
  selfName: 'Bob',
  highlight: '',
  onLoadImage: vi.fn(),
  onOpenImage: vi.fn(),
  onImageLoad: vi.fn(),
  onCopy: vi.fn(),
  onReply: vi.fn(),
  onDelete: vi.fn(),
  onContextMenu: vi.fn(),
  onJumpToReply: vi.fn(),
  flashing: false,
};

describe('ChatMessageRow role crowns', () => {
  it('renders Space Owner gold crown when role is owner in group header', () => {
    const { container } = render(<ChatMessageRow {...baseProps} role="owner" />);
    const star = container.querySelector('.role-star');
    expect(star).not.toBeNull();
    expect(star?.classList.contains('role-star--owner')).toBe(true);
    expect(star?.getAttribute('title')).toBe('Space Owner');
  });

  it('renders Room Moderator silver crown when role is moderator in group header', () => {
    const { container } = render(<ChatMessageRow {...baseProps} role="moderator" />);
    const star = container.querySelector('.role-star');
    expect(star).not.toBeNull();
    expect(star?.classList.contains('role-star--mod')).toBe(true);
    expect(star?.getAttribute('title')).toBe('Room Moderator');
  });

  it('does not render crown when role is null or undefined', () => {
    const { container } = render(<ChatMessageRow {...baseProps} role={null} />);
    expect(container.querySelector('.role-star')).toBeNull();
  });

  it('does not render crown in follow-up message when startsGroup is false', () => {
    const { container } = render(<ChatMessageRow {...baseProps} startsGroup={false} role="owner" />);
    expect(container.querySelector('.role-star')).toBeNull();
  });
});
