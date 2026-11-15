export const SSDP_ADDRESS = '239.255.255.250';
export const SSDP_PORT = 1900;
export const SSDP6_ADDRESS = 'ff02::c';
export const FIREWALL_SERVICE = 'urn:schemas-upnp-org:service:WANIPv6FirewallControl:1';
/** The search targets a gateway answers under: both device versions and the three WAN connection services. */
export const SSDP_TARGETS: readonly string[] = [
  'urn:schemas-upnp-org:device:InternetGatewayDevice:1',
  'urn:schemas-upnp-org:device:InternetGatewayDevice:2',
  'urn:schemas-upnp-org:service:WANIPConnection:1',
  'urn:schemas-upnp-org:service:WANIPConnection:2',
  'urn:schemas-upnp-org:service:WANPPPConnection:1',
];
export const LEASE_SECONDS = 3600;
export const RENEW_MS = 30 * 60_000;
export const MAPPING_DESCRIPTION = 'Chickadee Chat';

const WAN_TYPES = [
  'urn:schemas-upnp-org:service:WANIPConnection:2',
  'urn:schemas-upnp-org:service:WANIPConnection:1',
  'urn:schemas-upnp-org:service:WANPPPConnection:1',
];
const MAX_CONFLICTS = 3;
const STUN_COOKIE = 0x2112a442;

export function ssdpSearch(target: string, host = `${SSDP_ADDRESS}:${SSDP_PORT}`): string {
  return [
    'M-SEARCH * HTTP/1.1',
    `HOST: ${host}`,
    'MAN: "ssdp:discover"',
    'MX: 2',
    `ST: ${target}`,
    '',
    '',
  ].join('\r\n');
}

export function ssdpLocation(reply: string, targets: readonly string[] = SSDP_TARGETS): string | null {
  const [status, ...lines] = reply.split(/\r?\n/);
  if (!/^HTTP\/1\.1 200\b/.test(status)) return null;
  const headers = new Map<string, string>();
  for (const line of lines) {
    const colon = line.indexOf(':');
    if (colon > 0) headers.set(line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim());
  }
  const location = headers.get('location');
  if (!location?.startsWith('http://') || !targets.includes(headers.get('st') ?? '')) return null;
  return location;
}

/** A URL cannot carry the zone a link-local host needs, so only a global (or ULA) literal is usable. */
export function ipv6Location(location: string): boolean {
  const host = /^http:\/\/\[([0-9a-f:]+)\]/i.exec(location)?.[1];
  return !!host && !/^fe[89ab]/i.test(host);
}

/** A stable global IPv6 address with the scope id of its interface, which the IPv6 multicast search is sent on. */
export interface GlobalIpv6 {
  address: string;
  scopeId: number;
}

export interface DefaultRoute {
  gateway: string;
  interfaceAddress: string;
}

const IPV4 = '\\d{1,3}(?:\\.\\d{1,3}){3}';
const DEFAULT_ROW = new RegExp(`^\\s*0\\.0\\.0\\.0\\s+0\\.0\\.0\\.0\\s+(${IPV4})\\s+(${IPV4})\\s+(\\d+)\\s*$`);

export function defaultRoute(routePrint: string): DefaultRoute | null {
  let best: (DefaultRoute & { metric: number }) | null = null;
  for (const line of routePrint.split(/\r?\n/)) {
    const m = DEFAULT_ROW.exec(line);
    if (!m) continue;
    const metric = Number(m[3]);
    if (!best || metric < best.metric) best = { gateway: m[1], interfaceAddress: m[2], metric };
  }
  return best && { gateway: best.gateway, interfaceAddress: best.interfaceAddress };
}

export interface WanService {
  type: string;
  controlUrl: string;
}

// indexOf slicing, never a lazy regex: one that rescans to the end for every unclosed tag stalls the main process on a hostile reply.
function tag(xml: string, name: string): string | null {
  const open = xml.indexOf(`<${name}>`);
  if (open < 0) return null;
  const start = open + name.length + 2;
  const close = xml.indexOf(`</${name}>`, open);
  if (close < 0) return null;
  const value = xml.slice(start, close).trim();
  return value.includes('<') ? null : value;
}

function serviceOf(descriptionXml: string, location: string, types: string[]): WanService | null {
  const found = new Map<string, string>();
  for (let at = descriptionXml.indexOf('<service>'); at >= 0; ) {
    const end = descriptionXml.indexOf('</service>', at);
    if (end < 0) break;
    const block = descriptionXml.slice(at + 9, end);
    const type = tag(block, 'serviceType');
    const control = tag(block, 'controlURL');
    if (type && control && !found.has(type)) found.set(type, control);
    at = descriptionXml.indexOf('<service>', end);
  }
  const type = types.find((t) => found.has(t));
  if (!type) return null;
  try {
    const controlUrl = new URL(found.get(type)!, tag(descriptionXml, 'URLBase') || location).href;
    if (new URL(controlUrl).hostname !== new URL(location).hostname) return null;
    return { type, controlUrl };
  } catch {
    return null;
  }
}

export const wanService = (descriptionXml: string, location: string): WanService | null => serviceOf(descriptionXml, location, WAN_TYPES);

export const firewallService = (descriptionXml: string, location: string): WanService | null => serviceOf(descriptionXml, location, [FIREWALL_SERVICE]);

export interface SoapRequest {
  url: string;
  headers: Record<string, string>;
  body: string;
}

const escapeXml = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function soapRequest(
  service: WanService,
  action: string,
  args: Record<string, string | number>,
): SoapRequest {
  const inner = Object.entries(args)
    .map(([name, value]) => `<${name}>${escapeXml(String(value))}</${name}>`)
    .join('');
  return {
    url: service.controlUrl,
    headers: {
      'Content-Type': 'text/xml; charset="utf-8"',
      SOAPAction: `"${service.type}#${action}"`,
    },
    body:
      '<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body>' +
      `<u:${action} xmlns:u="${service.type}">${inner}</u:${action}>` +
      '</s:Body></s:Envelope>',
  };
}

export type SoapResult = { ok: true; values: Record<string, string> } | { ok: false; code: number };

export function soapResponse(status: number, body: string): SoapResult {
  if (status !== 200) return { ok: false, code: Number(tag(body, 'errorCode')) || 0 };
  const values: Record<string, string> = {};
  const open = /<((?:\w+:)?\w+Response)\b[^>]*>/.exec(body);
  const close = open ? body.indexOf(`</${open[1]}>`, open.index + open[0].length) : -1;
  const response = open && close >= 0 ? body.slice(open.index + open[0].length, close) : '';
  for (const [, name, value] of response.matchAll(/<(\w+)>([^<]*)<\/\1>/g)) values[name] = value.trim();
  return { ok: true, values };
}

export function addPortMappingArgs(p: {
  externalPort: number;
  internalPort: number;
  internalClient: string;
  leaseSeconds: number;
}): Record<string, string | number> {
  return {
    NewRemoteHost: '',
    NewExternalPort: p.externalPort,
    NewProtocol: 'TCP',
    NewInternalPort: p.internalPort,
    NewInternalClient: p.internalClient,
    NewEnabled: 1,
    NewPortMappingDescription: MAPPING_DESCRIPTION,
    NewLeaseDuration: p.leaseSeconds,
  };
}

export function deletePortMappingArgs(externalPort: number): Record<string, string | number> {
  return { NewRemoteHost: '', NewExternalPort: externalPort, NewProtocol: 'TCP' };
}

/** IGD2 AddPinhole: Protocol 6 is TCP; '' and 0 are the any-remote wildcards. */
export function addPinholeArgs(p: { client: string; port: number; leaseSeconds: number }): Record<string, string | number> {
  return { RemoteHost: '', RemotePort: 0, InternalClient: p.client, InternalPort: p.port, Protocol: 6, LeaseTime: p.leaseSeconds };
}

export function updatePinholeArgs(id: string, leaseSeconds: number): Record<string, string | number> {
  return { UniqueID: id, NewLeaseTime: leaseSeconds };
}

export function deletePinholeArgs(id: string): Record<string, string | number> {
  return { UniqueID: id };
}

export interface MappingAttempt {
  externalPort: number;
  leaseSeconds: number;
  conflicts: number;
}

export function firstMappingAttempt(port: number): MappingAttempt {
  return { externalPort: port, leaseSeconds: LEASE_SECONDS, conflicts: 0 };
}

export function nextMappingAttempt(attempt: MappingAttempt, faultCode: number): MappingAttempt | null {
  if (faultCode === 725 && attempt.leaseSeconds !== 0) return { ...attempt, leaseSeconds: 0 };
  if (faultCode === 718 && attempt.conflicts < MAX_CONFLICTS && attempt.externalPort < 65535) {
    return { ...attempt, externalPort: attempt.externalPort + 1, conflicts: attempt.conflicts + 1 };
  }
  return null;
}

export function natPmpAddressRequest(): Buffer {
  return Buffer.alloc(2);
}

export function natPmpMapRequest(internalPort: number, externalPort: number, leaseSeconds: number): Buffer {
  const packet = Buffer.alloc(12);
  packet.writeUInt8(2, 1);
  packet.writeUInt16BE(internalPort, 4);
  packet.writeUInt16BE(externalPort, 6);
  packet.writeUInt32BE(leaseSeconds, 8);
  return packet;
}

export type NatPmpReply =
  | { op: 'address'; address: string }
  | { op: 'map'; internalPort: number; externalPort: number; leaseSeconds: number }
  | { op: 'error'; code: number };

export function natPmpReply(packet: Buffer): NatPmpReply | null {
  if (packet.length < 8 || packet[0] !== 0) return null;
  const op = packet[1];
  const size = op === 128 ? 12 : op === 130 ? 16 : 0;
  if (!size || packet.length < size) return null;
  const code = packet.readUInt16BE(2);
  if (code !== 0) return { op: 'error', code };
  if (op === 128) return { op: 'address', address: [...packet.subarray(8, 12)].join('.') };
  return {
    op: 'map',
    internalPort: packet.readUInt16BE(8),
    externalPort: packet.readUInt16BE(10),
    leaseSeconds: packet.readUInt32BE(12),
  };
}

export function stunHostPort(url: string): { host: string; port: number } | null {
  const m = /^stun:([^:/?\s]+)(?::(\d{1,5}))?$/.exec(url);
  return m ? { host: m[1], port: m[2] ? Number(m[2]) : 3478 } : null;
}

export function stunBindingRequest(transactionId: Buffer): Buffer {
  const packet = Buffer.alloc(20);
  packet.writeUInt16BE(0x0001, 0);
  packet.writeUInt32BE(STUN_COOKIE, 4);
  transactionId.copy(packet, 8);
  return packet;
}

export function stunMappedAddress(packet: Buffer, transactionId: Buffer): string | null {
  if (packet.length < 20 || packet.readUInt16BE(0) !== 0x0101) return null;
  if (packet.readUInt32BE(4) !== STUN_COOKIE || !packet.subarray(8, 20).equals(transactionId)) return null;
  const end = 20 + packet.readUInt16BE(2);
  if (end > packet.length) return null;
  let mapped: string | null = null;
  for (let at = 20; at + 4 <= end; ) {
    const type = packet.readUInt16BE(at);
    const length = packet.readUInt16BE(at + 2);
    if (at + 4 + length > end) return null;
    if ((type === 0x0020 || type === 0x0001) && length >= 8 && packet[at + 5] === 0x01) {
      const mask = type === 0x0020 ? packet.subarray(4, 8) : Buffer.alloc(4);
      const address = [0, 1, 2, 3].map((i) => packet[at + 8 + i] ^ mask[i]).join('.');
      if (type === 0x0020) return address;
      mapped = address;
    }
    at += 4 + Math.ceil(length / 4) * 4;
  }
  return mapped;
}

export type Ipv4Class = 'public' | 'private' | 'shared' | 'invalid';

export function classifyIpv4(address: string): Ipv4Class {
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(address)) return 'invalid';
  const [a, b, c] = address.split('.').map(Number);
  if (address.split('.').some((o) => Number(o) > 255)) return 'invalid';
  if ((a === 100 && b >= 64 && b <= 127) || (a === 192 && b === 0 && c === 0)) return 'shared';
  if (
    a === 10 ||
    a === 127 ||
    address === '0.0.0.0' ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 169 && b === 254)
  ) {
    return 'private';
  }
  return 'public';
}
