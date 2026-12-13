import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isSameOrInside } from './sharedFolderLogic';

vi.mock('electron', () => ({ app: { getPath: () => '' } }));

import { judgeWhereItLeads } from './folderJudge';

let root = '';
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'chickadee-judge-'));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const insideRule = (path: string, { protectedDir }: { protectedDir: string }): { ok: boolean } => ({
  ok: !isSameOrInside(path, protectedDir),
});

function shortForm(dir: string): string {
  return spawnSync('cmd.exe', ['/d', '/s', '/c', `for %I in ("${dir}") do @echo %~sI`], {
    windowsVerbatimArguments: true,
    encoding: 'utf8',
  }).stdout.trim();
}

describe('judgeWhereItLeads', () => {
  it.runIf(process.platform === 'win32')('refuses a path inside a folder the list holds as an 8.3 short name', (ctx) => {
    const long = join(root, 'protected-long-name');
    mkdirSync(join(long, 'child'), { recursive: true });
    const short = shortForm(long);
    if (short.toLowerCase() === long.toLowerCase()) ctx.skip();
    expect(judgeWhereItLeads(join(long, 'child'), { protectedDir: short }, insideRule).ok).toBe(false);
  });

  it('refuses a path through a junction into the folder, and allows a sibling', () => {
    const protectedDir = join(root, 'protected');
    mkdirSync(join(protectedDir, 'child'), { recursive: true });
    mkdirSync(join(root, 'sibling'));
    symlinkSync(protectedDir, join(root, 'link'), 'junction');
    expect(judgeWhereItLeads(join(root, 'link', 'child'), { protectedDir }, insideRule).ok).toBe(false);
    expect(judgeWhereItLeads(join(root, 'sibling'), { protectedDir }, insideRule).ok).toBe(true);
  });

  it('returns the written verdict when both passes allow', () => {
    const written = { ok: true, warning: 'x' };
    const rule = (path: string): { ok: boolean; warning?: string } => (path === root ? written : { ok: true });
    expect(judgeWhereItLeads(root, { dir: '' }, rule)).toBe(written);
  });
});
