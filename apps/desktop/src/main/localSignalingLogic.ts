/** Free of any Electron import (BlockList is pure), so it is testable on the vitest/Linux CI side. The wiring lives in localSignaling.ts. */
import { BlockList } from 'node:net';
import { fingerprintOf, hostRanks, withFingerprint, type SpaceInfo } from '@chickadee/shared';
import type { HostReach, LocalSignalingStatus } from '../ipc/channels';
import type { PortMappingResult } from './portMapping';
import { classifyIpv4, type GlobalIpv6 } from './portMappingLogic';

/** How long a backup waits for the hosts above it to answer, and how long it trusts their answer: an idle backup does nothing, and strangers' probes cost one round per window. */
export const STANDBY_PROBE_MS = 3_000;
export const STANDBY_CACHE_MS = 30_000;

/** One try at a server for a signed address list, and how long a refused publish waits before the next. */
export const PUBLISH_TIMEOUT_MS = 8_000;
export const PUBLISH_RETRY_MS = 60_000;

/** The Space's servers in the order every member walks them. */
export const walkOf = (space: SpaceInfo): string[] => [space.customSignalingUrl, ...(space.fallbackSignalingUrls ?? [])].filter((url): url is string => !!url);

/** Where this PC's signed addresses go: its own server while it is the Space's primary host, else the walk minus any address naming its own certificate. */
export const publishTargets = (space: SpaceInfo, primary: boolean, fp: string, ownUrl: string): string[] =>
  primary ? [ownUrl] : walkOf(space).filter((url) => fingerprintOf(url) !== fp);

/** Every address of the hosts ranked above this PC in the Space's ledger order; a walk that lacks this PC's addresses still ranks it. */
export function higherHostAddresses(space: SpaceInfo, fp: string): string[] {
  // Without it a PC whose own addresses are missing from its walk would stand by for hosts ranked below it.
  const own = withFingerprint('wss://127.0.0.1', fp);
  const hosts = hostRanks([...walkOf(space), own], space.ledger?.hosts);
  const mine = hosts.findIndex((addresses) => addresses.some((url) => fingerprintOf(url) === fp));
  return hosts.slice(0, mine).flat();
}

/** Where the first start begins its scan: a quiet high port, since a mapped 8080 draws every HTTP scanner on the internet. */
export const DEFAULT_LOCAL_SIGNALING_PORT = 28_080;

/** A second instance on this PC already holds the first port, and failing the first start outright would leave a new Space with no server. */
export const PORT_SCAN_ATTEMPTS = 10;

/** A saved port is tried alone, because invite codes and the router mapping name it; only a first start (0) scans. */
export function bindCandidates(savedPort: number): number[] {
  return isUsablePort(savedPort) ? [savedPort] : portCandidates(DEFAULT_LOCAL_SIGNALING_PORT);
}

export function portCandidates(preferred: number): number[] {
  const base = isUsablePort(preferred) ? preferred : DEFAULT_LOCAL_SIGNALING_PORT;
  const out: number[] = [];
  for (let i = 0; i < PORT_SCAN_ATTEMPTS; i++) {
    const port = base + i;
    if (port > 65_535) break;
    out.push(port);
  }
  return out;
}

export function isUsablePort(port: unknown): port is number {
  return typeof port === 'number' && Number.isInteger(port) && port > 0 && port <= 65_535;
}

export interface NetworkInterfaceLike {
  address: string;
  family: string | number;
  internal: boolean;
  cidr?: string | null;
  scopeid?: number;
}

/**
 * IPv4 only, loopback excluded: the point is an address a DIFFERENT machine can
 * reach, so 127.0.0.1 is exactly the wrong answer even though it always works
 * locally. Ordering matters because a Windows box routinely has several (Wi-Fi
 * or Ethernet plus Hyper-V, WSL, VirtualBox, VPN adapters): home-router ranges
 * rank first, and 169.254.x link-local LAST, since it means DHCP failed.
 */
export function pickLanAddresses(
  interfaces: Record<string, NetworkInterfaceLike[] | undefined>,
): string[] {
  const candidates: { address: string; rank: number }[] = [];

  for (const entries of Object.values(interfaces)) {
    for (const entry of entries ?? []) {
      // Node reports family as 'IPv4' (modern) or 4 (older); accept both rather
      // than assuming, since getting this wrong yields an empty list, not an error.
      const isIpv4 = entry.family === 'IPv4' || entry.family === 4;
      if (!isIpv4 || entry.internal) continue;
      candidates.push({ address: entry.address, rank: rankAddress(entry.address) });
    }
  }

  return candidates
    .sort((a, b) => a.rank - b.rank || a.address.localeCompare(b.address))
    .map((c) => c.address);
}

function rankAddress(address: string): number {
  if (address.startsWith('192.168.')) return 0;
  if (address.startsWith('10.')) return 1;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(address)) return 2;
  if (address.startsWith('169.254.')) return 4; // link-local: DHCP failed
  return 3;
}

function buildLocalSignalingUrl(address: string, port: number): string {
  return `ws://${address.includes(':') ? `[${address}]` : address}:${port}`;
}

/**
 * The stable global address: in 2000::/3, and not the /128 one Windows reports for its rotating temporary
 * addresses. ULA and link-local never qualify, since a LAN member already has the LAN IPv4 path. The interface
 * the route's IPv4 address sits on wins, else the first by address. `scopeId` is the interface's link-local scope id,
 * which the IPv6 multicast search needs (0 when there is none, so no search).
 */
export function pickGlobalIpv6(
  interfaces: Record<string, NetworkInterfaceLike[] | undefined>,
  onInterfaceOf: string | null,
): GlobalIpv6 | null {
  const global = (entry: NetworkInterfaceLike) =>
    (entry.family === 'IPv6' || entry.family === 6) && !entry.internal && /^[23]/.test(entry.address) && !entry.cidr?.endsWith('/128');
  const found = (entries: NetworkInterfaceLike[] | undefined) => (entries ?? []).filter(global).map((e) => e.address).sort();
  const route = Object.values(interfaces).find((entries) => entries?.some((e) => e.address === onInterfaceOf));
  const address = found(route)[0] ?? Object.values(interfaces).flatMap(found).sort()[0];
  if (!address) return null;
  const home = Object.values(interfaces).find((entries) => entries?.some((e) => e.address === address));
  return { address, scopeId: home?.find((e) => e.address.toLowerCase().startsWith('fe80:'))?.scopeid ?? 0 };
}

/** A join counts as a friend from outside only when its source is a public address that is not ours (a router can loop a LAN friend back through our own public one). */
export function isOutsideAddress(address: string, own: { ipv4: string | null; ipv6: string | null }): boolean {
  const bare = address.replace(/^::ffff:/i, '');
  if (classifyIpv4(bare) !== 'invalid') return classifyIpv4(bare) === 'public' && bare !== own.ipv4;
  if (!/^[23]/.test(bare)) return false;
  if (!own.ipv6) return true;
  const sameNetwork = new BlockList();
  sameNetwork.addSubnet(own.ipv6, 64, 'ipv6');
  return !sameNetwork.check(bare, 'ipv6');
}

export interface HostUrlParts {
  lan: string[];
  port: number;
  mapping: PortMappingResult | null;
  own: string | null;
  preferredLan: string | null;
  ipv6: string | null;
  fp: string;
}

/**
 * Each address as members dial it, `wss:` naming the certificate's fingerprint `fp`.
 * The typed own address, else the public one with the port the router granted, leads; then the IPv6 address with the
 * bound port (the router does not translate IPv6); then ONE LAN address with the bound port: the route's when it is
 * among them, else the first-ranked. Other adapters (Hyper-V, WSL, VPN) are addresses no friend reaches, and each
 * costs members a failed attempt and a slot in the Space's backup list.
 */
export function hostUrls({ lan, port, mapping, own, preferredLan, ipv6, fp }: HostUrlParts): string[] {
  const chosen = preferredLan && lan.includes(preferredLan) ? [preferredLan] : lan.slice(0, 1);
  const lead = own ?? (mapping?.mapped && mapping.address ? buildLocalSignalingUrl(mapping.address, mapping.externalPort) : null);
  return [
    ...(lead ? [lead] : []),
    ...(ipv6 ? [buildLocalSignalingUrl(ipv6, port)] : []),
    ...chosen.map((address) => buildLocalSignalingUrl(address, port)),
  ].map((url) => withFingerprint(url, fp));
}

/** The windowless tray's first menu line. */
export function hostStatusLine(status: LocalSignalingStatus, served: number): string {
  if (status.running) return `Hosting ${served} ${served === 1 ? 'Space' : 'Spaces'}`;
  return status.error ?? 'Nothing to host';
}

export function reachOf(running: boolean, mappingOn: boolean, mapping: PortMappingResult | null): HostReach {
  if (!running || !mappingOn) return 'off';
  if (!mapping) return 'checking';
  if (!mapping.mapped) return 'unmapped';
  return mapping.address ? 'internet' : 'lan';
}
