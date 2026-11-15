/** Free of any Electron or node:net import, so it is testable on the vitest/Linux CI side. The wiring lives in localSignaling.ts. */
import type { HostReach } from '../ipc/channels';
import type { PortMappingResult } from './portMapping';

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

export function buildLocalSignalingUrl(address: string, port: number): string {
  return `ws://${address}:${port}`;
}

/**
 * The typed own address, else the public one with the port the router granted, leads; then ONE LAN address with the
 * bound port: the route's when it is among them, else the first-ranked. Other adapters (Hyper-V, WSL, VPN) are
 * addresses no friend reaches, and each costs members a failed attempt and a slot in the Space's backup list.
 */
export function hostUrls(
  lan: string[],
  port: number,
  mapping: PortMappingResult | null,
  own: string | null = null,
  preferred: string | null = null,
): string[] {
  const chosen = preferred && lan.includes(preferred) ? [preferred] : lan.slice(0, 1);
  const urls = chosen.map((address) => buildLocalSignalingUrl(address, port));
  const lead = own ?? (mapping?.mapped && mapping.address ? buildLocalSignalingUrl(mapping.address, mapping.externalPort) : null);
  return lead ? [lead, ...urls] : urls;
}

export function reachOf(running: boolean, mappingOn: boolean, mapping: PortMappingResult | null): HostReach {
  if (!running || !mappingOn) return 'off';
  if (!mapping) return 'checking';
  if (!mapping.mapped) return 'unmapped';
  return mapping.address ? 'internet' : 'lan';
}
