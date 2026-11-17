import { createSocket } from 'node:dgram';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FIREWALL_SERVICE, natPmpMapRequest } from './portMappingLogic';
import { createPortMapper, realTransport, type Transport } from './portMapping';

const fixture = (name: string): string =>
  readFileSync(join(__dirname, 'portMapping', 'fixtures', name), 'utf8');
const wire = (name: string): string => fixture(name).replace(/\n/g, '\r\n');

const GATEWAY_REPLY = wire('ssdp-gateway.txt');
const OTHER_REPLY = wire('ssdp-other.txt');
const GATEWAY_CONTROL = 'http://192.168.2.254:60000/abcd1234/upnp/control/WANIPConn1';
const OTHER_CONTROL = 'http://192.168.2.8:60000/abcd1234/upnp/control/WANIPConn1';
const V6_LOCATION = 'http://[2001:db8::1]:60000/abcd1234/gatedesc.xml';
const V6_CONTROL = 'http://[2001:db8::1]:60000/abcd1234/upnp/control/WANIPv6FwCtrl1';
const V6_OTHER_LOCATION = 'http://[2001:db8::2]:60000/abcd1234/gatedesc1.xml';
const V6_OTHER_CONTROL = 'http://[2001:db8::2]:60000/abcd1234/upnp/control/WANIPv6FwCtrl1';
const v6Reply = (location: string): string =>
  GATEWAY_REPLY.replace(/^LOCATION: .*$/m, `LOCATION: ${location}`).replace(/^ST: .*$/m, `ST: ${FIREWALL_SERVICE}`);
const PORT = 28_080;
const V6 = '2001:db8::5';
const ME = { address: V6, scopeId: 10 };
const PINHOLE_REPLY = '<u:AddPinholeResponse xmlns:u="x"><UniqueID>7</UniqueID></u:AddPinholeResponse>';

type Reply = { status: number; body: string };
const ok = (body = '<u:Response xmlns:u="x"></u:Response>'): Reply => ({ status: 200, body });
const fault = (code: number): Reply => ({ status: 500, body: fixture('fault-501.xml').replace('501', String(code)) });
const externalIp = (address: string): Reply => ok(fixture('external-ip-ok.xml').replace('203.0.113.7', address));

interface Soap {
  url: string;
  action: string;
  args: Record<string, string>;
  localAddress?: string;
  host?: string;
}

function makeNet(
  over: {
    route?: string;
    ssdp?: string[];
    ssdp6?: string[];
    /** A request sent from an IPv6 address without a Host header gets no answer, like the measured router. */
    needsHost?: boolean;
    /** null: no answer at all. */
    soap?: (call: Soap) => Reply | null | undefined;
    udp?: (host: string, port: number, packet: Buffer) => Buffer | null;
  } = {},
) {
  const calls = { route: 0, ssdp: 0, ssdp6: [] as number[], http: [] as { url: string; localAddress?: string; host?: string }[], gets: [] as string[], soaps: [] as Soap[], udp: [] as { host: string; port: number; packet: Buffer }[] };
  const transport: Transport = {
    routePrint: async () => {
      calls.route++;
      return over.route ?? fixture('route-print.txt');
    },
    ssdp: async () => {
      calls.ssdp++;
      return over.ssdp ?? [GATEWAY_REPLY];
    },
    ssdp6: async (scopeId) => {
      calls.ssdp6.push(scopeId);
      return over.ssdp6 ?? [];
    },
    http: async (request) => {
      const host = request.headers?.Host;
      calls.http.push({ url: request.url, localAddress: request.localAddress, host });
      if (over.needsHost && request.localAddress && !host) return null;
      if (request.method === 'GET') {
        calls.gets.push(request.url);
        return request.url.endsWith('gatedesc1.xml')
          ? { status: 200, body: fixture('description-other.xml') }
          : { status: 200, body: fixture('description-gateway.xml') };
      }
      const action = /#(\w+)"/.exec(request.headers?.SOAPAction ?? '')![1];
      const args = Object.fromEntries([...(request.body ?? '').matchAll(/<([A-Za-z]\w*)>([^<]*)<\/\1>/g)].map((m) => [m[1], m[2]]));
      const call = { url: request.url, action, args, localAddress: request.localAddress, host };
      calls.soaps.push(call);
      const answer = over.soap?.(call);
      if (answer === null) return null;
      return answer ?? (action === 'GetExternalIPAddress' ? externalIp('203.0.113.7') : action === 'AddPinhole' ? ok(PINHOLE_REPLY) : ok());
    },
    udp: async (host, port, packet) => {
      calls.udp.push({ host, port, packet });
      return over.udp?.(host, port, packet) ?? null;
    },
  };
  return { calls, transport };
}

const adds = (calls: ReturnType<typeof makeNet>['calls']): Soap[] => calls.soaps.filter((s) => s.action === 'AddPortMapping');

function stunReply(request: Buffer): Buffer {
  const head = Buffer.alloc(20);
  head.writeUInt16BE(0x0101, 0);
  head.writeUInt16BE(12, 2);
  head.writeUInt32BE(0x2112a442, 4);
  request.copy(head, 8, 8, 20);
  return Buffer.concat([head, Buffer.from([0x00, 0x20, 0x00, 0x08, 0x00, 0x01, 0x12, 0x34, 203 ^ 0x21, 0 ^ 0x12, 113 ^ 0xa4, 7 ^ 0x42])]);
}

function natPmpReply(packet: Buffer, externalPort = PORT): Buffer {
  if (packet.length === 2) {
    const reply = Buffer.alloc(12);
    reply.writeUInt8(128, 1);
    Buffer.from([203, 0, 113, 7]).copy(reply, 8);
    return reply;
  }
  const reply = Buffer.alloc(16);
  reply.writeUInt8(130, 1);
  reply.writeUInt16BE(packet.readUInt16BE(4), 8);
  reply.writeUInt16BE(externalPort, 10);
  reply.writeUInt32BE(3600, 12);
  return reply;
}

describe('open: UPnP', () => {
  it('asks only the gateway, whatever else answered', async () => {
    const { calls, transport } = makeNet({ ssdp: [OTHER_REPLY, GATEWAY_REPLY] });
    const result = await createPortMapper(transport, []).open(PORT, null);
    expect(result).toEqual({ mapped: true, externalPort: PORT, address: '203.0.113.7' });
    expect(calls.gets).toEqual(['http://192.168.2.254:60000/abcd1234/gatedesc.xml']);
    expect(adds(calls)[0]).toMatchObject({
      url: GATEWAY_CONTROL,
      args: { NewExternalPort: String(PORT), NewInternalPort: String(PORT), NewInternalClient: '192.168.2.5' },
    });
  });

  it('never maps through a device that is not the gateway', async () => {
    const { calls, transport } = makeNet({
      ssdp: [GATEWAY_REPLY, OTHER_REPLY],
      soap: (call) => (call.url === GATEWAY_CONTROL ? fault(501) : undefined),
    });
    const result = await createPortMapper(transport, []).open(PORT, null);
    expect(result).toEqual({ mapped: false });
    expect(calls.soaps.some((s) => s.url === OTHER_CONTROL)).toBe(false);
  });

  it('maps on the next port after a 718 and reports that external port', async () => {
    const { transport } = makeNet({ soap: (c) => (c.action === 'AddPortMapping' && c.args.NewExternalPort === String(PORT) ? fault(718) : undefined) });
    expect(await createPortMapper(transport, []).open(PORT, null)).toEqual({ mapped: true, externalPort: PORT + 1, address: '203.0.113.7' });
  });

  it('retries a 725 with a permanent lease, and a renew keeps it', async () => {
    const { calls, transport } = makeNet({ soap: (c) => (c.action === 'AddPortMapping' && c.args.NewLeaseDuration !== '0' ? fault(725) : undefined) });
    const mapper = createPortMapper(transport, []);
    await mapper.open(PORT, null);
    await mapper.renew(null);
    expect(adds(calls).map((s) => s.args.NewLeaseDuration)).toEqual(['3600', '0', '0']);
  });
});

describe('open: the address', () => {
  it.each([
    ['private', '192.168.1.2'],
    ['shared', '100.64.0.9'],
  ])('is null for a %s router address, and STUN is never asked', async (_kind, address) => {
    const { calls, transport } = makeNet({
      soap: (c) => (c.action === 'GetExternalIPAddress' ? externalIp(address) : undefined),
      udp: (_h, _p, packet) => stunReply(packet),
    });
    expect(await createPortMapper(transport, ['stun:a.example:3478']).open(PORT, null)).toEqual({ mapped: true, externalPort: PORT, address: null });
    expect(calls.udp).toEqual([]);
  });

  it('falls back to STUN, in order, when the router refuses the address call', async () => {
    const { calls, transport } = makeNet({
      soap: (c) => (c.action === 'GetExternalIPAddress' ? fault(501) : undefined),
      udp: (host, _p, packet) => (host === 'b.example' ? stunReply(packet) : null),
    });
    const result = await createPortMapper(transport, ['stun:a.example:3478', 'turn:skip.example', 'stun:b.example']).open(PORT, null);
    expect(result).toEqual({ mapped: true, externalPort: PORT, address: '203.0.113.7' });
    expect(calls.udp.map((u) => [u.host, u.port])).toEqual([['a.example', 3478], ['b.example', 3478]]);
  });

  it('is null when the router and every STUN server fail', async () => {
    const { transport } = makeNet({ soap: (c) => (c.action === 'GetExternalIPAddress' ? fault(501) : undefined) });
    expect(await createPortMapper(transport, ['stun:a.example']).open(PORT, null)).toEqual({ mapped: true, externalPort: PORT, address: null });
  });

  it('is not taken on the word of a device that is not the gateway', async () => {
    const { transport } = makeNet({
      ssdp: [OTHER_REPLY],
      soap: (c) => (c.action === 'GetExternalIPAddress' ? externalIp('198.51.100.66') : undefined),
      udp: (_h, _p, packet) => stunReply(packet),
    });
    const result = await createPortMapper(transport, ['stun:a.example']).open(PORT, null);
    expect(result).not.toMatchObject({ address: '198.51.100.66' });
  });
});

describe('open: NAT-PMP and failure', () => {
  it('falls back to NAT-PMP when no device answers SSDP, asking twice', async () => {
    let maps = 0;
    const { calls, transport } = makeNet({
      ssdp: [],
      udp: (_h, _p, packet) => (packet.length === 12 && maps++ === 0 ? null : natPmpReply(packet, PORT + 5)),
    });
    expect(await createPortMapper(transport, []).open(PORT, null)).toEqual({ mapped: true, externalPort: PORT + 5, address: '203.0.113.7' });
    expect(calls.udp[0]).toMatchObject({ host: '192.168.2.254', port: 5351 });
    expect(calls.udp.filter((u) => u.packet.length === 12)).toHaveLength(2);
  });

  it('is not mapped when nothing answers', async () => {
    const { transport } = makeNet({ ssdp: [] });
    expect(await createPortMapper(transport, ['stun:a.example']).open(PORT, null)).toEqual({ mapped: false });
  });

  it('is not mapped, and the network is untouched, without a default route', async () => {
    const { calls, transport } = makeNet({ route: '' });
    expect(await createPortMapper(transport, []).open(PORT, null)).toEqual({ mapped: false });
    expect(calls).toMatchObject({ ssdp: 0, gets: [], soaps: [], udp: [] });
  });
});

describe('close', () => {
  it('deletes the GRANTED external port over UPnP', async () => {
    const { calls, transport } = makeNet({ soap: (c) => (c.action === 'AddPortMapping' && c.args.NewExternalPort === String(PORT) ? fault(718) : undefined) });
    const mapper = createPortMapper(transport, []);
    await mapper.open(PORT, null);
    await mapper.close();
    expect(calls.soaps.at(-1)).toMatchObject({ action: 'DeletePortMapping', url: GATEWAY_CONTROL, args: { NewExternalPort: String(PORT + 1), NewProtocol: 'TCP' } });
    const before = calls.soaps.length;
    await mapper.close();
    expect(calls.soaps).toHaveLength(before);
  });

  it('sends a lifetime-0 request over NAT-PMP', async () => {
    const { calls, transport } = makeNet({ ssdp: [], udp: (_h, _p, packet) => natPmpReply(packet, PORT + 5) });
    const mapper = createPortMapper(transport, []);
    await mapper.open(PORT, null);
    calls.udp.length = 0;
    await mapper.close();
    expect(calls.udp).toHaveLength(1);
    expect(calls.udp[0]!.packet.equals(natPmpMapRequest(PORT, 0, 0))).toBe(true);
  });

  it('does nothing when nothing is open', async () => {
    const { calls, transport } = makeNet();
    await createPortMapper(transport, []).close();
    expect(calls).toMatchObject({ route: 0, ssdp: 0, soaps: [], udp: [] });
  });

  it('still deletes the mapping when the pinhole delete never answers', async () => {
    const { calls, transport } = makeNet({ ssdp6: [v6Reply(V6_LOCATION)] });
    const hung: Transport = {
      ...transport,
      http: (request) => (request.body?.includes('DeletePinhole') ? new Promise(() => {}) : transport.http(request)),
    };
    const mapper = createPortMapper(hung, []);
    await mapper.open(PORT, ME);
    void mapper.close();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls.soaps.map((s) => s.action)).toContain('DeletePortMapping');
  });

  it('adds no pinhole back when it lands during a renewal', async () => {
    const { calls, transport } = makeNet({ ssdp6: [v6Reply(V6_LOCATION)] });
    let release = (): void => {};
    let hold = false;
    const gated: Transport = {
      ...transport,
      http: async (request) => {
        if (hold && request.body?.includes('AddPortMapping')) await new Promise<void>((resolve) => (release = resolve));
        return transport.http(request);
      },
    };
    const mapper = createPortMapper(gated, []);
    await mapper.open(PORT, ME);
    hold = true;
    const renewal = mapper.renew(ME);
    await mapper.close();
    release();
    await renewal;
    expect(calls.soaps.filter((s) => /Pinhole$/.test(s.action)).map((s) => s.action)).toEqual(['AddPinhole', 'DeletePinhole']);
    // The mapping the renewal re-added after close() is deleted again.
    expect(calls.soaps.filter((s) => /PortMapping$/.test(s.action)).map((s) => s.action)).toEqual(['AddPortMapping', 'DeletePortMapping', 'AddPortMapping', 'DeletePortMapping']);
  });

  it('deletes what an open overtaken by close() added, and keeps the next open', async () => {
    const { calls, transport } = makeNet();
    let release = (): void => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const gated: Transport = {
      ...transport,
      http: async (request) => {
        if (request.body?.includes('AddPortMapping') && request.body.includes(`<NewExternalPort>${PORT}<`)) await gate;
        return transport.http(request);
      },
    };
    const mapper = createPortMapper(gated, []);
    const first = mapper.open(PORT, null);
    await mapper.close();
    expect(await mapper.open(PORT + 1, null)).toMatchObject({ mapped: true, externalPort: PORT + 1 });
    release();
    expect(await first).toEqual({ mapped: false });
    const deletes = (): string[] => calls.soaps.filter((s) => s.action === 'DeletePortMapping').map((s) => s.args.NewExternalPort);
    expect(deletes()).toEqual([String(PORT)]);
    await mapper.close();
    expect(deletes()).toEqual([String(PORT), String(PORT + 1)]);
  });

  it('deletes the pinhole an open overtaken by close() added', async () => {
    const { calls, transport } = makeNet({ ssdp: [], ssdp6: [v6Reply(V6_LOCATION)] });
    let release = (): void => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const gated: Transport = {
      ...transport,
      http: async (request) => {
        if (request.body?.includes('AddPinhole')) await gate;
        return transport.http(request);
      },
    };
    const mapper = createPortMapper(gated, []);
    const first = mapper.open(PORT, ME);
    await mapper.close();
    release();
    expect(await first).toEqual({ mapped: false });
    expect(calls.soaps.filter((s) => /Pinhole$/.test(s.action)).map((s) => s.action)).toEqual(['AddPinhole', 'DeletePinhole']);
  });
});

describe('renew', () => {
  it('re-adds the same external port and reads the address again', async () => {
    let ip = '203.0.113.7';
    const { calls, transport } = makeNet({
      soap: (c) => {
        if (c.action === 'GetExternalIPAddress') return externalIp(ip);
        return c.action === 'AddPortMapping' && c.args.NewExternalPort === String(PORT) ? fault(718) : undefined;
      },
    });
    const mapper = createPortMapper(transport, []);
    await mapper.open(PORT, null);
    ip = '203.0.113.9';
    expect(await mapper.renew(null)).toEqual({ mapped: true, externalPort: PORT + 1, address: '203.0.113.9' });
    expect(adds(calls).at(-1)!.args.NewExternalPort).toBe(String(PORT + 1));
    expect(calls.ssdp).toBe(1);
  });

  it('opens from scratch when the re-add fails', async () => {
    let added = 0;
    const { calls, transport } = makeNet({ soap: (c) => (c.action === 'AddPortMapping' && ++added === 2 ? fault(501) : undefined) });
    const mapper = createPortMapper(transport, []);
    await mapper.open(PORT, null);
    expect(await mapper.renew(null)).toEqual({ mapped: true, externalPort: PORT, address: '203.0.113.7' });
    expect(calls.ssdp).toBe(2);
  });

  it('is not mapped with nothing open', async () => {
    const { transport } = makeNet();
    expect(await createPortMapper(transport, []).renew(null)).toEqual({ mapped: false });
  });

  it("forwards to this PC's current address after its LAN address changed", async () => {
    let route = fixture('route-print.txt');
    const { calls, transport } = makeNet();
    const mapper = createPortMapper({ ...transport, routePrint: async () => route }, []);
    await mapper.open(PORT, null);
    route = route.split('192.168.2.5').join('192.168.2.9');
    await mapper.renew(null);
    expect(adds(calls).at(-1)!.args.NewInternalClient).toBe('192.168.2.9');
  });

  it('opens afresh, deleting the old mapping, when the gateway changed', async () => {
    let route = fixture('route-print.txt');
    const { calls, transport } = makeNet();
    const mapper = createPortMapper({ ...transport, routePrint: async () => route }, []);
    await mapper.open(PORT, null);
    route = route.split('192.168.2.254').join('192.168.2.1');
    expect(await mapper.renew(null)).toEqual({ mapped: false });
    expect(calls.soaps.map((s) => s.action).filter((a) => /PortMapping$/.test(a))).toEqual(['AddPortMapping', 'DeletePortMapping']);
    expect(calls.ssdp).toBe(2);
  });
});

describe('realTransport', () => {
  it('gives up at the total deadline on a reply that trickles', async () => {
    const server = createServer((_req, res) => {
      res.writeHead(200);
      const tick = setInterval(() => res.write('x'), 500);
      res.on('close', () => clearInterval(tick));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      expect(await realTransport.http({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/gatedesc.xml`, method: 'GET' })).toBeNull();
    } finally {
      server.closeAllConnections();
      server.close();
    }
  }, 10_000);

  it('does not buffer a reply of any size from a device on the LAN', async () => {
    const server = createServer((_req, res) => res.end('x'.repeat(8 * 1024 * 1024)));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const reply = await realTransport.http({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/gatedesc.xml`, method: 'GET' });
      expect(reply?.body.length ?? 0).toBeLessThanOrEqual(1024 * 1024);
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });

  it('ignores a datagram from anyone but the host it asked', async () => {
    const gateway = createSocket('udp4');
    const other = createSocket('udp4');
    await Promise.all([gateway, other].map((socket) => new Promise<void>((resolve) => socket.bind(0, '127.0.0.1', resolve))));
    gateway.on('message', (_message, from) => other.send(Buffer.from([0, 130]), from.port, '127.0.0.1'));
    try {
      expect(await realTransport.udp('127.0.0.1', gateway.address().port, Buffer.alloc(2), 200)).toBeNull();
    } finally {
      gateway.close();
      other.close();
    }
  });
});

describe('IPv6 pinhole', () => {
  const pinholes = (calls: ReturnType<typeof makeNet>['calls']): Soap[] => calls.soaps.filter((s) => /Pinhole$/.test(s.action));
  const refuse = (action: string, code = 501) => (c: Soap) => (c.action === action ? fault(code) : undefined);
  const both = { ssdp6: [v6Reply(V6_LOCATION)] };

  it('searches on the scope id and adds the pinhole over IPv6 from the address, never over IPv4', async () => {
    const { calls, transport } = makeNet(both);
    expect(await createPortMapper(transport, []).open(PORT, ME)).toEqual({ mapped: true, externalPort: PORT, address: '203.0.113.7', pinhole: V6 });
    expect(calls.ssdp6).toEqual([10]);
    expect(pinholes(calls)).toEqual([
      {
        url: V6_CONTROL,
        action: 'AddPinhole',
        localAddress: V6,
        args: { RemoteHost: '', RemotePort: '0', InternalClient: V6, InternalPort: String(PORT), Protocol: '6', LeaseTime: '3600' },
      },
    ]);
    expect(calls.http.filter((h) => h.url === V6_LOCATION)).toEqual([{ url: V6_LOCATION, localAddress: V6, host: undefined }]);
    expect(calls.soaps.filter((s) => s.url === GATEWAY_CONTROL).some((s) => /Pinhole/.test(s.action))).toBe(false);
  });

  it('retries a request nobody answered once with the gateway as Host, and keeps that Host for the device', async () => {
    const { calls, transport } = makeNet({ ...both, needsHost: true });
    const mapper = createPortMapper(transport, []);
    await mapper.open(PORT, ME);
    await mapper.renew(ME);
    await mapper.close();
    expect(calls.http.filter((h) => h.localAddress && !h.host)).toHaveLength(1);
    expect(pinholes(calls).map((s) => [s.action, s.host])).toEqual([
      ['AddPinhole', '192.168.2.254:60000'],
      ['UpdatePinhole', '192.168.2.254:60000'],
      ['DeletePinhole', '192.168.2.254:60000'],
    ]);
  });

  it('skips a link-local location and a device that refuses, taking the next', async () => {
    const { calls, transport } = makeNet({
      ssdp6: [v6Reply('http://[fe80::1]:60000/abcd1234/gatedesc.xml'), v6Reply(V6_LOCATION), v6Reply(V6_OTHER_LOCATION)],
      soap: (c) => (c.url === V6_CONTROL && c.action === 'AddPinhole' ? fault(501) : undefined),
    });
    expect(await createPortMapper(transport, []).open(PORT, ME)).toMatchObject({ pinhole: V6 });
    expect(calls.gets.filter((u) => u.includes('['))).toEqual([V6_LOCATION, V6_OTHER_LOCATION]);
    expect(pinholes(calls).map((s) => s.url)).toEqual([V6_CONTROL, V6_OTHER_CONTROL]);
  });

  it('leaves no pinhole on a 701 and keeps the IPv4 mapping', async () => {
    const { transport } = makeNet({ ...both, soap: refuse('AddPinhole', 701) });
    expect(await createPortMapper(transport, []).open(PORT, ME)).toEqual({ mapped: true, externalPort: PORT, address: '203.0.113.7' });
  });

  it('opens a pinhole while the IPv4 mapping fails', async () => {
    const { transport } = makeNet({ ...both, ssdp: [] });
    expect(await createPortMapper(transport, []).open(PORT, ME)).toEqual({ mapped: false, pinhole: V6 });
  });

  it('sends no search without an address or a scope id', async () => {
    const { calls, transport } = makeNet(both);
    const mapper = createPortMapper(transport, []);
    await mapper.open(PORT, null);
    await mapper.open(PORT, { address: V6, scopeId: 0 });
    expect(calls.ssdp6).toEqual([]);
    expect(pinholes(calls)).toEqual([]);
  });

  it('renews with an update only, and a second open updates rather than adds', async () => {
    const { calls, transport } = makeNet(both);
    const mapper = createPortMapper(transport, []);
    await mapper.open(PORT, ME);
    expect(await mapper.renew(ME)).toMatchObject({ pinhole: V6 });
    await mapper.open(PORT, ME);
    expect(pinholes(calls).map((s) => s.action)).toEqual(['AddPinhole', 'UpdatePinhole', 'UpdatePinhole']);
    expect(pinholes(calls)[1]).toMatchObject({ url: V6_CONTROL, localAddress: V6, args: { UniqueID: '7', NewLeaseTime: '3600' } });
    expect(calls.ssdp6).toEqual([10]);
  });

  it('replaces the pinhole when the address changed or the update failed', async () => {
    const { calls, transport } = makeNet({ ...both, soap: refuse('UpdatePinhole') });
    const mapper = createPortMapper(transport, []);
    await mapper.open(PORT, ME);
    expect(await mapper.renew(ME)).toMatchObject({ pinhole: V6 });
    expect(await mapper.renew({ address: '2001:db8::6', scopeId: 10 })).toMatchObject({ pinhole: '2001:db8::6' });
    expect(pinholes(calls).slice(1).map((s) => [s.action, s.localAddress])).toEqual([
      ['UpdatePinhole', V6],
      ['DeletePinhole', V6],
      ['AddPinhole', V6],
      ['DeletePinhole', V6],
      ['AddPinhole', '2001:db8::6'],
    ]);
  });

  it('deletes the pinhole when the address is gone', async () => {
    const { calls, transport } = makeNet(both);
    const mapper = createPortMapper(transport, []);
    await mapper.open(PORT, ME);
    expect(await mapper.renew(null)).toEqual({ mapped: true, externalPort: PORT, address: '203.0.113.7' });
    expect(pinholes(calls).slice(1).map((s) => s.action)).toEqual(['DeletePinhole']);
  });

  it('tries again on a renew when the first add was refused', async () => {
    let refusing = true;
    const { calls, transport } = makeNet({ ...both, soap: (c) => (c.action === 'AddPinhole' && refusing ? fault(701) : undefined) });
    const mapper = createPortMapper(transport, []);
    await mapper.open(PORT, ME);
    refusing = false;
    expect(await mapper.renew(ME)).toMatchObject({ pinhole: V6 });
    expect(pinholes(calls).map((s) => s.action)).toEqual(['AddPinhole', 'AddPinhole']);
  });

  it('is deleted on close before the mapping', async () => {
    const { calls, transport } = makeNet(both);
    const mapper = createPortMapper(transport, []);
    await mapper.open(PORT, ME);
    await mapper.close();
    expect(calls.soaps.slice(-2).map((s) => s.action)).toEqual(['DeletePinhole', 'DeletePortMapping']);
  });
});

describe('probe', () => {
  const unwritten = (calls: ReturnType<typeof makeNet>['calls']): Soap[] => calls.soaps.filter((s) => /^(AddPortMapping|DeletePortMapping|.*Pinhole)$/.test(s.action));

  it('is internet when the gateway answers a public address', async () => {
    const { calls, transport } = makeNet();
    expect(await createPortMapper(transport, []).probe()).toBe('internet');
    expect(unwritten(calls)).toEqual([]);
  });

  it.each([
    ['private', '192.168.1.2'],
    ['shared', '100.64.0.9'],
  ])('is lan for a %s answer', async (_kind, address) => {
    const { transport } = makeNet({ soap: (c) => (c.action === 'GetExternalIPAddress' ? externalIp(address) : undefined) });
    expect(await createPortMapper(transport, []).probe()).toBe('lan');
  });

  it('never asks a device that is not the gateway', async () => {
    const { calls, transport } = makeNet({
      ssdp: [GATEWAY_REPLY, OTHER_REPLY],
      soap: (c) => (c.url === GATEWAY_CONTROL ? fault(501) : undefined),
    });
    expect(await createPortMapper(transport, []).probe()).toBe('unmapped');
    expect(calls.soaps.map((s) => s.url)).toEqual([GATEWAY_CONTROL]);
  });

  it('falls back to NAT-PMP when every UPnP device refuses', async () => {
    const { calls, transport } = makeNet({ soap: () => fault(501), udp: (_h, _p, packet) => natPmpReply(packet) });
    expect(await createPortMapper(transport, []).probe()).toBe('internet');
    expect(calls.udp[0]).toMatchObject({ host: '192.168.2.254', port: 5351 });
    expect(unwritten(calls)).toEqual([]);
  });

  it('is unmapped when nothing answers', async () => {
    const { transport } = makeNet({ ssdp: [] });
    expect(await createPortMapper(transport, ['stun:a.example']).probe()).toBe('unmapped');
  });

  it('is unmapped, and the network is untouched, without a default route', async () => {
    const { calls, transport } = makeNet({ route: '' });
    expect(await createPortMapper(transport, []).probe()).toBe('unmapped');
    expect(calls).toMatchObject({ ssdp: 0, gets: [], soaps: [], udp: [] });
  });
});
