import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  FIREWALL_SERVICE,
  LEASE_SECONDS,
  MAPPING_DESCRIPTION,
  SSDP6_ADDRESS,
  SSDP_TARGETS,
  addPinholeArgs,
  addPortMappingArgs,
  classifyIpv4,
  defaultRoute,
  deletePinholeArgs,
  deletePortMappingArgs,
  firewallService,
  firstMappingAttempt,
  ipv6Location,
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
  updatePinholeArgs,
  wanService,
  type WanService,
} from './portMappingLogic';

const fixture = (name: string): string =>
  readFileSync(join(__dirname, 'portMapping', 'fixtures', name), 'utf8');
// The fixtures are LF (.gitattributes would rewrite CRLF); rebuild the wire form here.
const wire = (name: string): string => fixture(name).replace(/\n/g, '\r\n');

describe('ssdpSearch', () => {
  it('builds the exact M-SEARCH packet with CRLF ends and a blank last line', () => {
    const target = 'urn:schemas-upnp-org:device:InternetGatewayDevice:1';
    expect(ssdpSearch(target)).toBe(
      [
        'M-SEARCH * HTTP/1.1',
        'HOST: 239.255.255.250:1900',
        'MAN: "ssdp:discover"',
        'MX: 2',
        `ST: ${target}`,
        '',
        '',
      ].join('\r\n'),
    );
  });

  it('lists both gateway versions and the three WAN connection services', () => {
    expect(SSDP_TARGETS).toEqual([
      'urn:schemas-upnp-org:device:InternetGatewayDevice:1',
      'urn:schemas-upnp-org:device:InternetGatewayDevice:2',
      'urn:schemas-upnp-org:service:WANIPConnection:1',
      'urn:schemas-upnp-org:service:WANIPConnection:2',
      'urn:schemas-upnp-org:service:WANPPPConnection:1',
    ]);
  });
});

describe('ssdpSearch over IPv6', () => {
  it('names the IPv6 multicast group in HOST, and the target asked for', () => {
    expect(SSDP6_ADDRESS).toBe('ff02::c');
    expect(ssdpSearch(FIREWALL_SERVICE, '[FF02::C]:1900')).toBe(
      ['M-SEARCH * HTTP/1.1', 'HOST: [FF02::C]:1900', 'MAN: "ssdp:discover"', 'MX: 2', `ST: ${FIREWALL_SERVICE}`, '', ''].join(String.fromCharCode(13, 10)),
    );
  });
});

describe('ipv6Location', () => {
  it.each([
    ['http://[2001:db8::1]:60000/abcd/gatedesc.xml', true],
    ['http://[3ffe::1]/x', true],
    ['http://[fe80::1]:60000/x', false],
    ['http://[FEBF::1]:60000/x', false],
    ['http://192.168.2.254:60000/x', false],
    ['https://[2001:db8::1]:60000/x', false],
    ['http://example.com/x', false],
  ])('%s is %s', (location, expected) => {
    expect(ipv6Location(location)).toBe(expected);
  });
});

describe('ssdpLocation', () => {
  it('takes the targets it accepts, defaulting to the gateway ones', () => {
    const reply = wire('ssdp-gateway.txt').replace(/^ST: .*$/m, `ST: ${FIREWALL_SERVICE}`);
    expect(ssdpLocation(reply)).toBeNull();
    expect(ssdpLocation(reply, [FIREWALL_SERVICE])).toBe('http://192.168.2.254:60000/abcd1234/gatedesc.xml');
  });

  it('reads the LOCATION of a gateway reply', () => {
    expect(ssdpLocation(wire('ssdp-gateway.txt'))).toBe(
      'http://192.168.2.254:60000/abcd1234/gatedesc.xml',
    );
    expect(ssdpLocation(wire('ssdp-other.txt'))).toBe(
      'http://192.168.2.8:60000/abcd1234/gatedesc1.xml',
    );
  });

  it('ignores a device that answered an unrelated target', () => {
    expect(ssdpLocation(wire('ssdp-unrelated.txt'))).toBeNull();
  });

  it('matches header names case-insensitively', () => {
    const reply = wire('ssdp-gateway.txt').replace('LOCATION:', 'location:').replace('ST:', 'st:');
    expect(ssdpLocation(reply)).toBe('http://192.168.2.254:60000/abcd1234/gatedesc.xml');
  });

  it('rejects a non-200 status, an https LOCATION and a missing LOCATION', () => {
    const ok = wire('ssdp-gateway.txt');
    expect(ssdpLocation(ok.replace('200 OK', '500 Error'))).toBeNull();
    expect(ssdpLocation(ok.replace('LOCATION: http:', 'LOCATION: https:'))).toBeNull();
    expect(ssdpLocation(ok.replace(/LOCATION:.*\r\n/, ''))).toBeNull();
  });
});

describe('defaultRoute', () => {
  const expected = { gateway: '192.168.2.254', interfaceAddress: '192.168.2.5' };

  it('reads the default route from route print output', () => {
    expect(defaultRoute(fixture('route-print.txt'))).toEqual(expected);
    expect(defaultRoute(wire('route-print.txt'))).toEqual(expected);
  });

  it('does not depend on the language of the headers or labels', () => {
    const german = [
      'IPv4-Routentabelle',
      'Aktive Routen:',
      'Netzwerkziel    Netzmaske   Gateway   Schnittstelle   Metrik',
      '          0.0.0.0          0.0.0.0         Auf Verbindung      10.0.0.4     5',
      '          0.0.0.0          0.0.0.0    192.168.2.254      192.168.2.5     25',
      '        127.0.0.0        255.0.0.0         Auf Verbindung         127.0.0.1    331',
    ].join('\r\n');
    expect(defaultRoute(german)).toEqual(expected);
  });

  it('picks the lower metric whichever row comes first', () => {
    const low = '0.0.0.0 0.0.0.0 10.0.0.1 10.0.0.5 10';
    const high = '0.0.0.0 0.0.0.0 192.168.2.254 192.168.2.5 25';
    expect(defaultRoute(`${low}\n${high}`)?.gateway).toBe('10.0.0.1');
    expect(defaultRoute(`${high}\n${low}`)?.gateway).toBe('10.0.0.1');
  });

  it('returns null with no default row', () => {
    expect(defaultRoute('127.0.0.0 255.0.0.0 On-link 127.0.0.1 331')).toBeNull();
    expect(defaultRoute('')).toBeNull();
  });
});

describe('wanService', () => {
  const location = 'http://192.168.2.254:60000/abcd1234/gatedesc.xml';

  it('finds the WAN connection service and resolves its control URL', () => {
    expect(wanService(fixture('description-gateway.xml'), location)).toEqual({
      type: 'urn:schemas-upnp-org:service:WANPPPConnection:1',
      controlUrl: 'http://192.168.2.254:60000/abcd1234/upnp/control/WANIPConn1',
    });
  });

  it('finds a WANIPConnection:2 service', () => {
    expect(
      wanService(fixture('description-other.xml'), 'http://192.168.2.8:60000/abcd1234/gatedesc1.xml'),
    ).toEqual({
      type: 'urn:schemas-upnp-org:service:WANIPConnection:2',
      controlUrl: 'http://192.168.2.8:60000/abcd1234/upnp/control/WANIPConn1',
    });
  });

  it('resolves against URLBase when the description has one', () => {
    const xml = fixture('description-other.xml').replace(
      '</specVersion>',
      '</specVersion>\n<URLBase>http://192.168.2.254:5000/</URLBase>',
    );
    expect(wanService(xml, location)?.controlUrl).toBe(
      'http://192.168.2.254:5000/abcd1234/upnp/control/WANIPConn1',
    );
  });

  it('refuses a control URL on another host than its description', () => {
    const xml = fixture('description-other.xml').replace(
      '</specVersion>',
      '</specVersion>\n<URLBase>http://10.1.1.1:5000/</URLBase>',
    );
    expect(wanService(xml, location)).toBeNull();
  });

  it('prefers WANIPConnection:2 over :1 over WANPPPConnection:1', () => {
    const svc = (t: string): string =>
      `<service><serviceType>urn:schemas-upnp-org:service:${t}</serviceType><controlURL>/${t}</controlURL></service>`;
    const xml = `<root>${svc('WANPPPConnection:1')}${svc('WANIPConnection:1')}${svc('WANIPConnection:2')}</root>`;
    expect(wanService(xml, location)?.controlUrl).toBe('http://192.168.2.254:60000/WANIPConnection:2');
  });

  it('returns null with no WAN connection service', () => {
    const xml = fixture('description-gateway.xml').replace(/WANPPPConnection:1/g, 'Other:1');
    expect(wanService(xml, location)).toBeNull();
  });

  it('reads a hostile 180 KB description without stalling the main process', () => {
    const started = performance.now();
    wanService('<service>'.repeat(20_000), location);
    expect(performance.now() - started).toBeLessThan(100);
  });
});

describe('firewallService', () => {
  const location = 'http://192.168.2.254:60000/abcd1234/gatedesc.xml';

  it('finds the IPv6 firewall service and resolves its control URL', () => {
    expect(firewallService(fixture('description-gateway.xml'), location)).toEqual({
      type: 'urn:schemas-upnp-org:service:WANIPv6FirewallControl:1',
      controlUrl: 'http://192.168.2.254:60000/abcd1234/upnp/control/WANIPv6FwCtrl1',
    });
  });

  it('is null for a description without the service', () => {
    const xml = '<root><service><serviceType>urn:schemas-upnp-org:service:WANIPConnection:1</serviceType><controlURL>/c</controlURL></service></root>';
    expect(firewallService(xml, location)).toBeNull();
  });
});

describe('pinhole actions', () => {
  const service: WanService = {
    type: 'urn:schemas-upnp-org:service:WANIPv6FirewallControl:1',
    controlUrl: 'http://192.168.2.254:60000/abcd1234/upnp/control/WANIPv6FwCtrl1',
  };
  const body = (action: string, inner: string) =>
    '<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body>' +
    `<u:${action} xmlns:u="${service.type}">${inner}</u:${action}></s:Body></s:Envelope>`;

  it('builds AddPinhole for TCP with wildcard remote host and port', () => {
    const args = addPinholeArgs({ client: '2001:db8::5', port: 28_080, leaseSeconds: 3600 });
    expect(soapRequest(service, 'AddPinhole', args).body).toBe(
      body(
        'AddPinhole',
        '<RemoteHost></RemoteHost><RemotePort>0</RemotePort><InternalClient>2001:db8::5</InternalClient>' +
          '<InternalPort>28080</InternalPort><Protocol>6</Protocol><LeaseTime>3600</LeaseTime>',
      ),
    );
  });

  it('builds UpdatePinhole and DeletePinhole', () => {
    expect(soapRequest(service, 'UpdatePinhole', updatePinholeArgs('7', 3600)).body).toBe(
      body('UpdatePinhole', '<UniqueID>7</UniqueID><NewLeaseTime>3600</NewLeaseTime>'),
    );
    expect(soapRequest(service, 'DeletePinhole', deletePinholeArgs('7')).body).toBe(body('DeletePinhole', '<UniqueID>7</UniqueID>'));
  });
});

describe('soapRequest', () => {
  const service: WanService = {
    type: 'urn:schemas-upnp-org:service:WANPPPConnection:1',
    controlUrl: 'http://192.168.2.254:60000/abcd1234/upnp/control/WANIPConn1',
  };
  const open =
    '<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body>';
  const close = '</s:Body></s:Envelope>';

  it('builds GetExternalIPAddress', () => {
    expect(soapRequest(service, 'GetExternalIPAddress', {})).toEqual({
      url: service.controlUrl,
      headers: {
        'Content-Type': 'text/xml; charset="utf-8"',
        SOAPAction: `"${service.type}#GetExternalIPAddress"`,
      },
      body: `${open}<u:GetExternalIPAddress xmlns:u="${service.type}"></u:GetExternalIPAddress>${close}`,
    });
  });

  it('builds AddPortMapping with the arguments in order', () => {
    const args = addPortMappingArgs({
      externalPort: 8080,
      internalPort: 8080,
      internalClient: '192.168.2.5',
      leaseSeconds: 3600,
    });
    expect(soapRequest(service, 'AddPortMapping', args).body).toBe(
      `${open}<u:AddPortMapping xmlns:u="${service.type}">` +
        '<NewRemoteHost></NewRemoteHost><NewExternalPort>8080</NewExternalPort>' +
        '<NewProtocol>TCP</NewProtocol><NewInternalPort>8080</NewInternalPort>' +
        '<NewInternalClient>192.168.2.5</NewInternalClient><NewEnabled>1</NewEnabled>' +
        `<NewPortMappingDescription>${MAPPING_DESCRIPTION}</NewPortMappingDescription>` +
        '<NewLeaseDuration>3600</NewLeaseDuration>' +
        `</u:AddPortMapping>${close}`,
    );
  });

  it('escapes argument values', () => {
    const { body } = soapRequest(service, 'AddPortMapping', { NewPortMappingDescription: 'a & <b>' });
    expect(body).toContain('<NewPortMappingDescription>a &amp; &lt;b&gt;</NewPortMappingDescription>');
  });

  it('builds the delete arguments', () => {
    expect(deletePortMappingArgs(8080)).toEqual({
      NewRemoteHost: '',
      NewExternalPort: 8080,
      NewProtocol: 'TCP',
    });
    expect(Object.keys(deletePortMappingArgs(1))).toEqual(['NewRemoteHost', 'NewExternalPort', 'NewProtocol']);
  });
});

describe('soapResponse', () => {
  it('reads the leaf values of a 200 response', () => {
    expect(soapResponse(200, fixture('external-ip-ok.xml'))).toEqual({
      ok: true,
      values: { NewExternalIPAddress: '203.0.113.7' },
    });
  });

  it('reads a response whatever namespace prefix the router picked', () => {
    const body = '<s:Envelope><s:Body><m:GetExternalIPAddressResponse xmlns:m="urn:x"><NewExternalIPAddress>203.0.113.7</NewExternalIPAddress></m:GetExternalIPAddressResponse></s:Body></s:Envelope>';
    expect(soapResponse(200, body)).toEqual({ ok: true, values: { NewExternalIPAddress: '203.0.113.7' } });
    expect(soapResponse(200, body.replaceAll('m:', '').replace(' xmlns:m="urn:x"', ''))).toEqual({ ok: true, values: { NewExternalIPAddress: '203.0.113.7' } });
  });

  it('reads the UPnPError code of a fault', () => {
    expect(soapResponse(500, fixture('fault-713.xml'))).toEqual({ ok: false, code: 713 });
    expect(soapResponse(500, fixture('fault-501.xml'))).toEqual({ ok: false, code: 501 });
  });

  it('gives code 0 for an unreadable failure body', () => {
    expect(soapResponse(500, 'not xml')).toEqual({ ok: false, code: 0 });
  });

  it('reads a hostile 220 KB response without stalling', () => {
    const started = performance.now();
    soapResponse(200, '<aResponse>'.repeat(20_000));
    expect(performance.now() - started).toBeLessThan(100);
  });
});

describe('mapping attempts', () => {
  it('starts at the port with the standard lease', () => {
    expect(firstMappingAttempt(8080)).toEqual({ externalPort: 8080, leaseSeconds: LEASE_SECONDS, conflicts: 0 });
  });

  it('retries 725 once with a permanent lease', () => {
    const second = nextMappingAttempt(firstMappingAttempt(8080), 725);
    expect(second).toEqual({ externalPort: 8080, leaseSeconds: 0, conflicts: 0 });
    expect(nextMappingAttempt(second!, 725)).toBeNull();
  });

  it('walks the outside port on 718 three times, then gives up', () => {
    let attempt = firstMappingAttempt(8080);
    for (let i = 1; i <= 3; i++) {
      attempt = nextMappingAttempt(attempt, 718)!;
      expect(attempt).toEqual({ externalPort: 8080 + i, leaseSeconds: LEASE_SECONDS, conflicts: i });
    }
    expect(nextMappingAttempt(attempt, 718)).toBeNull();
  });

  it('does not walk past 65535', () => {
    expect(nextMappingAttempt(firstMappingAttempt(65535), 718)).toBeNull();
  });

  it('gives up on any other code', () => {
    expect(nextMappingAttempt(firstMappingAttempt(8080), 501)).toBeNull();
  });
});

describe('NAT-PMP', () => {
  it('builds the address request', () => {
    expect([...natPmpAddressRequest()]).toEqual([0, 0]);
  });

  it('builds the map request', () => {
    expect([...natPmpMapRequest(8080, 8081, 3600)]).toEqual([
      0, 2, 0, 0, 0x1f, 0x90, 0x1f, 0x91, 0, 0, 0x0e, 0x10,
    ]);
    expect([...natPmpMapRequest(8080, 0, 0)].slice(6)).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it('decodes an address reply', () => {
    const packet = Buffer.alloc(12);
    packet.writeUInt8(128, 1);
    packet.writeUInt32BE(1234, 4);
    Buffer.from([203, 0, 113, 7]).copy(packet, 8);
    expect(natPmpReply(packet)).toEqual({ op: 'address', address: '203.0.113.7' });
  });

  it('decodes a map reply', () => {
    const packet = Buffer.alloc(16);
    packet.writeUInt8(130, 1);
    packet.writeUInt16BE(8080, 8);
    packet.writeUInt16BE(8081, 10);
    packet.writeUInt32BE(3600, 12);
    expect(natPmpReply(packet)).toEqual({ op: 'map', internalPort: 8080, externalPort: 8081, leaseSeconds: 3600 });
  });

  it('reports a non-zero result code as an error', () => {
    const packet = Buffer.alloc(16);
    packet.writeUInt8(130, 1);
    packet.writeUInt16BE(2, 2);
    expect(natPmpReply(packet)).toEqual({ op: 'error', code: 2 });
  });

  it('ignores truncated, wrong-version and unknown-opcode packets', () => {
    const address = Buffer.alloc(12);
    address.writeUInt8(128, 1);
    expect(natPmpReply(address.subarray(0, 11))).toBeNull();
    const map = Buffer.alloc(16);
    map.writeUInt8(130, 1);
    expect(natPmpReply(map.subarray(0, 15))).toBeNull();
    const wrongVersion = Buffer.from(address);
    wrongVersion.writeUInt8(1, 0);
    expect(natPmpReply(wrongVersion)).toBeNull();
    const unknown = Buffer.from(address);
    unknown.writeUInt8(129, 1);
    expect(natPmpReply(unknown)).toBeNull();
    expect(natPmpReply(Buffer.alloc(0))).toBeNull();
  });
});

describe('STUN', () => {
  const tid = Buffer.from('0102030405060708090a0b0c', 'hex');
  const COOKIE = 0x2112a442;

  function packet(attrs: Buffer[], opts: { type?: number; cookie?: number; id?: Buffer } = {}): Buffer {
    const body = Buffer.concat(attrs);
    const head = Buffer.alloc(20);
    head.writeUInt16BE(opts.type ?? 0x0101, 0);
    head.writeUInt16BE(body.length, 2);
    head.writeUInt32BE(opts.cookie ?? COOKIE, 4);
    (opts.id ?? tid).copy(head, 8);
    return Buffer.concat([head, body]);
  }
  function attr(type: number, value: Buffer): Buffer {
    const padded = Buffer.alloc(Math.ceil(value.length / 4) * 4);
    value.copy(padded);
    const head = Buffer.alloc(4);
    head.writeUInt16BE(type, 0);
    head.writeUInt16BE(value.length, 2);
    return Buffer.concat([head, padded]);
  }
  const xorAddress = (family = 0x01): Buffer =>
    attr(0x0020, Buffer.from([0, family, 0x21 ^ 0x1f, 0x12 ^ 0x90, 203 ^ 0x21, 0 ^ 0x12, 113 ^ 0xa4, 7 ^ 0x42]));
  const plainAddress = (): Buffer => attr(0x0001, Buffer.from([0, 1, 0x1f, 0x90, 203, 0, 113, 7]));

  it('parses a STUN URL', () => {
    expect(stunHostPort('stun:stun.l.google.com:19302')).toEqual({ host: 'stun.l.google.com', port: 19302 });
    expect(stunHostPort('stun:stun.cloudflare.com')).toEqual({ host: 'stun.cloudflare.com', port: 3478 });
    expect(stunHostPort('stuns:stun.example.com:5349')).toBeNull();
    expect(stunHostPort('turn:turn.example.com:3478')).toBeNull();
    expect(stunHostPort('junk')).toBeNull();
    expect(stunHostPort('stun:')).toBeNull();
  });

  it('builds the 20-byte binding request', () => {
    const request = stunBindingRequest(tid);
    expect(request).toHaveLength(20);
    expect([...request.subarray(0, 8)]).toEqual([0, 1, 0, 0, 0x21, 0x12, 0xa4, 0x42]);
    expect(request.subarray(8).equals(tid)).toBe(true);
  });

  it('decodes XOR-MAPPED-ADDRESS', () => {
    expect(stunMappedAddress(packet([xorAddress()]), tid)).toBe('203.0.113.7');
  });

  it('decodes MAPPED-ADDRESS when there is no XOR form', () => {
    expect(stunMappedAddress(packet([plainAddress()]), tid)).toBe('203.0.113.7');
  });

  it('skips an unknown attribute by its padded length', () => {
    const unknown = attr(0x8022, Buffer.from('abcde'));
    expect(stunMappedAddress(packet([unknown, xorAddress()]), tid)).toBe('203.0.113.7');
  });

  it('rejects a mismatched, malformed or unsupported reply', () => {
    expect(stunMappedAddress(packet([xorAddress()], { id: Buffer.alloc(12, 9) }), tid)).toBeNull();
    expect(stunMappedAddress(packet([xorAddress()], { cookie: 0x11111111 }), tid)).toBeNull();
    expect(stunMappedAddress(packet([xorAddress()], { type: 0x0111 }), tid)).toBeNull();
    expect(stunMappedAddress(packet([xorAddress(0x02)]), tid)).toBeNull();
    expect(stunMappedAddress(packet([xorAddress()]).subarray(0, 26), tid)).toBeNull();
    expect(stunMappedAddress(Buffer.alloc(10), tid)).toBeNull();
    expect(stunMappedAddress(packet([]), tid)).toBeNull();
  });
});

describe('classifyIpv4', () => {
  it.each([
    ['10.0.0.0', 'private'],
    ['10.255.255.255', 'private'],
    ['9.255.255.255', 'public'],
    ['11.0.0.0', 'public'],
    ['172.16.0.0', 'private'],
    ['172.31.255.255', 'private'],
    ['172.15.255.255', 'public'],
    ['172.32.0.0', 'public'],
    ['192.168.0.0', 'private'],
    ['192.168.255.255', 'private'],
    ['192.167.255.255', 'public'],
    ['192.169.0.0', 'public'],
    ['169.254.0.0', 'private'],
    ['169.254.255.255', 'private'],
    ['169.253.255.255', 'public'],
    ['169.255.0.0', 'public'],
    ['127.0.0.0', 'private'],
    ['127.255.255.255', 'private'],
    ['126.255.255.255', 'public'],
    ['128.0.0.0', 'public'],
    ['0.0.0.0', 'private'],
    ['100.63.255.255', 'public'],
    ['100.64.0.0', 'shared'],
    ['100.127.255.255', 'shared'],
    ['100.128.0.0', 'public'],
    ['192.0.0.0', 'shared'],
    ['192.0.0.255', 'shared'],
    ['192.0.1.0', 'public'],
    ['203.0.113.7', 'public'],
    ['junk', 'invalid'],
    ['1.2.3', 'invalid'],
    ['1.2.3.4.5', 'invalid'],
    ['256.1.1.1', 'invalid'],
    ['1.1.1.-1', 'invalid'],
    ['', 'invalid'],
  ])('%s is %s', (address, expected) => {
    expect(classifyIpv4(address)).toBe(expected);
  });

  it("does not call a DS-Lite router's 192.0.0.2 public", () => {
    expect(classifyIpv4('192.0.0.2')).not.toBe('public');
  });
});
