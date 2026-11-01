import { describe, expect, it, vi } from 'vitest';
import { cacheWriteIo, lazyIo } from './saveIo';

describe('lazyIo', () => {
  it('closes the stream in main when the receive aborts while its first-write open is in flight', async () => {
    let resolveOpen: (ok: boolean) => void = () => undefined;
    const open = (): Promise<boolean> => new Promise((resolve) => (resolveOpen = resolve));
    const inner = { write: vi.fn(async () => {}), finish: vi.fn(async () => {}), abort: vi.fn(async () => {}) };
    const io = lazyIo(open, inner);
    const write = io.write(new Uint8Array(1)).catch(() => undefined);
    await io.abort();
    resolveOpen(true);
    await write;
    expect(inner.abort).toHaveBeenCalled();
    expect(inner.write).not.toHaveBeenCalled();
  });
});

describe('cacheWriteIo', () => {
  it('aborts the cache write when the receive aborts while its begin is in flight', async () => {
    let resolveBegin: (ok: boolean) => void = () => undefined;
    const begin = (): Promise<boolean> => new Promise((resolve) => (resolveBegin = resolve));
    const cache = { writeChunk: vi.fn(async () => {}), endWrite: vi.fn(async () => {}), abortWrite: vi.fn(async () => {}) };
    const io = cacheWriteIo(cache as unknown as Parameters<typeof cacheWriteIo>[0], 'h', begin);
    const write = io.write(new Uint8Array(1)).catch(() => undefined);
    await io.abort();
    resolveBegin(true);
    await write;
    expect(cache.abortWrite).toHaveBeenCalledWith('h');
    expect(cache.writeChunk).not.toHaveBeenCalled();
  });
});
