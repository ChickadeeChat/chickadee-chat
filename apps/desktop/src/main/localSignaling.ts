import { createHash } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import type { TLSSocket } from 'node:tls';
import { powerSaveBlocker } from 'electron';
import { WebSocket } from 'ws';
import { startSignalingServer, type RunningSignalingServer } from '@chickadee/signaling/embed';
import { stunUrls } from './config';
import {
  MAX_HOST_ADDRESSES,
  fingerprintOf,
  hostAddressStatement,
  isPrimaryHost,
  ledgerGrants,
  ownAddressUrl,
  parseServerMessage,
  sanitizeSignalingEndpoints,
  seedOntoRecord,
  servesSpace,
  spaceSeedOf,
  withFingerprint,
  type ClientMessage,
  type PersistedSettings,
  type ServerMessage,
  type SpaceInfo,
  type SpaceSeed,
} from '@chickadee/shared';
import { signAs } from './identityLogic';
import {
  bindCandidates,
  higherHostAddresses,
  hostStatusLine,
  hostUrls,
  isOutsideAddress,
  pickGlobalIpv6,
  pickLanAddresses,
  PUBLISH_RETRY_MS,
  PUBLISH_TIMEOUT_MS,
  publishTargets,
  reachOf,
  STANDBY_CACHE_MS,
  STANDBY_PROBE_MS,
} from './localSignalingLogic';
import { createPortMapper, realTransport, type PortMapper, type PortMappingResult } from './portMapping';
import { defaultRoute, RENEW_MS, type GlobalIpv6 } from './portMappingLogic';
import { handleInvoke } from './ipcHandle';
import { getMainWindow, pushToRenderer } from './mainWindow';
import { getSettings, saveSettings } from './settings';
import { setTrayStatus } from './tray';
import type { HostReach, LocalSignalingStatus, ServedSnapshot } from '../ipc/channels';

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
type HostAddressesMessage = Extract<ClientMessage, { type: 'host-addresses' }>;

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
  return spaces.filter((space) => servesSpace(space, userId, hostTls.fp));
};
const hostSeeds = (): SpaceSeed[] => servedSpaces().map(spaceSeedOf);
/** Whether this PC is the Space's primary host: rank 0 of its ledger, else whichever PC hosts it. */
const isPrimary = (space: SpaceInfo): boolean => {
  const { userId, hostTls } = getSettings();
  return isPrimaryHost(space.ledger, !!space.hosted, userId, hostTls.fp);
};
// Served Spaces whose sticky state changed since the last flush.
const dirty = new Set<string>();
let flushScheduled: ReturnType<typeof setImmediate> | undefined;

/** What this PC's server holds of each served Space, or of those `ids` name. */
export function servedSnapshots(ids?: readonly string[]): ServedSnapshot[] {
  return servedSpaces().flatMap((space) => {
    const snap = (!ids || ids.includes(space.id)) && server?.snapshot(space.id);
    return snap ? [{ spaceId: space.id, snap }] : [];
  });
}

/** The server's word on a Space onto this PC's own record: sent to a window's renderer, since it holds the live copy and a save from here would be overwritten by its next one. */
function flushRecords(): void {
  flushScheduled = undefined;
  const batch = servedSnapshots([...dirty]);
  dirty.clear();
  if (batch.length === 0) return;
  if (getMainWindow()) {
    pushToRenderer('chickadee:served-snapshots-changed', batch);
    return;
  }
  const patches = new Map<string, Partial<SpaceInfo>>();
  for (const { spaceId, snap } of batch) {
    const space = getSettings().spaces.find((s) => s.id === spaceId)!;
    const patch = seedOntoRecord(space, snap, isPrimary(space));
    if (patch) patches.set(spaceId, patch);
  }
  if (patches.size === 0) return;
  saveSettings({ spaces: getSettings().spaces.map((space) => ({ ...space, ...patches.get(space.id) })) });
  // Main's own save skips the IPC handler that reconciles, and that reconcile drops a Space whose grant a ledger revoked.
  void reconcileHosting();
}

function onSpaceChanged(spaceId: string): void {
  dirty.add(spaceId);
  flushScheduled ??= setImmediate(flushRecords);
}

/** Marks every served Space changed and writes the records now: for the moments a window closes or loads, when no `changed` would say so. */
export function syncServedRecords(): void {
  for (const space of servedSpaces()) dirty.add(space.id);
  flushRecords();
}

// The Spaces served after the last reconcile, so one whose grant or hosting ended has its sockets dropped.
let lastServed = new Set<string>();
// The served Spaces this PC led after the last reconcile, to see which one was promoted since.
let lastPrimary = new Set<string>();
// Per Space, whether a host ranked above this PC holds it, and when that was asked.
const standbyAnswers = new Map<string, { at: number; answer: Promise<boolean> }>();

/** A non-primary host stands by while any host ranked above it says the Space exists there; the primary never does. */
function standsBy(spaceId: string): Promise<boolean> {
  const space = getSettings().spaces.find((s) => s.id === spaceId);
  if (!space || isPrimary(space)) return Promise.resolve(false);
  const held = standbyAnswers.get(spaceId);
  if (held && Date.now() - held.at < STANDBY_CACHE_MS) return held.answer;
  const urls = higherHostAddresses(space, getSettings().hostTls.fp);
  const answer = Promise.all(urls.map((url) => spaceAnswersAt(url, spaceId))).then((answers) => answers.includes(true));
  standbyAnswers.set(spaceId, { at: Date.now(), answer });
  return answer;
}

/** One request over a throwaway socket: what `read` takes from the first reply it recognizes, else `failed`; a hosted address passes only with its own certificate. */
function askOnce<T>(url: string, message: object, read: (msg: ServerMessage) => T | undefined, failed: T, ms: number): Promise<T> {
  return new Promise((resolve) => {
    const fp = fingerprintOf(url);
    let settled = false;
    let socket: WebSocket;
    const done = (result: T): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket?.terminate();
      resolve(result);
    };
    const timer = setTimeout(() => done(failed), ms);
    try {
      // A hosted certificate is self-signed: it is trusted by the fingerprint its address names, checked on the handshake below.
      socket = new WebSocket(url, fp ? { rejectUnauthorized: false } : {});
    } catch {
      done(failed);
      return;
    }
    socket.once('upgrade', (res) => {
      const der = (res.socket as TLSSocket).getPeerCertificate().raw;
      if (fp && (!der || createHash('sha256').update(der).digest('base64url') !== fp)) done(failed);
    });
    socket.once('open', () => socket.send(JSON.stringify(message)));
    socket.on('message', (data) => {
      const msg = parseServerMessage(data.toString());
      const result = msg ? read(msg) : undefined;
      if (result !== undefined) done(result);
    });
    socket.once('error', () => done(failed));
    socket.once('close', () => done(failed));
  });
}

const spaceAnswersAt = (url: string, spaceId: string): Promise<boolean> =>
  askOnce(url, { type: 'check-space', spaceId }, (msg) => (msg.type === 'space-status' && msg.spaceId === spaceId ? msg.exists : undefined), false, STANDBY_PROBE_MS);

/** True only when the server's ack accepted the addresses. */
const publishAt = (url: string, msg: HostAddressesMessage): Promise<boolean> =>
  askOnce(url, msg, (reply) => (reply.type === 'host-addresses-ack' && reply.spaceId === msg.spaceId ? reply.accepted : undefined), false, PUBLISH_TIMEOUT_MS);

// Per Space, the targets and addresses last accepted (or being sent), so an unchanged repeat is skipped.
const published = new Map<string, string>();
let retryTimer: ReturnType<typeof setTimeout> | undefined;

/** Signs and sends this PC's addresses for each Space whose ledger grants it, so a closed window still publishes them. */
async function sendHostAddresses(urls: string[]): Promise<void> {
  const { userId, identitySeed, hostTls } = getSettings();
  const list = sanitizeSignalingEndpoints(urls).slice(0, MAX_HOST_ADDRESSES);
  const granted = servedSpaces().filter((space) => ledgerGrants(space.ledger, userId, hostTls.fp));
  // A grant that comes back is published again in full.
  for (const id of published.keys()) if (!granted.some((space) => space.id === id)) published.delete(id);
  if (!server || list.length === 0) return;
  const own = withFingerprint(`wss://127.0.0.1:${server.port}`, hostTls.fp);
  let refused = false;
  await Promise.all(
    granted.map(async (space) => {
      const targets = publishTargets(space, isPrimary(space), hostTls.fp, own);
      const key = JSON.stringify([list, targets]);
      if (published.get(space.id) === key) return;
      published.set(space.id, key);
      try {
        const seq = Date.now();
        const sig = signAs(userId, identitySeed, hostAddressStatement(space.id, hostTls.fp, seq, list));
        const msg: HostAddressesMessage = { type: 'host-addresses', spaceId: space.id, userId, fp: hostTls.fp, seq, urls: list, sig };
        for (const target of targets) if (await publishAt(target, msg)) return;
      } catch {
        // falls through to the retry
      }
      if (published.get(space.id) === key) published.delete(space.id);
      refused = true;
    }),
  );
  if (refused && !retryTimer) {
    retryTimer = setTimeout(() => {
      retryTimer = undefined;
      if (server) void sendHostAddresses(currentStatus().urls);
    }, PUBLISH_RETRY_MS);
  }
}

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
    void sendHostAddresses(status.urls);
  }
  return status;
}

/** A hosted Space whose ledger lists no hosts keeps this PC's addresses as its backup list, because they change daily and members drop with the old one; one a ledger ranks hosts for is published instead (`sendHostAddresses`). */
function writeOwnFallbacks(urls: string[]): void {
  const list = sanitizeSignalingEndpoints(urls);
  if (!server || list.length === 0) return;
  for (const space of getSettings().spaces) if (space.hosted && !space.ledger?.hosts.length) server.setFallbacks(space.id, list);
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
    renewTimer = setInterval(() => renew(port, mine), RENEW_MS);
  });
}

function renew(port: number, mine: number): void {
  void (mapping?.mapped ? mapper().renew(globalIpv6()) : mapper().open(port, globalIpv6())).then((next) => {
    if (mine !== generation) return;
    mapping = next;
    refreshRoute();
    publish();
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
        backup: (spaceId) => servedSpaces().some((space) => space.id === spaceId && !isPrimary(space)),
        changed: onSpaceChanged,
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
  dirty.clear();
  clearImmediate(flushScheduled);
  flushScheduled = undefined;
  lastError = null;
  outsideJoin = false;
  lastServed = new Set();
  lastPrimary = new Set();
  standbyAnswers.clear();
  published.clear();
  clearTimeout(retryTimer);
  retryTimer = undefined;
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
      const open = opening || mapping !== null;
      if (getSettings().hostPortMapping && !open) openMapping(server.port);
      else if (!getSettings().hostPortMapping && open) await dropMapping();
    }
    return publish();
  });
}

/** After the PC wakes: the router may have forgotten the mapping, the route may differ and every host list may have lapsed, so ask again now rather than at the next timer. */
export function resumeHosting(): void {
  refreshRoute();
  if (server && !opening && mapping !== null) renew(server.port, generation);
  published.clear();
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
  handleInvoke('chickadee:served-snapshots', () => servedSnapshots());
}
