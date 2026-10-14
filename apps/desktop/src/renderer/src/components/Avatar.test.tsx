// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { Avatar } from './Avatar';
import { contrastInk } from '../lib/userColors';

afterEach(cleanup);

describe('Avatar', () => {
  it('shows the image, with no fill, when it has one', () => {
    const { container } = render(<Avatar name="Ada" color="#ff6700" avatarUrl="data:image/webp;base64,x" size="md" alt="Ada" />);
    const face = container.querySelector('.avatar')!;
    expect(face.classList.contains('avatar--md')).toBe(true);
    expect(face.querySelector('img')?.getAttribute('alt')).toBe('Ada');
    expect(face.getAttribute('style')).toBeNull();
  });

  it('shows the initial on the colour in its contrast ink', () => {
    const { container } = render(<Avatar name="ada" color="#ffd60a" className="x" data-reaction-anchor="" />);
    const face = container.querySelector<HTMLElement>('.avatar.x')!;
    expect(face.textContent).toBe('A');
    expect(face.style.background).toBe('rgb(255, 214, 10)');
    expect(face.style.color).toBe(contrastInk('#ffd60a'));
    expect(face.hasAttribute('data-reaction-anchor')).toBe(true);
  });

  it('merges a style and renders an overlay after the face', () => {
    const { container } = render(
      <Avatar name="Ada" color="#ff6700" style={{ '--avatar-accent': '#ff6700' } as React.CSSProperties}>
        <span className="badge" />
      </Avatar>,
    );
    const face = container.querySelector<HTMLElement>('.avatar')!;
    expect(face.style.getPropertyValue('--avatar-accent')).toBe('#ff6700');
    expect(face.lastElementChild?.className).toBe('badge');
  });

  it('draws nothing under a covering overlay', () => {
    const { container } = render(<Avatar name="Ada" color="#ff6700" covered><span className="badge" /></Avatar>);
    expect(container.querySelector('.avatar')?.textContent).toBe('');
    expect(container.querySelector('.avatar')?.getAttribute('style')).toBeNull();
  });
});
