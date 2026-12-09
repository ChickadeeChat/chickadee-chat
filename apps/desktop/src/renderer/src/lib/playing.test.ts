// @vitest-environment jsdom
import type { BridgeStub } from './bridgeStub';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { PlayingScan, Program } from '../../../ipc/channels';

vi.mock('./localCapture', async () => (await import('./localCaptureFake')).localCaptureFake);

const scan = vi.fn<() => Promise<PlayingScan>>();
const windowProgram = vi.fn<(sourceId: string) => Promise<Program | null>>();
let playing: typeof import('./playing');
let settings: typeof import('./settings');
let presence: typeof import('./presence');
let capture: typeof import('./localCaptureFake').localCaptureFake;

const HADES = { path: 'C:/Games/Hades.exe', name: 'Hades' };

// The store reads window.chickadee at module load, so the bridge is stubbed before the dynamic imports.
beforeAll(async () => {
  window.chickadee = {
    settings: { userId: 'u-test' },
    saveSettings: vi.fn(),
    playing: { scan, windowProgram, pickProgram: vi.fn() },
  } satisfies BridgeStub as unknown as typeof window.chickadee;
  settings = await import('./settings');
  presence = await import('./presence');
  playing = await import('./playing');
  capture = (await import('./localCaptureFake')).localCaptureFake;
});

beforeEach(() => {
  vi.useFakeTimers();
  scan.mockResolvedValue({ running: ['explorer.exe', 'Hades.exe'], front: null });
});

afterEach(() => {
  settings.writeSettings({ playingStatus: false, playingGames: [], customStatusText: '' });
  presence.resetPresence();
  capture.reset();
  scan.mockReset();
  windowProgram.mockReset();
  vi.useRealTimers();
});

const connect = (): void => presence.writePresence((s) => ({ ...s, status: 'connected' }));

it('scans nothing while off, or on with nothing to scan for', async () => {
  connect();
  settings.writeSettings({ playingGames: [HADES] });
  await vi.advanceTimersByTimeAsync(60_000);
  settings.writeSettings({ playingStatus: true, playingGames: [] });
  await vi.advanceTimersByTimeAsync(60_000);
  expect(scan).not.toHaveBeenCalled();
  expect(playing.readPlaying().playing).toBeNull();
});

it('names a running game from the list every 15 s while connected, and stops when the socket drops', async () => {
  settings.writeSettings({ playingStatus: true, playingGames: [HADES] });
  connect();
  await vi.advanceTimersByTimeAsync(0);
  expect(scan).toHaveBeenCalledTimes(1);
  expect(playing.readPlaying().playing).toEqual({ name: 'Hades', leads: true });
  await vi.advanceTimersByTimeAsync(15_000);
  expect(scan).toHaveBeenCalledTimes(2);

  presence.writePresence((s) => ({ ...s, status: 'reconnecting' }));
  await vi.advanceTimersByTimeAsync(60_000);
  expect(scan).toHaveBeenCalledTimes(2);
  expect(playing.readPlaying().playing).toBeNull();
});

it('gives the line back to a custom status set after the game started', async () => {
  settings.writeSettings({ playingStatus: true, playingGames: [HADES] });
  connect();
  await vi.advanceTimersByTimeAsync(0);
  settings.writeSetting('customStatusText', 'brb');
  expect(playing.readPlaying().playing).toEqual({ name: 'Hades', leads: false });
  await vi.advanceTimersByTimeAsync(15_000);
  expect(playing.readPlaying().playing).toEqual({ name: 'Hades', leads: false });
});

it("names a shared window's program, asked once, and never a shared screen", async () => {
  windowProgram.mockResolvedValue({ path: 'D:/Celeste/Celeste.exe', name: 'Celeste', system: false });
  settings.writeSettings({ playingStatus: true });
  connect();
  capture.set({ screenSource: 'window:42:0' });
  await vi.advanceTimersByTimeAsync(0);
  expect(windowProgram).toHaveBeenCalledWith('window:42:0');
  expect(playing.readPlaying().playing).toEqual({ name: 'Celeste', leads: true });

  capture.set({ screenSource: 'screen:0:0' });
  await vi.advanceTimersByTimeAsync(0);
  expect(windowProgram).toHaveBeenCalledTimes(1);
  expect(playing.readPlaying().playing).toBeNull();
  expect(scan).not.toHaveBeenCalled();
});
