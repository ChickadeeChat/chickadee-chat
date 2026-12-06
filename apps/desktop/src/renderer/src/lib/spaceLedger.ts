import { MAX_PERSON_LIST, SPACE_SWITCH_NAMES, fingerprintOf, grantHost, isIdentityKey, ledgerAbove, ledgerStatement, ownerHead, promoteHost, type BannedUser, type SpaceInfo, type SpaceLedger } from '@chickadee/shared';
import { identityOf, signedBy } from './identity';
import type { SeenSpacePresence } from './peerBoxes';
import { emit } from './outbox';
import { readPresence } from './presence';
import { readSetting, store } from './settings';
import { ownsSpace, patchSpace, readSpace } from './spaceRecord';
import { showToast } from './toasts';
import { CloudOff } from 'lucide-react';

type LedgerBody = Pick<SpaceLedger, 'hosts' | 'bans' | 'switches'>;

/** The Space whose current connection announced that its server takes ledgers. */
let ledgerSpace: string | null = null;
/** Writes run one after another, so two quick ones never build on the same base. */
let writes: Promise<void> = Promise.resolve();

/** The record's owner and generation; none without an owner who can sign. */
function headOf(spaceId: string): { ownerId: string; gen: number } | null {
  const space = readSpace(spaceId);
  return space?.ownerId && isIdentityKey(space.ownerId) ? ownerHead(space.ownerId, space.ownerChain) : null;
}

/** Keeps a ledger only when the owner the record pins signed it at their generation and it is above the held one. */
export async function receiveLedger(spaceId: string, ledger: SpaceLedger): Promise<void> {
  const head = headOf(spaceId);
  if (!head || ledger.gen !== head.gen || !ledgerAbove(ledger, readSpace(spaceId)?.ledger)) return;
  if (!(await signedBy(head.ownerId, ledgerStatement(spaceId, ledger), ledger.sig))) return;
  if (ledgerAbove(ledger, readSpace(spaceId)?.ledger)) patchSpace(spaceId, { ledger });
}

/** A fresh join's welcome: `held` is undefined from a server that takes no ledgers, null from one holding none. */
export async function syncLedger(spaceId: string, held: SpaceLedger | null | undefined): Promise<void> {
  ledgerSpace = held === undefined ? null : spaceId;
  if (held === undefined) return;
  if (held) await receiveLedger(spaceId, held);
  const space = readSpace(spaceId);
  const head = headOf(spaceId);
  if (!space || !head || readSetting('activeSpaceId') !== spaceId) return;
  const mine = space.ledger;
  if (mine?.gen === head.gen) {
    if (ledgerAbove(mine, held)) emit({ type: 'seed-ledger', ledger: mine });
  // Not writeLedger: inside the welcome's listener presence still shows the status from before it.
  } else if (ownsSpace(space)) queue(spaceId, (body) => body);
}

/** Signs and sends a change as the owner; while this connection cannot take a ledger, says so instead. */
export function writeLedger(change: (body: LedgerBody) => LedgerBody | null): void {
  const spaceId = readSetting('activeSpaceId');
  if (!spaceId || !ownsSpace(readSpace(spaceId))) return;
  if (readPresence().status !== 'connected') return showToast('Not saved · reconnecting', { icon: CloudOff });
  if (ledgerSpace !== spaceId || !headOf(spaceId)) return showToast("Not saved · this Space's server is out of date", { icon: CloudOff });
  queue(spaceId, change);
}

/** The owner's ban as a ledger write, at the server's own cap; a ban removes a backup host's grant in the same write. */
export function writeBan(userId: string): void {
  writeLedger((l) => {
    if (l.bans.length >= MAX_PERSON_LIST || l.bans.some((b) => b.userId === userId)) return null;
    const { spacePresence, peers } = readPresence();
    const nameBox = spacePresence.find((p) => p.peer.userId === userId)?.peer.nameBox ?? peers.find((p) => p.userId === userId)?.nameBox ?? '';
    return { ...l, bans: [...l.bans, { userId, nameBox }], hosts: l.hosts.filter((h) => !('userId' in h) || h.userId !== userId) };
  });
}

/** Allows a member's PC as a backup host; the owner's own host enters at the head of the list (rank 0) once anyone is allowed, until `writePrimary` ranks another first. */
export function writeGrant(userId: string, fp: string): void {
  writeLedger((l) => {
    const hosts = grantHost(l.hosts, { userId: store.getUserId(), fp: readSetting('hostTls').fp }, { userId, fp });
    return typeof hosts === 'string' ? null : { ...l, hosts };
  });
}

/**
 * Whether a listed host may become primary: this PC always; a member's PC only while it is online (so it holds the ledger
 * that ranks it first) and has published an address under its certificate, or it would serve a Space nobody can reach.
 */
export function canMakePrimary(space: SpaceInfo, userId: string, spacePresence: readonly SeenSpacePresence[]): boolean {
  if (userId === store.getUserId()) return true;
  const host = space.ledger?.hosts.flatMap((h) => ('userId' in h && h.userId === userId ? [h] : []))[0];
  return (
    !!host &&
    spacePresence.some((p) => p.leftAt === undefined && p.peer.userId === userId) &&
    (space.fallbackSignalingUrls ?? []).some((url) => fingerprintOf(url) === host.fp)
  );
}

/** Makes a granted member's PC the Space's primary host (rank 0), only where `canMakePrimary` allows it. */
export function writePrimary(userId: string): void {
  const space = readSpace(readSetting('activeSpaceId'));
  if (!space || !canMakePrimary(space, userId, readPresence().spacePresence)) return;
  writeLedger((l) => {
    const hosts = promoteHost(l.hosts, userId);
    return hosts ? { ...l, hosts } : null;
  });
}

export function writeRevoke(userId: string): void {
  writeLedger((l) => ({ ...l, hosts: l.hosts.filter((h) => !('userId' in h) || h.userId !== userId) }));
}

/** The owner's ledger for the Space it moves to, signed before the switch: the backup grants follow it, the lock stays behind. */
export async function movedLedger(old: SpaceInfo, spaceId: string, bans: BannedUser[]): Promise<SpaceLedger | undefined> {
  if (!old.ledger?.hosts.length || !ownsSpace(old)) return undefined;
  const unsigned = { gen: 0, rev: Date.now(), hosts: old.ledger.hosts, bans, switches: { ...old.ledger.switches, locked: false } };
  const sig = await identityOf(store.getUserId(), readSetting('identitySeed')).sign(ledgerStatement(spaceId, unsigned));
  return { ...unsigned, sig };
}

function queue(spaceId: string, change: (body: LedgerBody) => LedgerBody | null): void {
  writes = writes.then(() => write(spaceId, change)).catch(() => {});
}

async function write(spaceId: string, change: (body: LedgerBody) => LedgerBody | null): Promise<void> {
  const space = readSpace(spaceId);
  const head = headOf(spaceId);
  if (!space || !head) return;
  // A new generation builds on the last verified ledger: the record's bans and switches are any server's word.
  const base: LedgerBody = space.ledger ?? {
    hosts: [],
    bans: space.bannedUsers ?? [],
    switches: Object.fromEntries(SPACE_SWITCH_NAMES.map((name) => [name, space[name] ?? false])),
  };
  const body = change({ hosts: base.hosts, bans: base.bans, switches: base.switches });
  if (!body) return;
  // A clock floor, so an owner who lost local state can never sign below a copy some server holds.
  const unsigned = { gen: head.gen, rev: Math.max((space.ledger?.rev ?? 0) + 1, Date.now()), ...body };
  const sig = await identityOf(store.getUserId(), readSetting('identitySeed')).sign(ledgerStatement(spaceId, unsigned));
  if (readSetting('activeSpaceId') !== spaceId) return;
  const ledger = { ...unsigned, sig };
  patchSpace(spaceId, { ledger });
  emit({ type: 'set-ledger', ledger });
}
