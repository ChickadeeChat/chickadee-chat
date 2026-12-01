import { execFile } from 'node:child_process';
import { createSocket } from 'node:dgram';
import { request as httpRequest } from 'node:http';
import { randomBytes } from 'node:crypto';
import { isIP } from 'node:net';
import {
  FIREWALL_SERVICE,
  LEASE_SECONDS,
  SSDP6_ADDRESS,
  SSDP_ADDRESS,
  SSDP_PORT,
  SSDP_TARGETS,
  addPinholeArgs,
  addPortMappingArgs,
  classifyIpv4,
  defaultRoute,
  ipv6Location,
  deletePinholeArgs,
  deletePortMappingArgs,
  firewallService,
  firstMappingAttempt,
  natPmpAddressRequest,
  natPmpMapRequest,
  natPmpReply,
  nextMappingAttempt,
  RENEW_MS,
  soapRequest,
  soapResponse,
  ssdpLocation,
  ssdpSearch,
  stunBindingRequest,
  stunHostPort,
  stunMappedAddress,
  updatePinholeArgs,
  wanService,
  type DefaultRoute,
  type GlobalIpv6,
  type MappingAttempt,
  type NatPmpReply,
  type SoapResult,
  type WanService,
} from './portMappingLogic';

export interface Transport {
  /** `route print -4` stdout, '' on failure. */
  routePrint(): Promise<string>;
  /** Every raw reply heard in `ms`. */
  ssdp(interfaceAddress: string, gateway: string, ms: number): Promise<string[]>;
  /** Every raw reply heard in `ms` to an IPv6 search for the firewall service, on the interface with this scope id. */
  ssdp6(scopeId: number, ms: number): Promise<string[]>;
  /** null on any network error or timeout. */
  http(request: {
    url: string;
    method: 'GET' | 'POST';
    headers?: Record<string, string>;
    body?: string;
    /** Sent from this local address (an IPv6 pinhole request must come from the client it opens for). */
    localAddress?: string;
  }): Promise<{ status: number; body: string } | null>;
  /** The first datagram back, or null. */
  udp(host: string, port: number, packet: Buffer, ms: number): Promise<Buffer | null>;
}

/** `pinhole`: the IPv6 address the router opened a pinhole for. */
export type PortMappingResult = ({ mapped: true; externalPort: number; address: string | null } | { mapped: false }) & { pinhole?: string };

export interface PortMapper {
  /** Opens a mapping for `port` and renews it every RENEW_MS; a repeat for the same port does nothing, another port closes first. Never inside a queue the renderer waits on: a search takes seconds. */
  keep(port: number): void;
  /** The last result nothing overtook; null while the first answer is pending, or while not keeping. */
  current(): PortMappingResult | null;
  /** Renews now (after a wake) once a result has landed; nothing while the first answer is pending or while not keeping. The interval keeps its rhythm. */
  wake(): void;
  /** Also with nothing mapped yet: it is what has an open or renewal in flight delete what it adds. */
  close(): Promise<void>;
  /** Read-only: what the router says about its address, without asking it to open anything. 'unmapped': it will not say. */
  probe(): Promise<'internet' | 'lan' | 'unmapped'>;
}

const NAT_PMP_PORT = 5351;
const MAX_SSDP_REPLIES = 32;
const MAX_LOCATIONS = 4;
const MAX_HTTP_BODY = 256 * 1024;
const HTTP_DEADLINE_MS = 3000;

/** Every method resolves, never rejects, and closes its socket. */
export const realTransport: Transport = {
  routePrint: () =>
    new Promise((resolve) => {
      execFile('route', ['print', '-4'], { windowsHide: true, timeout: 3000 }, (err, stdout) => resolve(err ? '' : stdout));
    }),

  // Bound to the default route's interface: an unbound socket gets no reply on a PC with Hyper-V adapters.
  ssdp: (interfaceAddress, gateway, ms) =>
    new Promise((resolve) => {
      const replies: string[] = [];
      const socket = createSocket('udp4');
      const timer = setTimeout(finish, ms);
      function finish(): void {
        clearTimeout(timer);
        try {
          socket.close();
        } catch {}
        resolve(replies);
      }
      socket.on('error', finish);
      socket.on('message', (message) => {
        if (replies.length < MAX_SSDP_REPLIES) replies.push(message.toString('utf8'));
      });
      try {
        socket.bind(0, interfaceAddress, () => {
          try {
            socket.setMulticastInterface(interfaceAddress);
            for (const target of SSDP_TARGETS) {
              const packet = Buffer.from(ssdpSearch(target));
              socket.send(packet, SSDP_PORT, SSDP_ADDRESS);
              socket.send(packet, SSDP_PORT, gateway);
            }
          } catch {
            finish();
          }
        });
      } catch {
        finish();
      }
    }),

  ssdp6: (scopeId, ms) =>
    new Promise((resolve) => {
      const replies: string[] = [];
      const socket = createSocket('udp6');
      const timer = setTimeout(finish, ms);
      function finish(): void {
        clearTimeout(timer);
        try {
          socket.close();
        } catch {}
        resolve(replies);
      }
      socket.on('error', finish);
      socket.on('message', (message) => {
        if (replies.length < MAX_SSDP_REPLIES) replies.push(message.toString('utf8'));
      });
      try {
        socket.bind(0, '::', () => {
          try {
            socket.setMulticastInterface(`::%${scopeId}`);
            socket.send(Buffer.from(ssdpSearch(FIREWALL_SERVICE, `[FF02::C]:${SSDP_PORT}`)), SSDP_PORT, `${SSDP6_ADDRESS}%${scopeId}`);
          } catch {
            finish();
          }
        });
      } catch {
        finish();
      }
    }),

  // node:http rather than fetch: routers can be picky, and this keeps header-name case as written.
  http: (req) =>
    new Promise((resolve) => {
      let deadline: NodeJS.Timeout | undefined;
      const done = (value: { status: number; body: string } | null): void => {
        clearTimeout(deadline);
        resolve(value);
      };
      try {
        const url = new URL(req.url);
        const headers = { ...req.headers, ...(req.body === undefined ? {} : { 'Content-Length': String(Buffer.byteLength(req.body)) }) };
        const out = httpRequest(
          {
            hostname: url.hostname.replace(/^\[|\]$/g, ''),
            port: url.port,
            path: url.pathname + url.search,
            method: req.method,
            headers,
            localAddress: req.localAddress,
            timeout: 3000,
          },
          (res) => {
            const chunks: Buffer[] = [];
            let size = 0;
            res.on('data', (chunk: Buffer) => {
              size += chunk.length;
              if (size > MAX_HTTP_BODY) {
                done(null);
                out.destroy();
              } else chunks.push(chunk);
            });
            res.on('end', () => done({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }));
            res.on('error', () => done(null));
          },
        );
        deadline = setTimeout(() => {
          done(null);
          out.destroy();
        }, HTTP_DEADLINE_MS);
        out.on('timeout', () => out.destroy());
        out.on('error', () => done(null));
        out.end(req.body);
      } catch {
        done(null);
      }
    }),

  udp: (host, port, packet, ms) =>
    new Promise((resolve) => {
      const socket = createSocket('udp4');
      const timer = setTimeout(() => finish(null), ms);
      function finish(reply: Buffer | null): void {
        clearTimeout(timer);
        try {
          socket.close();
        } catch {}
        resolve(reply);
      }
      socket.on('error', () => finish(null));
      socket.on('message', (message, from) => {
        if (from.port === port && (!isIP(host) || from.address === host)) finish(message);
      });
      try {
        socket.send(packet, port, host);
      } catch {
        finish(null);
      }
    }),
};

type Held =
  | { kind: 'upnp'; service: WanService; port: number; externalPort: number; leaseSeconds: number; route: DefaultRoute }
  | { kind: 'natpmp'; port: number; externalPort: number; route: DefaultRoute };

/** Held apart from the IPv4 mapping: IGD2 authorizes a pinhole by the request's source address, so it goes over IPv6, from the client's own address. */
interface Pinhole {
  service: WanService;
  id: string;
  address: string;
  port: number;
  host?: string;
}

const hostOf = (location: string): string => {
  try {
    return new URL(location).hostname;
  } catch {
    return '';
  }
};

/** `ipv6` is read at each open and renewal: the address to open an inbound pinhole for, null for none. `onChange` follows each result that lands. */
export function createPortMapper(transport: Transport, stunUrls: readonly string[], hooks: { ipv6: () => GlobalIpv6 | null; onChange: () => void }): PortMapper {
  let held: Held | null = null;
  let pinhole: Pinhole | null = null;
  let gateway: string | null = null;
  let epoch = 0;
  let keptPort: number | null = null;
  let result: PortMappingResult | null = null;
  let timer: ReturnType<typeof setInterval> | undefined;

  type Send = Transport['http'];
  const direct: Send = (request) => transport.http(request);

  // A measured router silently drops requests whose Host is an IPv6 literal and answers when it is its IPv4 address, so an unanswered request is retried once that way and the Host is kept.
  function fromAddress(address: string, device: { host?: string }): Send {
    const send = (request: Parameters<Send>[0], host?: string) =>
      transport.http({ ...request, localAddress: address, headers: { ...request.headers, ...(host ? { Host: host } : {}) } });
    return async (request) => {
      const first = await send(request, device.host);
      if (first || device.host || !gateway) return first;
      const host = `${gateway}:${new URL(request.url).port}`;
      const retry = await send(request, host);
      if (retry) device.host = host;
      return retry;
    };
  }

  async function soap(service: WanService, action: string, args: Record<string, string | number>, send: Send = direct): Promise<SoapResult> {
    const req = soapRequest(service, action, args);
    const res = await send({ url: req.url, method: 'POST', headers: req.headers, body: req.body });
    return res ? soapResponse(res.status, res.body) : { ok: false, code: 0 };
  }

  async function natPmp(gateway: string, packet: Buffer): Promise<NatPmpReply | null> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const reply = await transport.udp(gateway, NAT_PMP_PORT, packet, 1000);
      const parsed = reply && natPmpReply(reply);
      if (parsed) return parsed;
    }
    return null;
  }

  async function addUpnp(service: WanService, port: number, client: string, first: MappingAttempt): Promise<MappingAttempt | null> {
    for (let attempt: MappingAttempt | null = first; attempt; ) {
      const added = await soap(
        service,
        'AddPortMapping',
        addPortMappingArgs({ externalPort: attempt.externalPort, internalPort: port, internalClient: client, leaseSeconds: attempt.leaseSeconds }),
      );
      if (added.ok) return attempt;
      attempt = nextMappingAttempt(attempt, added.code);
    }
    return null;
  }

  async function* wanServices(route: DefaultRoute): AsyncGenerator<WanService> {
    const replies = await transport.ssdp(route.interfaceAddress, route.gateway, 2000);
    const locations = [...new Set(replies.map((reply) => ssdpLocation(reply)).filter((l): l is string => l !== null && hostOf(l) === route.gateway))];
    for (const location of locations.slice(0, MAX_LOCATIONS)) {
      const description = await transport.http({ url: location, method: 'GET' });
      const service = description?.status === 200 ? wanService(description.body, location) : null;
      if (service) yield service;
    }
  }

  async function openUpnp(route: DefaultRoute, port: number): Promise<Held | null> {
    for await (const service of wanServices(route)) {
      const attempt = await addUpnp(service, port, route.interfaceAddress, firstMappingAttempt(port));
      if (attempt) {
        return { kind: 'upnp', service, port, externalPort: attempt.externalPort, leaseSeconds: attempt.leaseSeconds, route };
      }
    }
    return null;
  }

  async function openNatPmp(route: DefaultRoute, port: number): Promise<Held | null> {
    const reply = await natPmp(route.gateway, natPmpMapRequest(port, port, LEASE_SECONDS));
    return reply?.op === 'map' ? { kind: 'natpmp', port, externalPort: reply.externalPort, route } : null;
  }

  async function stunAddress(): Promise<string | null> {
    for (const url of stunUrls) {
      const target = stunHostPort(url);
      if (!target) continue;
      const id = randomBytes(12);
      const reply = await transport.udp(target.host, target.port, stunBindingRequest(id), 1500);
      const address = reply && stunMappedAddress(reply, id);
      if (address && classifyIpv4(address) === 'public') return address;
    }
    return null;
  }

  // The router's own answer wins; one that is not public means another NAT sits in front, so STUN would name the wrong address.
  async function addressOf(mapping: Held): Promise<string | null> {
    let reported: string | null = null;
    if (mapping.kind === 'upnp') {
      const answer = await soap(mapping.service, 'GetExternalIPAddress', {});
      reported = answer.ok ? (answer.values.NewExternalIPAddress ?? null) : null;
    } else {
      const reply = await natPmp(mapping.route.gateway, natPmpAddressRequest());
      reported = reply?.op === 'address' ? reply.address : null;
    }
    const kind = reported ? classifyIpv4(reported) : 'invalid';
    if (kind === 'public') return reported;
    return kind === 'invalid' ? stunAddress() : null;
  }

  async function addPinhole({ address, scopeId }: GlobalIpv6, port: number): Promise<Pinhole | null> {
    const replies = await transport.ssdp6(scopeId, 2000);
    const locations = [...new Set(replies.map((reply) => ssdpLocation(reply, [FIREWALL_SERVICE])).filter((l): l is string => l !== null && ipv6Location(l)))];
    for (const location of locations.slice(0, MAX_LOCATIONS)) {
      const device: { host?: string } = {};
      const send = fromAddress(address, device);
      const description = await send({ url: location, method: 'GET' });
      const service = description?.status === 200 ? firewallService(description.body, location) : null;
      if (!service) continue;
      const added = await soap(service, 'AddPinhole', addPinholeArgs({ client: address, port, leaseSeconds: LEASE_SECONDS }), send);
      const id = added.ok ? added.values.UniqueID : undefined;
      if (id) return { ...device, service, id, address, port };
    }
    return null;
  }

  const via = (hole: Pinhole): Send => fromAddress(hole.address, hole);

  const unpin = async (hole: Pinhole): Promise<void> => {
    await soap(hole.service, 'DeletePinhole', deletePinholeArgs(hole.id), via(hole));
  };

  async function unmap(mapping: Held): Promise<void> {
    if (mapping.kind === 'upnp') await soap(mapping.service, 'DeletePortMapping', deletePortMappingArgs(mapping.externalPort));
    else await transport.udp(mapping.route.gateway, NAT_PMP_PORT, natPmpMapRequest(mapping.port, 0, 0), 1000);
  }

  // The pinhole that should be current: the held one when updated, else a fresh one (or none).
  async function syncPinhole(ipv6: GlobalIpv6 | null, port: number): Promise<Pinhole | null> {
    const current = pinhole;
    if (current) {
      if (ipv6?.address === current.address && port === current.port) {
        if ((await soap(current.service, 'UpdatePinhole', updatePinholeArgs(current.id, LEASE_SECONDS), via(current))).ok) return current;
      }
      if (pinhole === current) pinhole = null;
      await unpin(current);
    }
    return ipv6 && ipv6.scopeId > 0 ? addPinhole(ipv6, port) : null;
  }

  const withPinhole = (result: PortMappingResult): PortMappingResult => (pinhole ? { ...result, pinhole: pinhole.address } : result);

  async function openMapping(route: DefaultRoute | null, port: number): Promise<{ mapping: Held; address: string | null } | null> {
    if (!route) return null;
    const mapping = (await openUpnp(route, port)) ?? (await openNatPmp(route, port));
    return mapping ? { mapping, address: await addressOf(mapping) } : null;
  }

  async function open(port: number, ipv6: GlobalIpv6 | null): Promise<PortMappingResult> {
    const mine = epoch;
    const route = defaultRoute(await transport.routePrint());
    gateway = route?.gateway ?? gateway;
    const [opened, hole] = await Promise.all([openMapping(route, port), syncPinhole(ipv6, port)]);
    if (mine !== epoch) {
      await Promise.allSettled([opened && unmap(opened.mapping), hole && unpin(hole)]);
      return { mapped: false };
    }
    held = opened?.mapping ?? null;
    pinhole = hole;
    return withPinhole(opened ? { mapped: true, externalPort: opened.mapping.externalPort, address: opened.address } : { mapped: false });
  }

  const reachOfAddress = (address: string): 'internet' | 'lan' | null => {
    const kind = classifyIpv4(address);
    return kind === 'public' ? 'internet' : kind === 'invalid' ? null : 'lan';
  };

  async function probe(): Promise<'internet' | 'lan' | 'unmapped'> {
    const route = defaultRoute(await transport.routePrint());
    if (!route) return 'unmapped';
    for await (const service of wanServices(route)) {
      const answer = await soap(service, 'GetExternalIPAddress', {});
      const reach = answer.ok && answer.values.NewExternalIPAddress ? reachOfAddress(answer.values.NewExternalIPAddress) : null;
      if (reach) return reach;
    }
    const reply = await natPmp(route.gateway, natPmpAddressRequest());
    return (reply?.op === 'address' && reachOfAddress(reply.address)) || 'unmapped';
  }

  async function renew(ipv6: GlobalIpv6 | null): Promise<PortMappingResult> {
    const mine = epoch;
    const mapping = held;
    if (!mapping) return withPinhole({ mapped: false });
    const route = defaultRoute(await transport.routePrint());
    if (!route || route.interfaceAddress !== mapping.route.interfaceAddress || route.gateway !== mapping.route.gateway) {
      if (held === mapping) held = null;
      await unmap(mapping);
      return mine === epoch ? open(mapping.port, ipv6) : { mapped: false };
    }
    let renewed = false;
    if (mapping.kind === 'upnp') {
      const added = await soap(
        mapping.service,
        'AddPortMapping',
        addPortMappingArgs({ externalPort: mapping.externalPort, internalPort: mapping.port, internalClient: mapping.route.interfaceAddress, leaseSeconds: mapping.leaseSeconds }),
      );
      renewed = added.ok;
    } else {
      const reply = await natPmp(mapping.route.gateway, natPmpMapRequest(mapping.port, mapping.externalPort, LEASE_SECONDS));
      renewed = reply?.op === 'map';
      if (reply?.op === 'map') mapping.externalPort = reply.externalPort;
    }
    if (mine !== epoch) {
      await unmap(mapping);
      return { mapped: false };
    }
    if (!renewed) return open(mapping.port, ipv6);
    const [address, hole] = await Promise.all([addressOf(mapping), syncPinhole(ipv6, mapping.port)]);
    if (mine !== epoch) {
      await Promise.allSettled([unmap(mapping), hole && unpin(hole)]);
      return { mapped: false };
    }
    pinhole = hole;
    return withPinhole({ mapped: true, externalPort: mapping.externalPort, address });
  }

  function landed(mine: number, next: PortMappingResult): void {
    if (mine !== epoch) return;
    result = next;
    hooks.onChange();
  }

  function tick(): void {
    const mine = epoch;
    void (result?.mapped ? renew(hooks.ipv6()) : open(keptPort!, hooks.ipv6())).then((next) => landed(mine, next));
  }

  async function close(): Promise<void> {
    epoch++;
    clearInterval(timer);
    timer = undefined;
    keptPort = null;
    result = null;
    const mapping = held;
    const hole = pinhole;
    held = null;
    pinhole = null;
    // Concurrent: the quit waits at most 1 s.
    await Promise.allSettled([hole && unpin(hole), mapping && unmap(mapping)]);
  }

  return {
    probe,
    close,
    current: () => result,

    keep(port) {
      if (keptPort === port) return;
      if (keptPort !== null) void close();
      keptPort = port;
      result = null;
      const mine = epoch;
      void open(port, hooks.ipv6()).then((first) => {
        if (mine !== epoch) return;
        landed(mine, first);
        // Also while unmapped, asking from scratch: a router that was off, or whose UPnP was just turned on, is found without a restart.
        timer = setInterval(tick, RENEW_MS);
      });
    },

    wake() {
      if (result !== null) tick();
    },
  };
}
