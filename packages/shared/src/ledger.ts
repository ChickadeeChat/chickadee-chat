import { isIdentityKey, sanitizeIdentityProof } from './identity';
import type { BannedUser } from './protocol';
import { sanitizeBanList, sanitizeSignalingEndpoints } from './spaceSanitize';
import type { SpaceInfo } from './settings';
import { sanitizeFingerprint } from './signalingEndpoints';
import { SPACE_SWITCH_NAMES, sanitizeSpaceSwitches, type SpaceSwitches } from './spaceSwitches';

/** The primary and three backups, each up to three addresses, so every host fits MAX_SPACE_FALLBACKS. */
export const MAX_SPACE_HOSTS = 4;
/** A host's own addresses: its typed or public IPv4 one, its IPv6 one and one LAN one. */
export const MAX_HOST_ADDRESSES = 3;

/** A member's PC, named by its identity and its certificate (its addresses change daily), or a fixed server by its address. */
export type LedgerHost = { userId: string; fp: string } | { url: string };

/**
 * The owner's signed, numbered record of a Space's hosts, bans and switches. It is ordered by (`gen`, `rev`) and adopted
 * only upward, so any member can carry it to any server, and a server can withhold it but never forge or roll it back.
 */
export interface SpaceLedger {
  /** The owner generation that signed it. */
  gen: number;
  rev: number;
  hosts: LedgerHost[];
  bans: BannedUser[];
  switches: SpaceSwitches;
  sig: string;
}

/** Whether the ledger grants this `{ userId, fp }` as one of the Space's hosts: identity and certificate both. */
export function ledgerGrants(ledger: SpaceLedger | undefined, userId: string, fp: string): boolean {
  return !!ledger?.hosts.some((h) => 'userId' in h && h.userId === userId && h.fp === fp);
}

/** Whether this PC's in-app server serves the Space: hosted here, or offered as a backup and granted by the owner's ledger. */
export function servesSpace(space: Pick<SpaceInfo, 'hosted' | 'backupHost' | 'ledger'>, userId: string, fp: string): boolean {
  return !!space.hosted || (!!space.backupHost && ledgerGrants(space.ledger, userId, fp));
}

export type BackupListWriter = 'owner' | 'here' | 'hosts';

/** Who writes the Space's backup list: the granted hosts once the ledger lists any, else this PC for a Space it hosts, else the owner. */
export function backupListWriter(space: Pick<SpaceInfo, 'hosted' | 'ledger'>): BackupListWriter {
  return space.ledger?.hosts.length ? 'hosts' : space.hosted ? 'here' : 'owner';
}

/** Whether this `{ userId, fp }` is the Space's primary host, rank 0 of the ledger; a Space whose ledger lists none is primary on whichever PC hosts it. */
export function isPrimaryHost(ledger: SpaceLedger | undefined, hosted: boolean, userId: string, fp: string): boolean {
  if (!ledger?.hosts.length) return hosted;
  const first = ledger.hosts[0]!;
  return 'userId' in first && first.userId === userId && first.fp === fp;
}

/** The hosts with this member's PC first and the rest in order; null when it is not listed or already leads. */
export function promoteHost(hosts: readonly LedgerHost[], userId: string): LedgerHost[] | null {
  const at = hosts.findIndex((h) => 'userId' in h && h.userId === userId);
  return at <= 0 ? null : [hosts[at]!, ...hosts.slice(0, at), ...hosts.slice(at + 1)];
}

/** The hosts with `grant` added, the owner's `own` host put at the head when unlisted; 'taken' when that member or certificate is listed, 'full' at MAX_SPACE_HOSTS. */
export function grantHost(hosts: readonly LedgerHost[], own: { userId: string; fp: string }, grant: { userId: string; fp: string }): LedgerHost[] | 'taken' | 'full' {
  const listed = hosts.some((h) => 'userId' in h && h.userId === own.userId) ? hosts : [own, ...hosts];
  // One certificate is one host: a second grant under it would race its holder's addresses as that host's.
  if (listed.some((h) => 'userId' in h && (h.userId === grant.userId || h.fp === grant.fp))) return 'taken';
  return listed.length >= MAX_SPACE_HOSTS ? 'full' : [...listed, grant];
}

const count = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

function sanitizeLedgerHost(value: unknown): LedgerHost | null {
  if (!value || typeof value !== 'object') return null;
  const { userId, fp, url } = value as Record<string, unknown>;
  if (url !== undefined) {
    const [clean] = sanitizeSignalingEndpoints([url]);
    return clean ? { url: clean } : null;
  }
  const cert = sanitizeFingerprint(fp);
  return isIdentityKey(userId) && cert ? { userId, fp: cert } : null;
}

/** A ledger in shape, its signature still unchecked; a dropped entry changes what it signs, so verification refuses it. */
export function sanitizeLedger(value: unknown): SpaceLedger | null {
  if (!value || typeof value !== 'object') return null;
  const { gen, rev, hosts, bans, switches, sig } = value as Record<string, unknown>;
  const proof = sanitizeIdentityProof(sig);
  if (!count(gen) || !count(rev) || !proof) return null;
  return {
    gen,
    rev,
    hosts: (Array.isArray(hosts) ? hosts.slice(0, MAX_SPACE_HOSTS) : []).flatMap((h) => sanitizeLedgerHost(h) ?? []),
    bans: sanitizeBanList(bans),
    switches: sanitizeSpaceSwitches(switches),
    sig: proof,
  };
}

/** What the owner signs: tuples in a fixed order, so every party builds the same bytes from the same sanitized ledger. */
export function ledgerStatement(spaceId: string, ledger: Omit<SpaceLedger, 'sig'>): string {
  return JSON.stringify([
    'chickadee/space-ledger/v1',
    spaceId,
    ledger.gen,
    ledger.rev,
    ledger.hosts.map((h) => ('url' in h ? [h.url] : [h.userId, h.fp])),
    ledger.bans.map((b) => [b.userId, b.nameBox]),
    SPACE_SWITCH_NAMES.filter((name) => ledger.switches[name] !== undefined).map((name) => [name, ledger.switches[name]]),
  ]);
}

/** Whether `next` replaces `held`: a later owner generation, or a later revision of the same one. */
export function ledgerAbove(next: Pick<SpaceLedger, 'gen' | 'rev'>, held: Pick<SpaceLedger, 'gen' | 'rev'> | null | undefined): boolean {
  return !held || next.gen > held.gen || (next.gen === held.gen && next.rev > held.rev);
}

/** What a granted host signs to publish its own addresses (sanitized, as the server parses them); `seq` is a millisecond clock, the highest kept. */
export function hostAddressStatement(spaceId: string, fp: string, seq: number, urls: readonly string[]): string {
  return JSON.stringify(['chickadee/host-addresses/v1', spaceId, fp, seq, urls]);
}
