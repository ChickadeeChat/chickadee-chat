import type { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type FakeToast = EventEmitter & { close: ReturnType<typeof vi.fn>; options: Record<string, unknown> };

const env = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, arg: unknown) => void>(),
  toasts: [] as unknown[],
  push: vi.fn(),
  reveal: vi.fn(),
}));

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events');
  class Notification extends EventEmitter {
    show = vi.fn();
    close = vi.fn();
    constructor(public options: Record<string, unknown>) {
      super();
      env.toasts.push(this);
    }
  }
  return { Notification };
});
vi.mock('./ipcHandle', () => ({
  handleSend: (channel: string, handler: (event: unknown, arg: unknown) => void) => {
    env.handlers.set(channel, handler);
  },
}));
vi.mock('./mainWindow', () => ({ pushToRenderer: env.push, revealMainWindow: env.reveal }));

import { registerNotifications } from './notifications';

registerNotifications();

function show(id?: string): FakeToast {
  env.handlers.get('chickadee:notify')!({}, { id, title: 't', body: 'b', actions: ['Save', 'Decline'] });
  return env.toasts.at(-1) as FakeToast;
}
const withdraw = (id: string): void => env.handlers.get('chickadee:notify-close')!({}, id);

beforeEach(() => {
  env.push.mockClear();
  env.reveal.mockClear();
});

describe('a toast', () => {
  it('counts one button press once, though Windows delivers it twice', () => {
    const toast = show('once');
    toast.emit('action', { actionIndex: 0 });
    toast.emit('action', { actionIndex: 0 });
    expect(env.push.mock.calls).toEqual([['chickadee:notify-action', 'once', 0]]);
  });

  it('keeps a press working after it times out into Action Center', () => {
    const toast = show('late-press');
    toast.emit('close', { reason: 'timedOut' });
    toast.emit('action', { actionIndex: 1 });
    expect(env.push.mock.calls).toEqual([['chickadee:notify-action', 'late-press', 1]]);
  });

  it('can still be withdrawn after it times out into Action Center', () => {
    const toast = show('late-close');
    toast.emit('close', { reason: 'timedOut' });
    withdraw('late-close');
    expect(toast.close).toHaveBeenCalled();
  });

  it('is let go once the user dismisses it', () => {
    const toast = show('dismissed');
    toast.emit('close', { reason: 'userCanceled' });
    toast.emit('action', { actionIndex: 0 });
    withdraw('dismissed');
    expect(env.push).not.toHaveBeenCalled();
    expect(toast.close).not.toHaveBeenCalled();
  });

  it('with no id is let go when it times out, since nothing would ever end it', () => {
    const toast = show();
    toast.emit('close', { reason: 'timedOut' });
    toast.emit('action', { actionIndex: 0 });
    expect(env.push).not.toHaveBeenCalled();
  });

  it('reveals the window on a click, and tells the renderer only when it is named', () => {
    show('clicked').emit('click');
    show().emit('click');
    expect(env.reveal).toHaveBeenCalledTimes(2);
    expect(env.push.mock.calls).toEqual([['chickadee:notify-action', 'clicked', 'click']]);
  });

  it('carries an inline reply to the renderer without revealing the window', () => {
    env.handlers.get('chickadee:notify')!({}, { id: 'whisper', title: 't', body: 'b', reply: 'Reply' });
    const toast = env.toasts.at(-1) as FakeToast;
    expect(toast.options).toMatchObject({ hasReply: true, replyPlaceholder: 'Reply' });
    toast.emit('reply', { reply: 'on my way' });
    toast.emit('reply', { reply: 'on my way' });
    expect(env.push.mock.calls).toEqual([['chickadee:notify-action', 'whisper', { reply: 'on my way' }]]);
    expect(env.reveal).not.toHaveBeenCalled();
  });

  it('drops Windows\' own sound when asked to be silent', () => {
    env.handlers.get('chickadee:notify')!({}, { id: 'quiet', title: 't', body: 'b', silent: true });
    expect((env.toasts.at(-1) as FakeToast).options).toMatchObject({ silent: true });
  });
});
