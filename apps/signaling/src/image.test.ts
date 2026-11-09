import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The production image installs with no lockfile and deploys on every merge to
 * main, so what it runs is pinned here, where CI tests it.
 */

const read = (path: string): string => readFileSync(join(__dirname, path), 'utf8');

describe('the signaling image', () => {
  it('runs the Bun version CI tests the server with', () => {
    const image = /^FROM oven\/bun:(\S+)$/m.exec(read('../Dockerfile'))?.[1];
    const ci = /bun-version:\s*(\S+)/.exec(read('../../../.github/workflows/ci.yml'))?.[1];
    expect(image).toBe(ci);
  });

  it('installs exact versions of its dependencies', () => {
    const { dependencies } = JSON.parse(read('../package.json')) as { dependencies: Record<string, string> };
    for (const [name, version] of Object.entries(dependencies)) {
      if (!name.startsWith('@chickadee/')) expect(version, name).toMatch(/^\d+\.\d+\.\d+$/);
    }
  });
});
