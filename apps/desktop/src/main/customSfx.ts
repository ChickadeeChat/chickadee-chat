import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { readFile, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { app, dialog } from 'electron';
import { handleInvoke } from './ipcHandle';
import type { BrowserWindow } from 'electron';
import { CUSTOM_SFX_SLOTS, sanitizeCustomSfxSlot, type CustomSfxSlot } from '@chickadee/shared';
import { SUPPORTED_AUDIO_EXTENSIONS } from './soundboardLibraryLogic';
import { transcodeClip } from './soundboardTranscode';

/**
 * Purely local, never synced: no watcher, no content hash, no manifest, no push
 * events — one `<slot>.mp3` per CUSTOM_SFX_SLOTS entry, replaced entirely
 * through renderer-initiated IPC.
 *
 * Reuses soundboardTranscode.ts's argv under its `'sfx'` profile, which keeps
 * the source channel layout at 192kbps rather than downmixing to mono: the
 * soundboard's mono choice buys a smaller decoded buffer and fewer bytes on a
 * wire, neither of which applies to a local-only cue.
 */

function customSfxDir(): string {
  return join(app.getPath('userData'), 'custom-sfx');
}

function slotPath(slot: CustomSfxSlot): string {
  return join(customSfxDir(), `${slot}.mp3`);
}

let mainWindow: BrowserWindow | null = null;

export function setCustomSfxMainWindow(w: BrowserWindow | null): void {
  mainWindow = w;
}

/**
 * Arrivals and departures shared one `joinLeave` slot until they got their own
 * cues. Carry an existing pick onto `join` rather than orphaning the file.
 * Fire-and-forget: a failure must never hold up window creation, and the worst
 * case is the old file sitting unused.
 */
function migrateLegacyJoinLeaveSlot(): void {
  const legacy = join(customSfxDir(), 'joinLeave.mp3');
  if (!existsSync(legacy) || existsSync(slotPath('join'))) return;
  rename(legacy, slotPath('join')).catch(() => {});
}

export function configureCustomSfx(): void {
  mkdirSync(customSfxDir(), { recursive: true });
  migrateLegacyJoinLeaveSlot();

  handleInvoke(
    'chickadee:custom-sfx-choose',
    async (_e, slotArg: unknown): Promise<{ durationMs: number } | { error: string } | null> => {
      const slot = sanitizeCustomSfxSlot(slotArg);
      if (!slot || !mainWindow || mainWindow.isDestroyed()) return null;

      const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
        title: 'Choose a sound',
        properties: ['openFile'],
        filters: [{ name: 'Audio', extensions: [...SUPPORTED_AUDIO_EXTENSIONS].map((ext) => ext.slice(1)) }],
      });
      if (canceled || !filePaths[0]) return null;

      const tempPath = join(customSfxDir(), `.tmp-${randomUUID()}.mp3`);
      try {
        const result = await transcodeClip(filePaths[0], tempPath, 'sfx', () => {});
        // Atomic replace: a failed transcode (caught below) never clobbers
        // whatever custom sound this slot already had.
        await rename(tempPath, slotPath(slot));
        return { durationMs: result.durationMs };
      } catch (err) {
        await unlink(tempPath).catch(() => {});
        return { error: err instanceof Error ? err.message : String(err) };
      }
    },
  );

  handleInvoke('chickadee:custom-sfx-reset', async (_e, slotArg: unknown): Promise<void> => {
    const slot = sanitizeCustomSfxSlot(slotArg);
    if (!slot) return;
    await unlink(slotPath(slot)).catch(() => {});
  });

  handleInvoke('chickadee:custom-sfx-list', (): CustomSfxSlot[] =>
    CUSTOM_SFX_SLOTS.filter((slot) => existsSync(slotPath(slot))),
  );

  handleInvoke('chickadee:custom-sfx-read', async (_e, slotArg: unknown): Promise<Uint8Array | null> => {
    const slot = sanitizeCustomSfxSlot(slotArg);
    if (!slot) return null;
    try {
      return await readFile(slotPath(slot));
    } catch {
      return null;
    }
  });
}
