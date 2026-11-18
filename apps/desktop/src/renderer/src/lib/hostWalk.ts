import { endpointHost, hostRanks, type LedgerHost } from '@chickadee/shared';
import { FAILOVER_HOLD_MS } from './reconnectPolicy';

/** The next host to try, wrapping within 0..min(ceiling, count - 1). */
export function nextHostIndex(current: number, count: number, ceiling: number): number {
  const top = Math.min(ceiling, count - 1);
  return top <= 0 || current >= top ? 0 : current + 1;
}

export interface HostDial {
  addresses: string[];
  /** The address that welcomed us, when the first retry after its drop should dial it alone; '' to race `addresses`. */
  stayUrl: string;
  usingFallback: boolean;
}

export interface HostRetry {
  /** The first address of the host the next connect tries ('' with none). */
  trying: string;
  all: string[];
  usingFallback: boolean;
  /** Where the retry rotated to, null when it stays on the host that welcomed us. */
  rotated: { host: number; of: number } | null;
}

/**
 * Which of a Space's ranked hosts a connection is on and where it goes next (see CONTEXT.md, Host). The hook reports
 * what happened and dials what this answers; it owns the sockets and timers.
 */
export interface HostWalk {
  /** A new session: the lists are read at every answer, never here, so an owner's backup edit reaches the walk without a rejoin. */
  start: (signalingUrls: () => readonly string[], ledgerHosts: () => readonly LedgerHost[]) => void;
  /** The host to dial next, null when the Space lists none. */
  next: () => HostDial | null;
  welcomed: (url: string) => void;
  dropped: (now: number) => void;
  retry: (now: number) => HostRetry;
  /** The hosts ranked above the one that welcomed us: none on the top host, or once a lock has refused a fail-back. */
  above: () => string[][];
  failBack: (rank: number) => void;
  /** True when the refused join was a fail-back, which then returns to the backup that welcomed us. */
  lockRefused: () => boolean;
  /** What a record edit changed against the list the last connect walked. */
  changed: () => 'pin' | 'list' | null;
}

export function createHostWalk(): HostWalk {
  let urls: () => readonly string[] = () => [];
  let ledger: () => readonly LedgerHost[] = () => [];
  let index = 0;
  // The address that last welcomed this session ('' after start), and when that socket dropped: the hold-down runs from the drop.
  let welcomedUrl = '';
  let droppedAt: number | null = null;
  // Armed by a welcome, spent by the next connect: the first retry after that socket drops dials the address that welcomed it.
  let stayOnce = false;
  // Set while a fail-back join is under way; a primary whose lock refuses it (its roster forgot us while we were on a
  // backup) sends us back there, and no fail-back is tried again this session, since every one would be refused the same way.
  let failingBack = false;
  let lockedAbove = false;
  // The list the last connect walked, so a record edit while a retry waits can tell whether it brought new servers.
  let walked: readonly string[] = [];

  const hosts = (): string[][] => hostRanks(urls(), ledger());
  // The welcomed address's host in the walk as it stands now, -1 before a welcome: a re-pin or a newer ledger can re-rank it.
  const rankOf = (ranked: readonly (readonly string[])[]): number =>
    ranked.findIndex((addresses) => addresses.some((address) => endpointHost(address) === endpointHost(welcomedUrl)));

  return {
    start(signalingUrls, ledgerHosts) {
      urls = signalingUrls;
      ledger = ledgerHosts;
      index = 0;
      welcomedUrl = '';
      droppedAt = null;
      stayOnce = false;
      failingBack = false;
      lockedAbove = false;
    },
    next() {
      const ranked = hosts();
      walked = ranked.flat();
      // The list can shrink between attempts.
      if (index >= ranked.length) index = 0;
      const addresses = ranked[index];
      if (!addresses) return null;
      const stayUrl = stayOnce && addresses.includes(welcomedUrl) ? welcomedUrl : '';
      stayOnce = false;
      return { addresses, stayUrl, usingFallback: index > 0 };
    },
    welcomed(url) {
      welcomedUrl = url;
      droppedAt = null;
      failingBack = false;
      stayOnce = true;
    },
    dropped(now) {
      if (stayOnce && droppedAt === null) droppedAt = now;
    },
    retry(now) {
      // Rotate on every failed attempt rather than after the burst is exhausted:
      // that burst runs ~85s, and waiting it out before trying the second host
      // would defeat the point of configuring one. Wrapping means the burst keeps
      // cycling the list, so a host that recovers mid-outage gets picked up.
      // Two exceptions keep us with the host that welcomed us, since a blip of our own
      // (a Wi-Fi roam, a laptop waking) or its restart says nothing against it, and landing
      // on a backup alone would take us out of everyone else's call: the first retry dials
      // its address (stayOnce, spent by next), and for FAILOVER_HOLD_MS no lower-ranked host is tried.
      const ranked = hosts();
      let rotated: HostRetry['rotated'] = null;
      if (!stayOnce) {
        const welcomed = rankOf(ranked);
        const held = welcomed >= 0 && droppedAt !== null && now - droppedAt < FAILOVER_HOLD_MS;
        index = nextHostIndex(index, ranked.length, held ? welcomed : ranked.length - 1);
        if (ranked.length > 1) rotated = { host: index, of: ranked.length };
      }
      return { trying: ranked[index]?.[0] ?? '', all: ranked.flat(), usingFallback: index > 0, rotated };
    },
    above() {
      if (lockedAbove) return [];
      const ranked = hosts();
      return ranked.slice(0, Math.max(rankOf(ranked), 0));
    },
    failBack(rank) {
      stayOnce = false;
      index = rank;
      failingBack = true;
    },
    lockRefused() {
      if (!failingBack) return false;
      failingBack = false;
      lockedAbove = true;
      index = Math.max(rankOf(hosts()), 0);
      stayOnce = true;
      return true;
    },
    changed() {
      const now = hosts().flat();
      if (walked[0] !== undefined && now[0] !== walked[0]) return 'pin';
      return now.join(' ') !== walked.join(' ') ? 'list' : null;
    },
  };
}
