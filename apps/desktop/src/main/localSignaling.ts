import { networkInterfaces } from 'node:os';
import { powerSaveBlocker } from 'electron';
import { startSignalingServer, type RunningSignalingServer } from '@chickadee/signaling/embed';
import { stunUrls } from './config';
import {
  backupListWriter,
  ownAddressUrl,
  sanitizeSignalingEndpoints,
  spaceSeedOf,
  withFingerprint,
  type PersistedSettings,
  type SpaceSeed,
} from '@chickadee/shared';
import { createHostAnnouncer } from './hostAnnouncer';
import {
  bindCandidates,
  hostStatusLine,
  hostUrls,
  isOutsideAddress,
  pickGlobalIpv6,
  pickLanAddresses,
  reachOf,
} from './localSignalingLogic';
import { createPortMapper, realTransport, type PortMapper } from './portMapping';
import { defaultRoute, type GlobalIpv6 } from './portMappingLogic';
import { handleInvoke } from './ipcHandle';
import { pushToRenderer } from './mainWindow';
import { createServedRecords, isPrimary, servedSpaces } from './servedRecords';
import { getSettings } from './settings';
import { setTrayStatus } from './tray';
import type { HostReach, LocalSignalingStatus } from '../ipc/channels';

/**
 * Signaling is only a rendezvous: it brokers the handshake and never touches
 * media, so the in-app server is enough for a Space, PROVIDED every member can
 * reach it. It runs while any Space is marked hosted or backed up on this PC, which the
 * saved settings say, so it comes back with the app.
 */

let server: RunningSignalingServer | null = null;
let lastError: string | null = null;
let pushed = '';
let trayLine = '';

// Made on first use: the STUN list reads the environment, which a .env beside the exe fills after this module loads.
let made: PortMapper | null = null;
const mapper = (): PortMapper =>
  (made ??= createPortMapper(realTransport, stunUrls(), {
    ipv6: () => globalIpv6(),
    onChange: () => {
      refreshRoute();
      publish();
    },
  }));
// A join from a real internet address has reached this run of the server; only that proves friends get past the firewall and ISP.
let outsideJoin = false;

// One at a time: a save can ask for a restart while the last start is still binding.
let ops: Promise<unknown> = Promise.resolve();
function serialize<T>(op: () => Promise<T>): Promise<T> {
  const run = ops.then(op, op);
  ops = run.catch(() => {});
  return run;
}

const hostSeeds = (): SpaceSeed[] => servedSpaces().map(spaceSeedOf);
const records = createServedRecords({ snapshot: (spaceId) => server?.snapshot(spaceId) ?? null, reconcile: reconcileHosting });

/** Takes the served records back from a renderer that is gone, writing every served Space now. */
export function releaseServedRecords(): void {
  records.release();
}

// The Spaces served after the last reconcile, so one whose grant or hosting ended has its sockets dropped.
let lastServed = new Set<string>();
// The served Spaces this PC led after the last reconcile, to see which one was promoted since.
let lastPrimary = new Set<string>();
const announcer = createHostAnnouncer({
  served: servedSpaces,
  self: () => {
    const s = getSettings();
    return { userId: s.userId, identitySeed: s.identitySeed, fp: s.hostTls.fp };
  },
  own: () => (server ? withFingerprint(`wss://127.0.0.1:${server.port}`, getSettings().hostTls.fp) : null),
});

// A backed-up Space needs the server running for its addresses to exist.
const needsServer = (): boolean => getSettings().spaces.some((space) => space.hosted || space.backupHost);

/** Reads saved settings (a Space marked hosted or backed up here), not whether the server is running. */
export const isHosting = needsServer;

// Not hostTls: once minted at load, only Move to another PC replaces it, and that relaunches the app.
const HOSTING_SETTING_KEYS: (keyof PersistedSettings)[] = ['spaces', 'hostPort', 'hostPortMapping', 'hostAddress', 'hostOnly'];

export function touchesHosting(partial: Partial<PersistedSettings>): boolean {
  return HOSTING_SETTING_KEYS.some((key) => key in partial);
}

// The interface the default route leaves by: the LAN address friends on this network reach.
let routeAddress: string | null = null;
// Never inside the serialize queue: `route print` takes a moment and the renderer's status() waits on that queue.
function refreshRoute(): void {
  void realTransport.routePrint().then(
    (text) => {
      const next = defaultRoute(text)?.interfaceAddress ?? null;
      if (next === routeAddress) return;
      routeAddress = next;
      if (server) publish();
    },
    () => undefined,
  );
}

// Only while mapping is on: that toggle is the "reach me from the internet" switch, and a global IPv6 address is the internet.
const globalIpv6 = (): GlobalIpv6 | null => (getSettings().hostPortMapping ? pickGlobalIpv6(networkInterfaces(), routeAddress) : null);

function currentStatus(): LocalSignalingStatus {
  if (!server) return { running: false, port: null, urls: [], error: lastError, reach: 'off', ipv6: null };
  const port = server.port;
  const mapping = made?.current() ?? null;
  const outside = mapping?.mapped ? mapping.externalPort : port;
  // Only an address the router opened: most routers drop unsolicited inbound IPv6, and an entry nothing answers on holds a member's reconnect for the whole connect deadline.
  const ipv6 = mapping?.pinhole ?? null;
  return {
    running: true,
    port,
    urls: hostUrls({
      lan: pickLanAddresses(networkInterfaces()),
      port,
      mapping,
      own: ownAddressUrl(getSettings().hostAddress, outside),
      preferredLan: routeAddress,
      ipv6,
      fp: getSettings().hostTls.fp,
    }),
    error: null,
    reach: outsideJoin ? 'internet' : reachOf(true, getSettings().hostPortMapping, mapping),
    ipv6: ipv6 ? 'open' : null,
    outsideJoin,
  };
}

// Idle sleep only: a lid close or a chosen Sleep still sleeps, and the display may still turn off.
let awakeBlocker: number | undefined;
function holdAwake(on: boolean): void {
  if (on === (awakeBlocker !== undefined)) return;
  if (on) awakeBlocker = powerSaveBlocker.start('prevent-app-suspension');
  else {
    powerSaveBlocker.stop(awakeBlocker!);
    awakeBlocker = undefined;
  }
}

function publish(): LocalSignalingStatus {
  const status = currentStatus();
  holdAwake(status.running && getSettings().hostOnly);
  // Every write to a Space record lands in reconcile, so only a change is pushed.
  const text = JSON.stringify(status);
  if (text !== pushed) {
    pushed = text;
    pushToRenderer('chickadee:local-signaling-changed', status);
  }
  const line = hostStatusLine(status, servedSpaces().length);
  if (line !== trayLine) {
    trayLine = line;
    setTrayStatus(line);
  }
  if (status.running) {
    writeOwnFallbacks(status.urls);
    // Never awaited: the serialize queue must not wait on a remote server.
    announcer.announce(status.urls);
  }
  return status;
}

/** A hosted Space whose ledger lists no hosts keeps this PC's addresses as its backup list, because they change daily and members drop with the old one; one a ledger ranks hosts for is published instead (`hostAnnouncer.ts`). */
function writeOwnFallbacks(urls: string[]): void {
  const list = sanitizeSignalingEndpoints(urls);
  if (!server || list.length === 0) return;
  for (const space of getSettings().spaces) if (backupListWriter(space) === 'here') server.setFallbacks(space.id, list);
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
        serves: (spaceId) => servedSpaces().some((space) => space.id === spaceId),
        standby: announcer.standsBy,
        backup: (spaceId) => servedSpaces().some((space) => space.id === spaceId && !isPrimary(space)),
        changed: records.changed,
        joined: (address) => {
          if (outsideJoin) return;
          const mapping = made?.current();
          const own = { ipv4: mapping?.mapped ? mapping.address : null, ipv6: pickGlobalIpv6(networkInterfaces(), routeAddress)?.address ?? null };
          if (!isOutsideAddress(address, own)) return;
          outsideJoin = true;
          publish();
        },
      },
      tls: getSettings().hostTls,
    });
    // State is module-level and close() resets it: seeded before the bind completes, no socket is ever ahead of the bans, and a failed attempt's close() drops it for the next to seed again.
    running.seed(hostSeeds());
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
    refreshRoute();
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
  outsideJoin = false;
  lastServed = new Set();
  lastPrimary = new Set();
  announcer.reset();
  await made?.close();
  if (running) await running.close().catch(() => undefined);
}

/** Brings the server in line with the saved settings: running while a Space is hosted or backed up here, on the saved port. */
export function reconcileHosting(): Promise<LocalSignalingStatus> {
  return serialize(async () => {
    const wanted = needsServer();
    const port = getSettings().hostPort;
    if (server && (!wanted || (port !== 0 && port !== server.port))) await stop();
    if (wanted && !server) await start();
    if (server) {
      const spaces = servedSpaces();
      const served = new Set(spaces.map((space) => space.id));
      const primary = new Set(spaces.filter(isPrimary).map((space) => space.id));
      // A backup adopted rooms, name, banner and accent only at its first seed and refused edits since, so a promoted host re-seeds them from its record.
      for (const id of primary) if (lastServed.has(id) && !lastPrimary.has(id)) server.forget(id);
      // Adopt-if-absent, so a repeat is free; it catches a Space marked hosted while the server already ran.
      server.seed(hostSeeds());
      for (const id of lastServed) if (!served.has(id)) server.drop(id);
      lastServed = served;
      lastPrimary = primary;
      // keep() is never awaited: a search takes seconds and the renderer's status() waits on this queue.
      if (getSettings().hostPortMapping) mapper().keep(server.port);
      else await made?.close();
    }
    return publish();
  });
}

/** After the PC wakes: the router may have forgotten the mapping, the route may differ and every host list may have lapsed, so ask again now rather than at the next timer. */
export function resumeHosting(): void {
  refreshRoute();
  if (server) made?.wake();
  announcer.reset();
  void reconcileHosting();
}

/** For will-quit, which cannot await: the OS reclaims the port either way, this closes peers cleanly when there is time. */
export function stopLocalSignaling(): Promise<void> {
  return serialize(stop);
}

/**
 * Deleting a UPnP mapping is an HTTP request that will-quit cannot await, so the quit is held for it (at most 1 s).
 * The mapping is forgotten at once, which lets the quit that follows pass; the 1 h lease covers a crash.
 */
export function releaseBeforeQuit(event: { preventDefault(): void }, quit: () => void): void {
  const mapping = made?.current();
  if (!mapping?.mapped && !mapping?.pinhole) return;
  event.preventDefault();
  void Promise.race([made!.close(), new Promise((resolve) => setTimeout(resolve, 1000))]).then(quit);
}

/** What a Space hosted here would reach, asked before any hosting runs. Never inside the serialize queue: a search takes about 2 s. */
export function probeReach(): Promise<HostReach> {
  if (!getSettings().hostPortMapping) return Promise.resolve('off');
  const mapping = made?.current() ?? null;
  if (server && mapping !== null) return Promise.resolve(reachOf(true, true, mapping));
  return mapper().probe();
}

export function registerLocalSignalingIpc(): void {
  // Through the queue, so it answers after the reconcile a save just before it started.
  handleInvoke('chickadee:local-signaling-status', () => serialize(async () => currentStatus()));
  handleInvoke('chickadee:local-signaling-probe', probeReach);
  handleInvoke('chickadee:claim-served-records', () => records.claim());
}
