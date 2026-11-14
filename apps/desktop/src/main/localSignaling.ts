import { networkInterfaces } from 'node:os';
import { startSignalingServer, type RunningSignalingServer } from '@chickadee/signaling/embed';
import { bindCandidates, buildLocalSignalingUrl, pickLanAddresses } from './localSignalingLogic';
import { handleInvoke } from './ipcHandle';
import { pushToRenderer } from './mainWindow';
import { getSettings } from './settings';
import type { LocalSignalingStatus } from '../ipc/channels';

/**
 * Signaling is only a rendezvous: it brokers the handshake and never touches
 * media, so the in-app server is enough for a Space, PROVIDED every member can
 * reach it. It runs while any Space is marked hosted on this PC, which the
 * saved settings say, so it comes back with the app.
 */

let server: RunningSignalingServer | null = null;
let lastError: string | null = null;
let pushed = '';

// One at a time: a save can ask for a restart while the last start is still binding.
let ops: Promise<unknown> = Promise.resolve();
function serialize<T>(op: () => Promise<T>): Promise<T> {
  const run = ops.then(op, op);
  ops = run.catch(() => {});
  return run;
}

const hostedSpaces = () => getSettings().spaces.filter((space) => space.hosted);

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
 * Binding is asynchronous and ws reports failure as an EVENT, so each attempt
 * awaits the factory's `ready` rather than assuming construction succeeded.
 * EADDRINUSE walks to the next candidate; anything else is a real failure and
 * stops the scan.
 */
async function bindFirstFreePort(candidates: number[]): Promise<RunningSignalingServer> {
  let lastFailure: Error | null = null;

  for (const port of candidates) {
    const running = startSignalingServer({
      port,
      joinSecret: '',
      allowedOrigins: [],
      hosted: {
        serves: (spaceId) => hostedSpaces().some((space) => space.id === spaceId),
        seed: hostedSpaces().map(({ id, ownerId }) => ({ id, ownerId })),
      },
    });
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

async function start(): Promise<void> {
  const saved = getSettings().hostPort;
  try {
    server = await bindFirstFreePort(bindCandidates(saved));
    lastError = null;
  } catch (err) {
    server = null;
    lastError =
      saved && (err as NodeJS.ErrnoException).code === 'EADDRINUSE'
        ? `Port ${saved} is in use`
        : (err as Error).message || 'Could not start the local server';
    console.warn('[local-signaling] start failed:', lastError);
  }
}

async function stop(): Promise<void> {
  const running = server;
  server = null;
  lastError = null;
  if (running) await running.close().catch(() => undefined);
}

/** Brings the server in line with the saved settings: running while a Space is hosted here, on the saved port. */
export function reconcileHosting(): Promise<LocalSignalingStatus> {
  return serialize(async () => {
    const wanted = hostedSpaces().length > 0;
    const port = getSettings().hostPort;
    if (server && (!wanted || (port !== 0 && port !== server.port))) await stop();
    if (wanted && !server) await start();
    const status = currentStatus();
    // Every write to a Space record lands here, so only a change is pushed.
    const text = JSON.stringify(status);
    if (text !== pushed) {
      pushed = text;
      pushToRenderer('chickadee:local-signaling-changed', status);
    }
    return status;
  });
}

/** For will-quit, which cannot await: the OS reclaims the port either way, this closes peers cleanly when there is time. */
export function stopLocalSignaling(): Promise<void> {
  return serialize(stop);
}

export function registerLocalSignalingIpc(): void {
  // Through the queue, so it answers after the reconcile a save just before it started.
  handleInvoke('chickadee:local-signaling-status', () => serialize(async () => currentStatus()));
}
