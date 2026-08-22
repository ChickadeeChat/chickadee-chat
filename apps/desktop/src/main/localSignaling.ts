import { networkInterfaces } from 'node:os';
import { ipcMain } from 'electron';
import { startSignalingServer, type RunningSignalingServer } from '@chickadee/signaling/embed';
import {
  DEFAULT_LOCAL_SIGNALING_PORT,
  buildLocalSignalingUrl,
  pickLanAddresses,
  portCandidates,
} from './localSignalingLogic';

/**
 * Host the signaling server from this machine, as a backup for when the hosted
 * one is unavailable.
 *
 * Signaling is only a rendezvous — it brokers the handshake and never touches
 * media — so a local one is enough to get a group talking again during an
 * outage, provided every member can reach it. On a LAN that is free. Over the
 * internet it needs a port forward or a tunnel, which is why the URL is
 * surfaced for the host to share rather than advertised automatically.
 */

/** What the renderer needs to render the hosting UI. */
export interface LocalSignalingStatus {
  running: boolean;
  port: number | null;
  /** Shareable ws:// URLs, best LAN candidate first. Empty when not running. */
  urls: string[];
  /** Why the last start attempt failed, or null. */
  error: string | null;
}

let server: RunningSignalingServer | null = null;
let lastError: string | null = null;

function currentStatus(): LocalSignalingStatus {
  if (!server) return { running: false, port: null, urls: [], error: lastError };
  const port = server.port;
  return {
    running: true,
    port,
    urls: pickLanAddresses(networkInterfaces()).map((address) => buildLocalSignalingUrl(address, port)),
    error: null,
  };
}

/**
 * Bind the first free port at or above `preferred`.
 *
 * Binding is asynchronous and ws reports failure as an event, so each attempt
 * awaits the factory's `ready` promise rather than assuming construction
 * succeeded. EADDRINUSE is the expected case here (a dev server, a second app
 * instance, an unrelated app on 8080), so it walks to the next port; anything
 * else is a real failure and stops the scan.
 */
async function bindFirstFreePort(preferred: number): Promise<RunningSignalingServer> {
  let lastFailure: Error | null = null;

  for (const port of portCandidates(preferred)) {
    const running = startSignalingServer({ port, joinSecret: '', allowedOrigins: [] });
    try {
      await running.ready;
      return running;
    } catch (err) {
      // Release the half-open server before trying the next port, or each
      // failed attempt would leak a WebSocketServer for the app's lifetime.
      await running.close().catch(() => undefined);
      lastFailure = err as Error;
      if ((err as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw err;
    }
  }

  throw lastFailure ?? new Error('No free port available');
}

/** Start hosting. Idempotent: returns the running server's status if already up. */
export async function startLocalSignaling(
  preferredPort = DEFAULT_LOCAL_SIGNALING_PORT,
): Promise<LocalSignalingStatus> {
  if (server) return currentStatus();
  try {
    server = await bindFirstFreePort(preferredPort);
    lastError = null;
  } catch (err) {
    server = null;
    lastError = (err as Error).message || 'Could not start the local server';
    console.warn('[local-signaling] start failed:', lastError);
  }
  return currentStatus();
}

/** Stop hosting. Safe to call when not running. */
export async function stopLocalSignaling(): Promise<LocalSignalingStatus> {
  const running = server;
  server = null;
  lastError = null;
  if (running) await running.close().catch(() => undefined);
  return currentStatus();
}

export function isLocalSignalingRunning(): boolean {
  return server !== null;
}

export function registerLocalSignalingIpc(): void {
  ipcMain.handle('chickadee:local-signaling-start', (_e, port?: number) => startLocalSignaling(port));
  ipcMain.handle('chickadee:local-signaling-stop', () => stopLocalSignaling());
  ipcMain.handle('chickadee:local-signaling-status', () => currentStatus());
}
