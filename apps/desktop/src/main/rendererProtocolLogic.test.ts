import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { rendererFile } from './rendererProtocolLogic';

const root = 'C:/app/out/renderer';
const file = (url: string): string | null => rendererFile(url, root, path.win32);

describe('rendererFile', () => {
  it('resolves the entry page and nested assets under the root', () => {
    expect(file('chickadee://app/index.html')).toBe(path.win32.join(root, 'index.html'));
    expect(file('chickadee://app/assets/x.wasm')).toBe(path.win32.join(root, 'assets', 'x.wasm'));
  });

  it('ignores the query and hash', () => {
    expect(file('chickadee://app/index.html?x=1#y')).toBe(path.win32.join(root, 'index.html'));
  });

  it('refuses another host', () => {
    expect(file('chickadee://evil/index.html')).toBeNull();
  });

  it('refuses the root itself', () => {
    expect(file('chickadee://app/')).toBeNull();
  });

  it('refuses a path that leaves the root', () => {
    expect(file('chickadee://app/..%2f..%2fsecret.txt')).toBeNull();
    expect(file('chickadee://app/..%5c..%5csecret.txt')).toBeNull();
  });

  it('refuses a malformed escape', () => {
    expect(file('chickadee://app/%E0%A4%A')).toBeNull();
  });
});
