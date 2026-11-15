import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { natPmpMapRequest } from './portMappingLogic';
import { createPortMapper, type Transport } from './portMapping';

const fixture = (name: string): string =>
  readFileSync(join(__dirname, 'portMapping', 'fixtures', name), 'utf8');
const wire = (name: string): string => fixture(name).replace(/\n/g, '\r\n');

const GATEWAY_REPLY = wire('ssdp-gateway.txt');
const OTHER_REPLY = wire('ssdp-other.txt');
const GATEWAY_CONTROL = 'http://192.168.2.254:60000/abcd1234/upnp/control/WANIPConn1';
const OTHER_CONTROL = 'http://192.168.2.8:60000/abcd1234/upnp/control/WANIPConn1';
const PORT = 28_080;

type Reply = { status: number; body: string };
const ok = (body = '<u:Response xmlns:u="x"></u:Response>'): Reply => ({ status: 200, body });
const fault = (code: number): Reply => ({ status: 500, body: fixture('fault-501.xml').replace('501', String(code)) });
const externalIp = (address: string): Reply => ok(fixture('external-ip-ok.xml').replace('203.0.113.7', address));

interface Soap {
  url: string;
  action: string;
  args: Record<string, string>;
}

function makeNet(
  over: {
    route?: string;
    ssdp?: string[];
    soap?: (call: Soap) => Reply | undefined;
    udp?: (host: string, port: number, packet: Buffer) => Buffer | null;
  } = {},
) {
  const calls = { route: 0, ssdp: 0, gets: [] as string[], soaps: [] as Soap[], udp: [] as { host: string; port: number; packet: Buffer }[] };
  const transport: Transport = {
    routePrint: async () => {
      calls.route++;
      return over.route ?? fixture('route-print.txt');
    },
    ssdp: async () => {
      calls.ssdp++;
      return over.ssdp ?? [GATEWAY_REPLY];
    },
    http: async (request) => {
      if (request.method === 'GET') {
        calls.gets.push(request.url);
        return request.url.endsWith('gatedesc1.xml')
          ? { status: 200, body: fixture('description-other.xml') }
          : { status: 200, body: fixture('description-gateway.xml') };
      }
      const action = /#(\w+)"/.exec(request.headers?.SOAPAction ?? '')![1];
      const args = Object.fromEntries([...(request.body ?? '').matchAll(/<(New\w+)>([^<]*)<\/\1>/g)].map((m) => [m[1], m[2]]));
      const call = { url: request.url, action, args };
      calls.soaps.push(call);
      return over.soap?.(call) ?? (action === 'GetExternalIPAddress' ? externalIp('203.0.113.7') : ok());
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
  it('tries the gateway before another device, whatever order they answered in', async () => {
    const { calls, transport } = makeNet({ ssdp: [OTHER_REPLY, GATEWAY_REPLY] });
    const result = await createPortMapper(transport, []).open(PORT);
    expect(result).toEqual({ mapped: true, externalPort: PORT, address: '203.0.113.7' });
    expect(calls.gets[0]).toBe('http://192.168.2.254:60000/abcd1234/gatedesc.xml');
    expect(adds(calls)[0]).toMatchObject({
      url: GATEWAY_CONTROL,
      args: { NewExternalPort: String(PORT), NewInternalPort: String(PORT), NewInternalClient: '192.168.2.5' },
    });
  });

  it('skips a device that refuses every action and maps through the next', async () => {
    const { calls, transport } = makeNet({
      ssdp: [GATEWAY_REPLY, OTHER_REPLY],
      soap: (call) => (call.url === GATEWAY_CONTROL ? fault(501) : undefined),
    });
    const result = await createPortMapper(transport, []).open(PORT);
    expect(result).toEqual({ mapped: true, externalPort: PORT, address: '203.0.113.7' });
    expect(adds(calls).map((s) => s.url)).toEqual([GATEWAY_CONTROL, OTHER_CONTROL]);
  });

  it('maps on the next port after a 718 and reports that external port', async () => {
    const { transport } = makeNet({ soap: (c) => (c.action === 'AddPortMapping' && c.args.NewExternalPort === String(PORT) ? fault(718) : undefined) });
    expect(await createPortMapper(transport, []).open(PORT)).toEqual({ mapped: true, externalPort: PORT + 1, address: '203.0.113.7' });
  });

  it('retries a 725 with a permanent lease, and a renew keeps it', async () => {
    const { calls, transport } = makeNet({ soap: (c) => (c.action === 'AddPortMapping' && c.args.NewLeaseDuration !== '0' ? fault(725) : undefined) });
    const mapper = createPortMapper(transport, []);
    await mapper.open(PORT);
    await mapper.renew();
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
    expect(await createPortMapper(transport, ['stun:a.example:3478']).open(PORT)).toEqual({ mapped: true, externalPort: PORT, address: null });
    expect(calls.udp).toEqual([]);
  });

  it('falls back to STUN, in order, when the router refuses the address call', async () => {
    const { calls, transport } = makeNet({
      soap: (c) => (c.action === 'GetExternalIPAddress' ? fault(501) : undefined),
      udp: (host, _p, packet) => (host === 'b.example' ? stunReply(packet) : null),
    });
    const result = await createPortMapper(transport, ['stun:a.example:3478', 'turn:skip.example', 'stun:b.example']).open(PORT);
    expect(result).toEqual({ mapped: true, externalPort: PORT, address: '203.0.113.7' });
    expect(calls.udp.map((u) => [u.host, u.port])).toEqual([['a.example', 3478], ['b.example', 3478]]);
  });

  it('is null when the router and every STUN server fail', async () => {
    const { transport } = makeNet({ soap: (c) => (c.action === 'GetExternalIPAddress' ? fault(501) : undefined) });
    expect(await createPortMapper(transport, ['stun:a.example']).open(PORT)).toEqual({ mapped: true, externalPort: PORT, address: null });
  });
});

describe('open: NAT-PMP and failure', () => {
  it('falls back to NAT-PMP when no device answers SSDP, asking twice', async () => {
    let maps = 0;
    const { calls, transport } = makeNet({
      ssdp: [],
      udp: (_h, _p, packet) => (packet.length === 12 && maps++ === 0 ? null : natPmpReply(packet, PORT + 5)),
    });
    expect(await createPortMapper(transport, []).open(PORT)).toEqual({ mapped: true, externalPort: PORT + 5, address: '203.0.113.7' });
    expect(calls.udp[0]).toMatchObject({ host: '192.168.2.254', port: 5351 });
    expect(calls.udp.filter((u) => u.packet.length === 12)).toHaveLength(2);
  });

  it('is not mapped when nothing answers', async () => {
    const { transport } = makeNet({ ssdp: [] });
    expect(await createPortMapper(transport, ['stun:a.example']).open(PORT)).toEqual({ mapped: false });
  });

  it('is not mapped, and the network is untouched, without a default route', async () => {
    const { calls, transport } = makeNet({ route: '' });
    expect(await createPortMapper(transport, []).open(PORT)).toEqual({ mapped: false });
    expect(calls).toMatchObject({ ssdp: 0, gets: [], soaps: [], udp: [] });
  });
});

describe('close', () => {
  it('deletes the GRANTED external port over UPnP', async () => {
    const { calls, transport } = makeNet({ soap: (c) => (c.action === 'AddPortMapping' && c.args.NewExternalPort === String(PORT) ? fault(718) : undefined) });
    const mapper = createPortMapper(transport, []);
    await mapper.open(PORT);
    await mapper.close();
    expect(calls.soaps.at(-1)).toMatchObject({ action: 'DeletePortMapping', url: GATEWAY_CONTROL, args: { NewExternalPort: String(PORT + 1), NewProtocol: 'TCP' } });
    const before = calls.soaps.length;
    await mapper.close();
    expect(calls.soaps).toHaveLength(before);
  });

  it('sends a lifetime-0 request over NAT-PMP', async () => {
    const { calls, transport } = makeNet({ ssdp: [], udp: (_h, _p, packet) => natPmpReply(packet, PORT + 5) });
    const mapper = createPortMapper(transport, []);
    await mapper.open(PORT);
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
    await mapper.open(PORT);
    ip = '203.0.113.9';
    expect(await mapper.renew()).toEqual({ mapped: true, externalPort: PORT + 1, address: '203.0.113.9' });
    expect(adds(calls).at(-1)!.args.NewExternalPort).toBe(String(PORT + 1));
    expect(calls.ssdp).toBe(1);
  });

  it('opens from scratch when the re-add fails', async () => {
    let added = 0;
    const { calls, transport } = makeNet({ soap: (c) => (c.action === 'AddPortMapping' && ++added === 2 ? fault(501) : undefined) });
    const mapper = createPortMapper(transport, []);
    await mapper.open(PORT);
    expect(await mapper.renew()).toEqual({ mapped: true, externalPort: PORT, address: '203.0.113.7' });
    expect(calls.ssdp).toBe(2);
  });

  it('is not mapped with nothing open', async () => {
    const { transport } = makeNet();
    expect(await createPortMapper(transport, []).renew()).toEqual({ mapped: false });
  });
});
