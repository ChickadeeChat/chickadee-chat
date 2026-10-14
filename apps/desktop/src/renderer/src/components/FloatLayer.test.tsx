// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/currentRoom', () => ({ subscribeCurrentRoom: () => () => {} }));

import { FloatLayer } from './FloatLayer';
import { spawn } from '../lib/floatParticles';

afterEach(cleanup);

describe('FloatLayer', () => {
  it('renders a spawned particle', () => {
    (globalThis.CSS as unknown) ??= {};
    globalThis.CSS.escape ??= (s: string) => s;
    const { container } = render(<FloatLayer />);
    act(() => spawn('🎉', 'self', 'reaction'));
    const nodes = container.querySelectorAll('.float-reaction');
    expect(nodes).toHaveLength(1);
    expect(nodes[0]!.textContent).toBe('🎉');
  });
});
