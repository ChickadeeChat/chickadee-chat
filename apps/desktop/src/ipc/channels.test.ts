import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const IPC_DIR = __dirname;
const SRC = join(IPC_DIR, '..');

function read(rel: string): string {
  return readFileSync(join(SRC, rel), 'utf8');
}

function sourcesIn(dir: string): string[] {
  return readdirSync(join(SRC, dir))
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
    .map((f) => read(join(dir, f)));
}

/**
 * Parsed from the source rather than imported: channels.ts is type-only, so the
 * channel names do not exist at runtime to assert against.
 */
const DECLARED = [...read('ipc/channels.ts').matchAll(/^ {2}'(chickadee:[a-z-]+)':/gm)].map((m) => m[1]);

const MAIN = sourcesIn('main').join('\n');
const PRELOAD = read('preload/index.ts');

describe('invoke channel table', () => {
  it('declares every channel exactly once', () => {
    expect(DECLARED.length).toBeGreaterThan(0);
    expect(new Set(DECLARED).size).toBe(DECLARED.length);
  });

  it('every declared channel is registered somewhere in main', () => {
    // The type system checks that a registered name EXISTS in the table; only a
    // source scan catches the other direction — a channel declared and invoked
    // but never handled, which fails at runtime as "No handler registered".
    const missing = DECLARED.filter((c) => !MAIN.includes(`'${c}'`));
    expect(missing).toEqual([]);
  });

  it('every declared channel is actually called by preload', () => {
    const unused = DECLARED.filter((c) => !PRELOAD.includes(`'${c}'`));
    expect(unused).toEqual([]);
  });

  it('main registers invoke handlers only through the typed wrapper', () => {
    // Matching a LITERAL channel: the wrapper itself calls ipcMain.handle with a
    // variable, while a raw registration is exactly the unchecked string this
    // table exists to remove.
    expect(MAIN.match(/ipcMain\.handle\(\s*'/g) ?? []).toEqual([]);
  });

  it('preload reaches main only through the typed invoke', () => {
    expect(PRELOAD.match(/ipcRenderer\.invoke\(\s*'/g) ?? []).toEqual([]);
  });
});
