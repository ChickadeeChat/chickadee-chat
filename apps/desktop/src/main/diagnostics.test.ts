import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The report folder Show files writes, against a real temp folder with Electron
 * faked: it holds an unscrubbed crash dump, so it must not outlive the dialog.
 */

const env = vi.hoisted(() => ({ temp: '', handlers: new Map<string, (...args: unknown[]) => unknown>() }));

vi.mock('electron', () => ({
  app: { getPath: () => env.temp },
  crashReporter: { start: vi.fn() },
  shell: { openPath: vi.fn() },
}));

vi.mock('./ipcHandle', () => ({
  handleInvoke: (channel: string, handler: (...args: unknown[]) => unknown) => {
    env.handlers.set(channel, handler);
  },
}));

vi.mock('./settings', () => ({ getSettings: () => ({}) }));

const previewDir = (): string => join(env.temp, 'chickadee-report');

/** A folder as Show files leaves it. */
function leavePreview(): void {
  mkdirSync(previewDir(), { recursive: true });
  writeFileSync(join(previewDir(), 'crash.dmp.gz'), 'dump');
}

async function configure(): Promise<void> {
  vi.resetModules();
  const { configureReports } = await import('./diagnostics');
  configureReports();
}

beforeEach(() => {
  env.temp = mkdtempSync(join(tmpdir(), 'chickadee-diag-'));
  env.handlers.clear();
});

afterEach(() => {
  rmSync(env.temp, { recursive: true, force: true });
});

describe('the Show files folder', () => {
  it('goes when the dialog closes', async () => {
    await configure();
    leavePreview();

    await env.handlers.get('chickadee:report-discard')!({});

    expect(existsSync(previewDir())).toBe(false);
  });

  it('goes at the next launch, after a session that ended with the dialog open', async () => {
    leavePreview();

    await configure();

    await vi.waitFor(() => expect(existsSync(previewDir())).toBe(false));
  });
});
