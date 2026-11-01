import { describe, expect, it, vi } from 'vitest';
import { lazyIo } from './saveIo';

describe('lazyIo', () => {
  it.fails('leaves the stream open in main when the receive aborts while its first-write open is in flight', async () => {
    let resolveOpen: (ok: boolean) => void = () => undefined;
    const open = (): Promise<boolean> => new Promise((resolve) => (resolveOpen = resolve));
    const inner = { write: vi.fn(async () => {}), finish: vi.fn(async () => {}), abort: vi.fn(async () => {}) };
    const io = lazyIo(open, inner);
    const write = io.write(new Uint8Array(1)).catch(() => undefined);
    await io.abort();
    resolveOpen(true);
    await write;
    expect(inner.abort).toHaveBeenCalled();
  });
});
