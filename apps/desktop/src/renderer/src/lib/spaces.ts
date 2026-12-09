import { DEFAULT_ROOMS, fingerprintOf, hostRanks, isPrivateNetworkEndpoint, normalizeEndpoint, ownerHead, ownerStatement, resolveEndpoints, withFingerprint, type CommunityServer, type SpaceInfo, type SpaceSwitch } from '@chickadee/shared';
import { newSpaceKey } from './chatCrypto';
import { identityOf } from './identity';
import { leaveRoom } from './currentRoom';
import { offerLaunchOnStartup, refreshLocalHost } from './localHost';
import { emit } from './outbox';
import { SPACE_UNOPENED } from './peerBoxes';
import { onBackupHost, readPresence } from './presence';
import { readSetting, store, writeSetting } from './settings';
import { generateSpaceId, moveById } from './spaceOps';
import { sealSpaceRecord } from './spaceCipher';
import { writeLedger } from './spaceLedger';
import { adoptSpaceKey, parseInviteCode } from './spaceKey';
import { patchSpace, readSpace } from './spaceRecord';
import { decideSpaceEdit, ownerSend, type SpaceEdit } from './spaceSync';
import { verifySpace, type SpaceVerifyResult } from './verifySpace';
import { threadPrefKey } from './whisper';

/** Result of a create/join attempt. A probe's answer (`'not-found'`, `'unreachable'`, …) comes from a new id, or a known one whose code names new servers. */
export type AddSpaceResult = { ok: true } | { ok: false; reason: Exclude<SpaceVerifyResult, 'exists'> | 'newer' | 'no-server' | 'host-failed' };

/** The banner is create-only. A create's `server` and `backups` are `setSpaceServer`'s choice. */
export type SpaceDraft =
  | { action: 'create'; name: string; server: 'here' | string; backups?: string[]; joinSecret?: string; bannerDataUrl?: string }
  | { action: 'join'; code: string; customSignalingUrl?: string; joinSecret?: string };

/** The ordered walk (see shared/resolveEndpoints); empty when the Space names no server. A not-yet-known Space has no backups: they arrive once joined. */
export function endpointsFor(spaceUrl: string | undefined, fallbackUrls?: readonly string[]): string[] {
  return resolveEndpoints({ spaceUrl, fallbackUrls });
}

/**
 * The pin and backups a code's probed servers give: an address of the code's first host that answered, a LAN one first,
 * so a LAN member never depends on the router looping the public address back, and a later host's LAN address never
 * outranks the first host; else the first that answered. The rest are backups, in code order.
 */
function pinFrom(serverUrls: readonly string[], found: readonly string[]): { customSignalingUrl: string; fallbackSignalingUrls: string[] } {
  const fp = fingerprintOf(serverUrls[0] ?? '');
  const first = found.filter((url) => fingerprintOf(url) === fp);
  const pin = first.find(isPrivateNetworkEndpoint) ?? first[0] ?? found[0]!;
  return { customSignalingUrl: pin, fallbackSignalingUrls: serverUrls.filter((url) => url !== pin) };
}

/**
 * Where a pasted code (or a typed server) says a Space already held now lives, once a probe finds it there; null when
 * it names nothing the record lacks, or the Space is hosted here, whose addresses are this PC's own.
 */
async function repinned(
  known: SpaceInfo,
  serverUrls: readonly string[] | undefined,
  typed: string | undefined,
  joinSecret: string | undefined,
): Promise<{ patch: Partial<SpaceInfo> } | { reason: Exclude<SpaceVerifyResult, 'exists'> } | null> {
  if (known.hosted) return null;
  const held = new Set([known.customSignalingUrl, ...(known.fallbackSignalingUrls ?? [])].map((url) => normalizeEndpoint(url ?? '')));
  const candidates = typed !== undefined ? [typed] : serverUrls ?? [];
  if (!candidates.some((url) => !held.has(normalizeEndpoint(url)))) return null;
  const { result, found } = await verifySpace(known.id, candidates, joinSecret ?? known.joinSecret);
  if (result !== 'exists') return { reason: result };
  return { patch: typed !== undefined ? { customSignalingUrl: typed } : pinFrom(candidates, found) };
}

/** Loopback for a hosted Space, even before a port is chosen: an unconnectable pin beats no pin, which names no server. */
export function spaceEndpoint(space: Pick<SpaceInfo, 'hosted' | 'customSignalingUrl'> | undefined, hostPort = readSetting('hostPort')): string | undefined {
  return space?.hosted ? withFingerprint(`wss://127.0.0.1:${hostPort}`, readSetting('hostTls').fp) : space?.customSignalingUrl;
}

/** The first address of the Space's rank-0 host: the one `receiveBackups` takes a whole list from. */
export function homeOf(space: SpaceInfo | undefined): string {
  return hostRanks(endpointsFor(spaceEndpoint(space), space?.fallbackSignalingUrls), space?.ledger?.hosts)[0]?.[0] ?? '';
}

/** A Space this PC backs up reaches its own host over loopback, as a hosted one does, never through the router. */
export function ownHostOnLoopback(urls: readonly string[]): string[] {
  const fp = readSetting('hostTls').fp;
  const loopback = withFingerprint(`wss://127.0.0.1:${readSetting('hostPort')}`, fp);
  let placed = false;
  return urls.flatMap((url) => (fingerprintOf(url) !== fp ? [url] : placed ? [] : ((placed = true), [loopback])));
}

export type Where = 'here' | 'community' | 'custom' | 'none';

export const WHERE_LABEL: Record<Where, string> = { here: 'This PC', community: 'Community', custom: 'Custom', none: 'No server' };

/** undefined: a pinned Space before the community list has answered. */
export function whereItLives(space: Pick<SpaceInfo, 'hosted' | 'customSignalingUrl'>, servers?: readonly CommunityServer[] | null): Where | undefined {
  if (space.hosted) return 'here';
  const url = space.customSignalingUrl;
  if (!url) return 'none';
  if (!servers) return undefined;
  return servers.some((s) => s.url === normalizeEndpoint(url)) ? 'community' : 'custom';
}

function serverFields(server: 'here' | string, backups?: string[]): Partial<SpaceInfo> {
  return server === 'here'
    ? { hosted: true, customSignalingUrl: undefined }
    : { hosted: undefined, customSignalingUrl: server.trim(), ...(backups && { fallbackSignalingUrls: backups }) };
}

/** Where a Space lives is one choice, so hosting it here and pinning a server replace each other. `backups` replace the Space's list for a server picked from Community. */
export function setSpaceServer(spaceId: string, server: 'here' | string, backups?: string[]): void {
  patchSpace(spaceId, serverFields(server, backups));
  if (server === 'here') {
    offerLaunchOnStartup();
    void refreshLocalHost();
  }
}

/** This PC's offer to back the Space up; like hosting, it helps only while Chickadee runs. */
export function setBackupHost(spaceId: string, on: boolean): void {
  patchSpace(spaceId, { backupHost: on ? true : undefined });
  if (on) offerLaunchOnStartup();
}

/** Creates or joins a Space by invite code and makes it the active one. */
export async function addSpace(draft: SpaceDraft): Promise<AddSpaceResult> {
  const { joinSecret } = draft;
  let customSignalingUrl = draft.action === 'join' ? draft.customSignalingUrl : undefined;
  let backups: string[] = [];
  const userId = store.getUserId();
  let spaceId: string;
  let spaceName: string;
  let spaceKey: string | undefined;

  if (draft.action === 'create') {
    const name = draft.name.trim();
    if (!name) return { ok: true };
    spaceId = generateSpaceId();
    spaceName = name;
    spaceKey = newSpaceKey();
    ({ customSignalingUrl, fallbackSignalingUrls: backups = [] } = serverFields(draft.server, draft.backups));
  } else {
    const code = parseInviteCode(draft.code);
    if (code.newer) return { ok: false, reason: 'newer' };
    ({ spaceId, spaceKey } = code);
    if (!spaceId) return { ok: false, reason: 'not-found' };
    // A server typed in the dialog wins over the code's whole list; the seeded backups are replaced by the owner's at the first welcome.
    if (customSignalingUrl === undefined) {
      [customSignalingUrl, ...backups] = code.serverUrls ?? [];
    }
    // Already a known (locally-persisted) space: switch to it; the server
    // resurrects it, seeding its room list from ours if it has none. Gated on existence only when the code names
    // servers the record lacks, which is how a member learns a host's new address or certificate after missing it.
    // A code with a key is how a member picks up the key the owner minted later.
    const known = readSpace(spaceId);
    if (known) {
      const moved = await repinned(known, code.serverUrls, draft.customSignalingUrl, joinSecret);
      if (moved && 'reason' in moved) return { ok: false, reason: moved.reason };
      // The record can go while the probe runs (a kick, a move); switching to it would join its id with no way to reach it.
      if (!readSpace(spaceId)) return { ok: false, reason: 'not-found' };
      // The user's word, after a server named an owner this record cannot follow: the pin resets, as on a first join.
      const unpin = spaceId === readSetting('activeSpaceId') && readPresence().ownerMismatch ? { ownerId: undefined, ownerChain: undefined } : {};
      // A changed pinned server rejoins (useSpaces), and a changed backup list retries a waiting walk at once (useSignaling).
      patchSpace(spaceId, { ...unpin, ...moved?.patch });
      if (spaceKey) void adoptSpaceKey(spaceId, spaceKey, userId, spaceId !== readSetting('activeSpaceId'));
      switchSpace(spaceId);
      return { ok: true };
    }
    // Brand-new id: confirm the server knows this space before joining,
    // so a typo'd code doesn't silently spin up a new empty space.
    const endpoints = endpointsFor(customSignalingUrl, backups);
    // A code that names no server leaves nothing to walk.
    if (endpoints.length === 0) return { ok: false, reason: 'no-server' };
    const { result, found } = await verifySpace(spaceId, endpoints, joinSecret);
    if (result !== 'exists') return { ok: false, reason: result };
    if (code.serverUrls && draft.customSignalingUrl === undefined) {
      ({ customSignalingUrl, fallbackSignalingUrls: backups } = pinFrom(code.serverUrls, found));
    }
    // Nothing in the code names the Space: its name and rooms come sealed in the welcome.
    spaceName = SPACE_UNOPENED.name!;
  }

  const newSpace: SpaceInfo = {
    id: spaceId,
    name: spaceName,
    rooms: draft.action === 'create' ? DEFAULT_ROOMS : [],
    customSignalingUrl,
    ...(backups.length ? { fallbackSignalingUrls: backups } : {}),
    joinSecret,
    // No `set-banner` or `claim-ownership` send: the join payload carries the
    // record's banner and owner, and handleJoin seeds both into an empty Space.
    // A joiner's key is not here: it waits for a member to vouch for it, like any pasted key.
    ...(draft.action === 'create'
      ? { spaceKey, ownerId: userId, ...(draft.bannerDataUrl ? { bannerDataUrl: draft.bannerDataUrl } : {}) }
      : { sealed: ['name' as const] }),
  };
  const hosted = draft.action === 'create' && draft.server === 'here';
  writeSetting('spaces', [...readSetting('spaces'), hosted ? { ...newSpace, hosted: true } : newSpace]);
  if (draft.action === 'join' && spaceKey) void adoptSpaceKey(spaceId, spaceKey, userId, true);
  // Sealed before the join, which seeds a new Space's server from these boxes.
  else await sealSpaceRecord(spaceId);
  if (hosted && !(await refreshLocalHost()).running) {
    writeSetting('spaces', readSetting('spaces').filter((s) => s.id !== spaceId));
    return { ok: false, reason: 'host-failed' };
  }
  if (hosted) offerLaunchOnStartup();
  switchSpace(spaceId);
  return { ok: true };
}

/** Connected, and to this Space: an owner command acts on the Space of the connection that sends it. */
export function isSpaceLive(spaceId: string): boolean {
  return readPresence().status === 'connected' && readSetting('activeSpaceId') === spaceId;
}

/** Saves an edit to a Space's record; `decideSpaceEdit` says what reaches the server, and when: here, once sealed. */
export function editSpace(spaceId: string, edit: SpaceEdit): void {
  const space = readSpace(spaceId);
  if (!space) return;
  const { patch, send } = decideSpaceEdit(space, edit, isSpaceLive(spaceId) && !onBackupHost(readPresence()));
  patchSpace(spaceId, patch);
  if (send.length === 0) return;
  void sealSpaceRecord(spaceId).then(() => {
    const sealed = readSpace(spaceId);
    if (!sealed || !isSpaceLive(spaceId)) return;
    for (const field of send) {
      const message = ownerSend(sealed, field);
      if (message) emit(message);
    }
  });
}

export function claimOwnership(spaceId: string): void {
  if (isSpaceLive(spaceId)) emit({ type: 'claim-ownership' });
}

// Removal is local-only either way (the server is in-memory and other
// members' persisted lists resurrect the Space): confirmation happens
// in Space Settings or the Space menu before this is ever called.
//
// Leaving the active Space lands in the no-Space state even when others
// remain: joining opens a socket and rebuilds the mesh, so it stays something
// the user does deliberately from the space menu, never a side effect of
// leaving somewhere else.
//
// `keepHistory`: a move re-keys the saved chat logs under the new id later, and a kick or ban can be undone
// (`Refusal.keepsHistory`), so a clear sent now would erase what comes back.
export function deleteSpace(spaceId: string, { keepHistory = false } = {}): void {
  // Before the record goes: the sealed profile mirrors would read its key as gone and blank our name on the still-open socket.
  if (spaceId === readSetting('activeSpaceId')) switchSpace(null);
  writeSetting('spaces', readSetting('spaces').filter((s) => s.id !== spaceId));
  // A Space added back later must not come back already sharing a folder.
  const { [spaceId]: sharedHere, ...sharedElsewhere } = readSetting('sharedFolderSpaces');
  if (sharedHere) writeSetting('sharedFolderSpaces', sharedElsewhere);
  const prefix = threadPrefKey(spaceId, '');
  const prefs = Object.entries(readSetting('whisperThreadPrefs'));
  if (prefs.some(([key]) => key.startsWith(prefix))) {
    writeSetting('whisperThreadPrefs', Object.fromEntries(prefs.filter(([key]) => !key.startsWith(prefix))));
  }
  if (!keepHistory) void window.chickadee?.chatHistory?.clear({ spaceId });
}

/** A move carries the Space-keyed settings to the new id, leaving none under the old one. */
export function rekeySpaceSettings(from: string, to: string): void {
  const { [from]: shared, ...sharedElsewhere } = readSetting('sharedFolderSpaces');
  if (shared) writeSetting('sharedFolderSpaces', { ...sharedElsewhere, [to]: shared });
  const prefix = threadPrefKey(from, '');
  const prefs = Object.entries(readSetting('whisperThreadPrefs'));
  if (prefs.some(([key]) => key.startsWith(prefix))) {
    writeSetting('whisperThreadPrefs', Object.fromEntries(prefs.map(([key, pref]) => [key.startsWith(prefix) ? threadPrefKey(to, key.slice(prefix.length)) : key, pref])));
  }
}

/**
 * `null` is the no-Space state (Disconnect): connected nowhere, the Space kept, the sidebar showing SpaceHome.
 * `keepRoom` lands the next Space's join in the current room, as a move does, and sends nothing on the old socket.
 */
export function switchSpace(spaceId: string | null, { keepRoom = false } = {}): void {
  if (!keepRoom) leaveRoom();
  writeSetting('activeSpaceId', spaceId);
}

/** Local only: the stored order is this client's own, so it reaches no server or peer. */
export function reorderSpace(id: string, beforeId: string | null): void {
  writeSetting('spaces', moveById(readSetting('spaces'), id, beforeId));
}

export function setSpaceSwitch(name: SpaceSwitch, on: boolean): void {
  writeLedger((l) => ({ ...l, switches: { ...l.switches, [name]: on } }));
}

/** Signed for the record's next generation, which every member follows from the owner they hold. */
export async function transferOwnership(toUserId: string): Promise<void> {
  const spaceId = readSetting('activeSpaceId');
  const space = readSpace(spaceId);
  if (!spaceId || !space) return;
  const gen = ownerHead(store.getUserId(), space.ownerChain).gen + 1;
  const sig = await identityOf(store.getUserId(), readSetting('identitySeed')).sign(ownerStatement(spaceId, gen, toUserId));
  if (readSetting('activeSpaceId') === spaceId) emit({ type: 'transfer-ownership', toUserId, sig });
}

export function unbanUser(userId: string): void {
  writeLedger((l) => ({ ...l, bans: l.bans.filter((b) => b.userId !== userId) }));
}

export function saveSpaceFallbacks(urls: string[]): void {
  emit({ type: 'set-space-fallbacks', urls });
}
