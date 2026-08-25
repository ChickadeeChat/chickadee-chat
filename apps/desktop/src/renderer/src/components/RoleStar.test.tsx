// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { RoleStar } from './RoleStar';

describe('RoleStar', () => {
  it('renders Space Owner with gold role-star--owner class, title, and aria-label', () => {
    const { container } = render(<RoleStar role="owner" />);
    const badge = container.querySelector('.role-star');
    expect(badge).not.toBeNull();
    expect(badge?.classList.contains('role-star--owner')).toBe(true);
    expect(badge?.classList.contains('role-star--mod')).toBe(false);
    expect(badge?.getAttribute('title')).toBe('Space Owner');
    expect(badge?.getAttribute('aria-label')).toBe('Space Owner');
    // Ensure no inline style is injected (color is handled via CSS classes & tokens)
    expect(badge?.getAttribute('style')).toBeNull();
    // Ensure SVG crown icon is rendered inside
    expect(container.querySelector('svg')).not.toBeNull();
  });

  it('renders Room Moderator with silver role-star--mod class, title, and aria-label', () => {
    const { container } = render(<RoleStar role="moderator" />);
    const badge = container.querySelector('.role-star');
    expect(badge).not.toBeNull();
    expect(badge?.classList.contains('role-star--mod')).toBe(true);
    expect(badge?.classList.contains('role-star--owner')).toBe(false);
    expect(badge?.getAttribute('title')).toBe('Room Moderator');
    expect(badge?.getAttribute('aria-label')).toBe('Room Moderator');
    expect(badge?.getAttribute('style')).toBeNull();
    expect(container.querySelector('svg')).not.toBeNull();
  });
});
