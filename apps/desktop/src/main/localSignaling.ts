import { createHash } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import type { TLSSocket } from 'node:tls';
import { WebSocket } from 'ws';
import { startSignalingServer, type RunningSignalingServer } from '@chickadee/signaling/embed';
import { stunUrls } from './config';
import { fingerprintOf, ledgerGrants, ownAddressUrl, parseServerMessage, spaceSeedOf, type PersistedSettings, type SpaceSeed } from '@chickadee/shared';
import {
  bindCandidates,
  higherHostAddresses,
  hostUrls,
  isOutsideAddress,
  pickGlobalIpv6,
  pickLanAddresses,
  reachOf,
  STANDBY_CACHE_MS,
  STANDBY_PROBE_MS,
} from './localSignalingLogic';
import { createPortMapper, realTransport, type PortMapper, type PortMappingResult } from './portMapping';
import { defaultRoute, RENEW_MS, type GlobalIpv6 } from './portMappingLogic';
import { handleInvoke } from './ipcHandle';
import { pushToRenderer } from './mainWindow';
import { getSettings } from './settings';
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

// Made on first use: the STUN list reads the environment, which a .env beside the exe fills after this module loads.
let made: PortMapper | null = null;
const mapper = (): PortMapper => (made ??= createPortMapper(realTransport, stunUrls()));
// null while the router is being asked; a result from an older generation is stale and dropped.
let mapping: PortMappingResult | null = null;
let opening = false;
// A join from a real internet address has reached this run of the server; only that proves friends get past the firewall and ISP.
let outsideJoin = false;
let generation = 0;
let renewTimer: ReturnType<typeof setInterval> | undefined;

// One at a time: a save can ask for a restart while the last start is still binding.
let ops: Promise<unknown> = Promise.resolve();
function serialize<T>(op: () => Promise<T>): Promise<T> {
  const run = ops.then(op, op);
  ops = run.catch(() => {});
  return run;
}

// A Space this PC hosts, or backs up once its owner's ledger grants this PC; a backup serves only behind the standby gate.
const servedSpaces = () => {
  const { spaces, userId, hostTls } = getSettings();
  return spaces.filter((space) => space.hosted || (space.backupHost && ledgerGrants(space.ledger, userId, hostTls.fp)));
};
const hostSeeds = (): SpaceSeed[] => servedSpaces().map(spaceSeedOf);
// The Spaces served after the last reconcile, so one whose grant or hosting ended has its sockets dropped.
let lastServed = new Set<string>();
// Per Space, whether a host ranked above this PC holds it, and when that was asked.
const standbyAnswers = new Map<string, { at: number; answer: Promise<boolean> }>();

/** A backup stands by while any host ranked above it says the Space exists there; a Space this PC hosts never does. */
function standsBy(spaceId: string): Promise<boolean> {
  const space = getSettings().spaces.find((s) => s.id === spaceId);
  if (!space || space.hosted) return Promise.resolve(false);
  const held = standbyAnswers.get(spaceId);
  if (held && Date.now() - held.at < STANDBY_CACHE_MS) return held.answer;
  const urls = higherHostAddresses(space, getSettings().hostTls.fp);
  const answer = Promise.all(urls.map((url) => spaceAnswersAt(url, spaceId))).then((answers) => answers.includes(true));
  standbyAnswers.set(spaceId, { at: Date.now(), answer });
  return answer;
}

/** Whether the server at `url` says the Space exists there, over a throwaway socket; a hosted address passes only with its own certificate. */
function spaceAnswersAt(url: string, spaceId: string): Promise<boolean> {
  return new Promise((resolve) => {
    const fp = fingerprintOf(url);
    let settled = false;
    let socket: WebSocket;
    const done = (exists: boolean): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket?.terminate();
      resolve(exists);
    };
    const timer = setTimeout(() => done(false), STANDBY_PROBE_MS);
    try {
      // A hosted certificate is self-signed: it is trusted by the fingerprint its address names, checked on the handshake below.
      socket = new WebSocket(url, fp ? { rejectUnauthorized: false } : {});
    } catch {
      done(false);
      return;
    }
    socket.once('upgrade', (res) => {
      const der = (res.socket as TLSSocket).getPeerCertificate().raw;
      if (fp && (!der || createHash('sha256').update(der).digest('base64url') !== fp)) done(false);
    });
    socket.once('open', () => socket.send(JSON.stringify({ type: 'check-space', spaceId })));
    socket.on('message', (data) => {
      const msg = parseServerMessage(data.toString());
      if (msg?.type === 'space-status' && msg.spaceId === spaceId) done(msg.exists);
    });
    socket.once('error', () => done(false));
    socket.once('close', () => done(false));
  });
}
// A backed-up Space needs the server running for its addresses to exist.
const needsServer = (): boolean => getSettings().spaces.some((space) => space.hosted || space.backupHost);

/** Reads saved settings (a Space marked hosted or backed up here), not whether the server is running. */
export const isHosting = needsServer;

// Not hostTls: once minted at load, only Move to another PC replaces it, and that relaunches the app.
const HOSTING_SETTING_KEYS: (keyof PersistedSettings)[] = ['spaces', 'hostPort', 'hostPortMapping', 'hostAddress'];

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

function publish(): LocalSignalingStatus {
  const status = currentStatus();
  // Every write to a Space record lands in reconcile, so only a change is pushed.
  const text = JSON.stringify(status);
  if (text !== pushed) {
    pushed = text;
    pushToRenderer('chickadee:local-signaling-changed', status);
  }
  return status;
}

// Never inside the serialize queue: a search takes seconds and the renderer's status() waits on that queue.
function openMapping(port: number): void {
  const mine = ++generation;
  opening = true;
  void mapper().open(port, globalIpv6()).then((result) => {
    if (mine !== generation) return;
    opening = false;
    mapping = result;
    refreshRoute();
    publish();
    // Also while unmapped, asking from scratch: a router that was off, or whose UPnP was just turned on, is found without a restart.
    renewTimer = setInterval(() => {
      void (mapping?.mapped ? mapper().renew(globalIpv6()) : mapper().open(port, globalIpv6())).then((next) => {
        if (mine !== generation) return;
        mapping = next;
        refreshRoute();
        publish();
      });
    }, RENEW_MS);
  });
}

function dropMapping(): Promise<void> {
  generation++;
  opening = false;
  clearInterval(renewTimer);
  mapping = null;
  // Even with nothing mapped yet: close() is what has an open or renewal in flight delete what it adds.
  return mapper().close();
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
        standby: standsBy,
        backup: (spaceId) => servedSpaces().some((space) => space.id === spaceId && !space.hosted),
        joined: (address) => {
          if (outsideJoin) return;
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
  standbyAnswers.clear();
  await dropMapping();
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
      // Adopt-if-absent, so a repeat is free; it catches a Space marked hosted while the server already ran.
      server.seed(hostSeeds());
      const served = new Set(servedSpaces().map((space) => space.id));
      for (const id of lastServed) if (!served.has(id)) server.drop(id);
      lastServed = served;
      const open = opening || mapping !== null;
      if (getSettings().hostPortMapping && !open) openMapping(server.port);
      else if (!getSettings().hostPortMapping && open) await dropMapping();
    }
    return publish();
  });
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
  if (!mapping?.mapped && !mapping?.pinhole) return;
  event.preventDefault();
  void Promise.race([dropMapping(), new Promise((resolve) => setTimeout(resolve, 1000))]).then(quit);
}

/** What a Space hosted here would reach, asked before any hosting runs. Never inside the serialize queue: a search takes about 2 s. */
export function probeReach(): Promise<HostReach> {
  if (!getSettings().hostPortMapping) return Promise.resolve('off');
  if (server && mapping !== null) return Promise.resolve(reachOf(true, true, mapping));
  return mapper().probe();
}

export function registerLocalSignalingIpc(): void {
  // Through the queue, so it answers after the reconcile a save just before it started.
  handleInvoke('chickadee:local-signaling-status', () => serialize(async () => currentStatus()));
  handleInvoke('chickadee:local-signaling-probe', probeReach);
}
