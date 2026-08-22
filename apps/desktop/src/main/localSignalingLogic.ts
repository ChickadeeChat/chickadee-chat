/**
 * Pure decisions for the embedded local signaling server.
 *
 * Deliberately free of any Electron or node:net import so it's unit-testable in
 * the vitest/Linux CI environment — the same split as windowSize.ts,
 * hotkeyLogic.ts and screenShareLogic.ts. The wiring (binding a port, reading
 * os.networkInterfaces) lives in localSignaling.ts.
 */

/** Default port for the embedded server: the same one the dev server uses. */
export const DEFAULT_LOCAL_SIGNALING_PORT = 8080;

/**
 * How many ports to try past the requested one before giving up. 8080 is a
 * common default that a dev server, another Chickadee instance or an
 * unrelated app may already hold, and failing outright there would be a
 * confusing dead end for a feature whose whole job is to be the fallback.
 */
export const PORT_SCAN_ATTEMPTS = 10;

/** The ports to try, in order, when asked to bind `preferred`. */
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

/** True for a port number that can actually be bound (a non-ephemeral TCP port). */
export function isUsablePort(port: unknown): port is number {
  return typeof port === 'number' && Number.isInteger(port) && port > 0 && port <= 65_535;
}

/** One network interface entry, in the shape `os.networkInterfaces()` returns. */
export interface NetworkInterfaceLike {
  address: string;
  family: string | number;
  internal: boolean;
}

/**
 * LAN addresses to offer as the shareable URL, best candidate first.
 *
 * IPv4 only, and loopback/internal excluded: the point is an address a DIFFERENT
 * machine can reach, so 127.0.0.1 is exactly the wrong answer even though it is
 * the one that always works locally.
 *
 * Ordering matters because a Windows box routinely has several: a real Wi-Fi or
 * Ethernet address plus virtual adapters from Hyper-V, WSL, VirtualBox, VPNs.
 * Private ranges a home router hands out (192.168.x, 10.x, 172.16-31.x) rank
 * above anything else, and 169.254.x link-local ranks last — that address means
 * DHCP failed, so it is a sign of a broken interface rather than a usable one.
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

/** The URL to hand to peers for a server bound on `address:port`. */
export function buildLocalSignalingUrl(address: string, port: number): string {
  return `ws://${address}:${port}`;
}
