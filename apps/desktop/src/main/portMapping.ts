import { execFile } from 'node:child_process';
import { createSocket } from 'node:dgram';
import { request as httpRequest } from 'node:http';
import { randomBytes } from 'node:crypto';
import {
  LEASE_SECONDS,
  SSDP_ADDRESS,
  SSDP_PORT,
  SSDP_TARGETS,
  addPortMappingArgs,
  classifyIpv4,
  defaultRoute,
  deletePortMappingArgs,
  firstMappingAttempt,
  natPmpAddressRequest,
  natPmpMapRequest,
  natPmpReply,
  nextMappingAttempt,
  soapRequest,
  soapResponse,
  ssdpLocation,
  ssdpSearch,
  stunBindingRequest,
  stunHostPort,
  stunMappedAddress,
  wanService,
  type DefaultRoute,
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
  /** null on any network error or timeout. */
  http(request: { url: string; method: 'GET' | 'POST'; headers?: Record<string, string>; body?: string }): Promise<{ status: number; body: string } | null>;
  /** The first datagram back, or null. */
  udp(host: string, port: number, packet: Buffer, ms: number): Promise<Buffer | null>;
}

export type PortMappingResult = { mapped: true; externalPort: number; address: string | null } | { mapped: false };

export interface PortMapper {
  open(port: number): Promise<PortMappingResult>;
  renew(): Promise<PortMappingResult>;
  close(): Promise<void>;
}

const NAT_PMP_PORT = 5351;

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
      socket.on('message', (message) => replies.push(message.toString('utf8')));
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

  // node:http rather than fetch: routers can be picky, and this keeps header-name case as written.
  http: (req) =>
    new Promise((resolve) => {
      try {
        const url = new URL(req.url);
        const headers = { ...req.headers, ...(req.body === undefined ? {} : { 'Content-Length': String(Buffer.byteLength(req.body)) }) };
        const out = httpRequest(
          { hostname: url.hostname, port: url.port, path: url.pathname + url.search, method: req.method, headers, timeout: 3000 },
          (res) => {
            let body = '';
            res.setEncoding('utf8');
            res.on('data', (chunk: string) => (body += chunk));
            res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
            res.on('error', () => resolve(null));
          },
        );
        out.on('timeout', () => out.destroy());
        out.on('error', () => resolve(null));
        out.end(req.body);
      } catch {
        resolve(null);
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
      socket.on('message', (message) => finish(message));
      try {
        socket.send(packet, port, host);
      } catch {
        finish(null);
      }
    }),
};

type Held =
  | { kind: 'upnp'; service: WanService; port: number; externalPort: number; leaseSeconds: number; client: string }
  | { kind: 'natpmp'; gateway: string; port: number; externalPort: number };

const hostOf = (location: string): string => {
  try {
    return new URL(location).hostname;
  } catch {
    return '';
  }
};

export function createPortMapper(transport: Transport, stunUrls: readonly string[]): PortMapper {
  let held: Held | null = null;

  async function soap(service: WanService, action: string, args: Record<string, string | number>): Promise<SoapResult> {
    const req = soapRequest(service, action, args);
    const res = await transport.http({ url: req.url, method: 'POST', headers: req.headers, body: req.body });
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

  async function openUpnp(route: DefaultRoute, port: number): Promise<Held | null> {
    const replies = await transport.ssdp(route.interfaceAddress, route.gateway, 2000);
    const locations = [...new Set(replies.map(ssdpLocation).filter((l): l is string => l !== null))];
    const ordered = [
      ...locations.filter((l) => hostOf(l) === route.gateway),
      ...locations.filter((l) => hostOf(l) !== route.gateway),
    ];
    for (const location of ordered) {
      const description = await transport.http({ url: location, method: 'GET' });
      const service = description?.status === 200 ? wanService(description.body, location) : null;
      if (!service) continue;
      // A box that answers as a gateway but refuses every action (measured: 501) is skipped.
      const attempt = await addUpnp(service, port, route.interfaceAddress, firstMappingAttempt(port));
      if (attempt) {
        return { kind: 'upnp', service, port, externalPort: attempt.externalPort, leaseSeconds: attempt.leaseSeconds, client: route.interfaceAddress };
      }
    }
    return null;
  }

  async function openNatPmp(route: DefaultRoute, port: number): Promise<Held | null> {
    const reply = await natPmp(route.gateway, natPmpMapRequest(port, port, LEASE_SECONDS));
    return reply?.op === 'map' ? { kind: 'natpmp', gateway: route.gateway, port, externalPort: reply.externalPort } : null;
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
      const reply = await natPmp(mapping.gateway, natPmpAddressRequest());
      reported = reply?.op === 'address' ? reply.address : null;
    }
    const kind = reported ? classifyIpv4(reported) : 'invalid';
    if (kind === 'public') return reported;
    return kind === 'invalid' ? stunAddress() : null;
  }

  async function open(port: number): Promise<PortMappingResult> {
    held = null;
    const route = defaultRoute(await transport.routePrint());
    if (!route) return { mapped: false };
    held = (await openUpnp(route, port)) ?? (await openNatPmp(route, port));
    return held ? { mapped: true, externalPort: held.externalPort, address: await addressOf(held) } : { mapped: false };
  }

  return {
    open,

    async renew() {
      const mapping = held;
      if (!mapping) return { mapped: false };
      let renewed = false;
      if (mapping.kind === 'upnp') {
        const added = await soap(
          mapping.service,
          'AddPortMapping',
          addPortMappingArgs({ externalPort: mapping.externalPort, internalPort: mapping.port, internalClient: mapping.client, leaseSeconds: mapping.leaseSeconds }),
        );
        renewed = added.ok;
      } else {
        const reply = await natPmp(mapping.gateway, natPmpMapRequest(mapping.port, mapping.externalPort, LEASE_SECONDS));
        renewed = reply?.op === 'map';
        if (reply?.op === 'map') mapping.externalPort = reply.externalPort;
      }
      if (!renewed) return open(mapping.port);
      return { mapped: true, externalPort: mapping.externalPort, address: await addressOf(mapping) };
    },

    async close() {
      const mapping = held;
      held = null;
      if (!mapping) return;
      try {
        if (mapping.kind === 'upnp') await soap(mapping.service, 'DeletePortMapping', deletePortMappingArgs(mapping.externalPort));
        else await transport.udp(mapping.gateway, NAT_PMP_PORT, natPmpMapRequest(mapping.port, 0, 0), 1000);
      } catch {}
    },
  };
}
