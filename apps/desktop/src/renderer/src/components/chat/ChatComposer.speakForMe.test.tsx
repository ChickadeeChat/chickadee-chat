// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { readSetting, writeSettings } from '../../lib/settings';
import type { ChatTarget } from '../../lib/chatTarget';
import { ChatComposer } from './ChatComposer';

const env = vi.hoisted(() => ({ state: 'off' as 'on' | 'off' | null }));
vi.mock('../../hooks/useSpeakForMeState', () => ({ useSpeakForMeState: () => env.state }));

const target = (over: Partial<ChatTarget> = {}): ChatTarget => ({
  draftKey: 'sfm',
  send: vi.fn(),
  clearLog: vi.fn(),
  revise: vi.fn(),
  memberNames: [],
  room: true,
  ...over,
});

const show = (t: ChatTarget) =>
  render(<ChatComposer target={t} disabled={false} imagesEnabled attachRef={{ current: null }} />);
const icon = (): HTMLElement | null => screen.queryByRole('button', { name: 'Speak for me' });

beforeEach(() => {
  writeSettings({ chatSpellCheck: false, speakForMe: false });
  env.state = 'off';
});
afterEach(cleanup);

describe('the composer speaker icon', () => {
  it('is absent off the room channel and while whispering', () => {
    show(target({ room: undefined }));
    expect(icon()).toBeNull();
    cleanup();
    show(target({ whisper: { to: ['u1'], setTo: vi.fn(), candidates: [], roomOnly: true, lastMembers: [] } }));
    expect(icon()).toBeNull();
  });

  it('is absent when the state is null', () => {
    env.state = null;
    show(target());
    expect(icon()).toBeNull();
  });

  it('is pressed when on and not pressed when off', () => {
    env.state = 'on';
    show(target());
    expect(icon()!.getAttribute('aria-pressed')).toBe('true');
    cleanup();
    env.state = 'off';
    show(target());
    expect(icon()!.getAttribute('aria-pressed')).toBe('false');
  });

  it('flips the setting on click', () => {
    show(target());
    fireEvent.click(icon()!);
    expect(readSetting('speakForMe')).toBe(true);
    cleanup();
    env.state = 'on';
    show(target());
    fireEvent.click(icon()!);
    expect(readSetting('speakForMe')).toBe(false);
  });
});
