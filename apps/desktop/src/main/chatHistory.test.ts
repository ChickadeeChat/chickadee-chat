import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chatLogKey } from './chatHistoryLogic';

/** The chat history store in main, over a real temp userData, driven through the handlers the renderer calls. */

const env = vi.hoisted(() => ({
  userData: '',
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
}));

vi.mock('electron', () => ({ app: { getPath: () => env.userData, getVersion: () => '1.0.0' } }));
vi.mock('./ipcHandle', () => {
  const handle = (channel: string, handler: (...args: unknown[]) => unknown) => env.handlers.set(channel, handler);
  return { handleInvoke: handle, handleSend: handle };
});

beforeEach(() => {
  env.userData = mkdtempSync(join(tmpdir(), 'chickadee-history-'));
  env.handlers.clear();
  vi.resetModules();
});
afterEach(() => rmSync(env.userData, { recursive: true, force: true }));

describe('saving chat history', () => {
  afterEach(() => vi.useRealTimers());

  it('writes within one window of the first save, however often saves keep coming', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { configureChatHistory, FLUSH_WINDOW_MS } = await import('./chatHistory');
    configureChatHistory();
    const save = env.handlers.get('chickadee:chat-history-save')!;
    const line = (i: number) => ({ id: `m${i}`, userId: 'u1', senderName: 'Robin', text: `line ${i}`, at: i + 1, self: false });

    for (let i = 0; i < 4; i += 1) {
      save(null, 'space', 'room', [line(i)]);
      vi.advanceTimersByTime(FLUSH_WINDOW_MS - 1);
    }

    expect(readdirSync(env.userData)).toContain('chat-history.json');
  });
});

describe('clearing chat history', () => {
  it('leaves no copy of the chat text on disk, the one kept from a newer build included', async () => {
    const line = { id: 'm1', userId: 'u1', senderName: 'Robin', text: 'a private line', at: 1, self: false };
    const key = chatLogKey('space', 'room');
    writeFileSync(
      join(env.userData, 'chat-history.json'),
      JSON.stringify({ rooms: { [key]: [line] }, seen: {}, order: [key], writtenBy: '99.0.0' }),
    );
    (await import('./chatHistory')).configureChatHistory();

    await env.handlers.get('chickadee:chat-history-clear')!(null, undefined);

    expect(readdirSync(env.userData)).toEqual([]);
  });
});
