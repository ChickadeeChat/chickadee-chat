import { KeyRound, Wifi } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import { backupListWriter, fingerprintOf, hostRanks, isLoopbackEndpoint, isSpaceKey, MAX_SPACE_FALLBACKS, parseEndpointList, type SpaceInfo, type SpacePresence } from '@chickadee/shared';
import { usePresence } from '../hooks/usePresence';
import { copyText } from './clipboard';
import { keyMatchesMembers, newSpaceKey } from './chatCrypto';
import { HOSTING_DOWN, onlyLan, readLocalHost, refreshLocalHost } from './localHost';
import { cantConnect, readPresence, subscribePresence } from './presence';
import { playCue } from './sfx';
import { onSettingChange, readSetting, store } from './settings';
import { patchSpace, readSpace } from './spaceRecord';
import { showToast } from './toasts';

const KEY_ACCEPTED_MS = 3000;
let adoptedAt = -Infinity;

/** How long the composer that replaced the key field still says the code was accepted (ms). */
export function keyAcceptedLeft(): number {
  return Math.max(0, adoptedAt + KEY_ACCEPTED_MS - Date.now());
}

/** Whether a member other than `userId` publishes a whisper key, i.e. already holds this Space's key. */
const othersKeyed = (spacePresence: readonly SpacePresence[], userId: string): boolean =>
  spacePresence.some(({ peer }) => peer.userId !== userId && !!peer.whisperKey);

export interface ActiveSpaceKey {
  readonly spaceId: string;
  readonly spaceKey: string;
  readonly pair: string;
}

let active: ActiveSpaceKey | null = null;

/** The active Space's id and key, null without either; the same object while both hold, so `pair` is the one spelling a cache keys on. */
export function activeSpaceKey(): ActiveSpaceKey | null {
  const spaceId = readSetting('activeSpaceId');
  const spaceKey = readSpace(spaceId)?.spaceKey;
  if (!spaceId || !spaceKey) return (active = null);
  if (active?.spaceId !== spaceId || active.spaceKey !== spaceKey) active = { spaceId, spaceKey, pair: `${spaceId}\n${spaceKey}` };
  return active;
}

const keyListeners = new Set<() => void>();
// Apart from `active`: a read between a write and this check must not swallow the change.
let notified = activeSpaceKey();

function checkActiveKey(): void {
  const now = activeSpaceKey();
  if (now === notified) return;
  notified = now;
  for (const listener of keyListeners) listener();
}
onSettingChange('spaces', checkActiveKey);
onSettingChange('activeSpaceId', checkActiveKey);

/** Calls `listener` only when `activeSpaceKey()` changes, not on every write to the Space record. */
export function onActiveSpaceKey(listener: () => void): () => void {
  keyListeners.add(listener);
  return () => keyListeners.delete(listener);
}

/** We hold no key for the active Space while another member publishes one: a room of them would never link to us. */
export function lacksSpaceKey(): boolean {
  return !activeSpaceKey() && othersKeyed(readPresence().spacePresence, store.getUserId());
}

export function useLacksSpaceKey(): boolean {
  const keyed = usePresence((s) => othersKeyed(s.spacePresence, store.getUserId()));
  const key = useSyncExternalStore(onActiveSpaceKey, activeSpaceKey);
  return keyed && !key;
}

// The invite page, its own repo ChickadeeChat/chickadeechat.github.io.
const JOIN_PAGE_URL = 'https://chickadeechat.github.io/';

export interface InviteCode {
  spaceId: string;
  spaceKey?: string;
  /** A join pins the first that answered, a private-network one before a public one; the rest seed its backups. */
  serverUrls?: string[];
  /** A later format's code, which this build cannot read: its `spaceId` is ''. */
  newer?: true;
}

/**
 * An invite code is `<spaceId>#<spaceKey>#<servers>`, the servers only for a Space pinned to one, a comma list of
 * explicit ws:// or wss:// addresses whose unreadable entries are skipped; a bare id (an older code) has no key.
 * Fields after these are a later format's and skipped, and a code that opens with a `v<n>:` tag is a later format
 * whole. These rules are what keep the codes this build hands out growable: v1.0 parsers stay installed.
 * Text with spaces is a whole invite message, which ends with its code (a code holds no whitespace).
 */
export function parseInviteCode(code: string): InviteCode {
  const trimmed = inviteCodeIn(code);
  if (/^v\d+:/i.test(trimmed)) return { spaceId: '', newer: true };
  const [spaceId = '', spaceKey = '', server = ''] = trimmed.split('#');
  const serverUrls = parseEndpointList(server, { explicitScheme: true, max: 1 + MAX_SPACE_FALLBACKS });
  return { spaceId, ...(isSpaceKey(spaceKey) ? { spaceKey } : {}), ...(serverUrls.length ? { serverUrls } : {}) };
}

/**
 * The code in pasted text: the text itself, the last word of an invite message, or what an invite link's
 * `#join=` fragment carries (the invite page's, or the chickadee-chat:// one it opens). A fragment, so the
 * code and its key never reach the page's server.
 */
export function inviteCodeIn(text: string): string {
  const word = text.trim().split(/\s+/).at(-1) ?? '';
  const link = /^[a-z][\w+.-]*:\/\/[^#]*#join=(\S+)$/i.exec(word);
  if (!link) return word;
  try {
    return decodeURIComponent(link[1]!);
  } catch {
    return '';
  }
}

/** The key a code pasted into a joined Space's locked chat carries, or why it carries none. */
function spaceKeyFromCode(code: string, spaceId: string): { spaceKey: string } | { error: string } {
  const parsed = parseInviteCode(code);
  if (parsed.newer) return { error: 'That code needs a newer Chickadee' };
  if (parsed.spaceId !== spaceId) return { error: 'That code is for a different Space' };
  if (!parsed.spaceKey) return { error: 'That code has no key. Ask the Space owner for the full code' };
  return { spaceKey: parsed.spaceKey };
}

/**
 * What Copy Code puts on the clipboard. The owner mints the key of a Space that
 * has none here, since only they can start a code members can decrypt with, but
 * only for the live, connected Space while no other member publishes a whisper
 * key: one who does already holds a key, a second would split the Space's chat,
 * and only the live roster can show that. A member without a key copies the
 * bare id rather than invent a key nobody else holds. Null, after a toast, where
 * the code would be incomplete.
 */
export function inviteCode(space: SpaceInfo, userId: string): string | null {
  let key = space.spaceKey;
  if (!key && userId && space.ownerId === userId) {
    const { status, spacePresence } = readPresence();
    if (readSetting('activeSpaceId') !== space.id || status !== 'connected') {
      showToast('Open this Space to make its full invite code', { icon: KeyRound });
      return null;
    }
    if (othersKeyed(spacePresence, userId)) {
      showToast("Members already hold this Space's key. Ask one for the full invite code and paste it into chat", { icon: KeyRound });
      return null;
    }
    key = newSpaceKey();
    patchSpace(space.id, { spaceKey: key });
  }
  let urls: string[];
  if (space.hosted) {
    // The record's own address is loopback; the code carries what main reports of this PC, then the granted backups once a ledger ranks hosts.
    urls = readLocalHost().urls;
    if (urls.length === 0) {
      showToast(HOSTING_DOWN, { icon: KeyRound });
      return null;
    }
    if (backupListWriter(space) === 'hosts') {
      const own = readSetting('hostTls').fp;
      urls = [...urls, ...(space.fallbackSignalingUrls ?? []).filter((url) => fingerprintOf(url) !== own && !isLoopbackEndpoint(url))];
    }
  } else {
    // A loopback pin names whoever dials it, so it and its backups ride no code.
    const pin = space.customSignalingUrl;
    urls = pin && !isLoopbackEndpoint(pin) ? [pin, ...(space.fallbackSignalingUrls ?? [])].filter((url) => !isLoopbackEndpoint(url)) : [];
  }
  // Ranked by the ledger, so a newcomer pins the rank-0 host.
  urls = hostRanks(urls, space.ledger?.hosts).flat();
  if (space.hosted) urls = urls.slice(0, 1 + MAX_SPACE_FALLBACKS);
  const server = urls.length ? `#${urls.join(',')}` : '';
  return key ? `${space.id}#${key}${server}` : server ? `${space.id}#${server}` : space.id;
}

/** Copies the invite code, or with `withPage` a message naming the Space and the invite page above it; resolves whether anything was copied. */
export async function copyInviteCode(space: SpaceInfo, userId: string, withPage = false): Promise<boolean> {
  // Main reports addresses only when hosting changes, and this PC's network may have changed since.
  if (space.hosted) await refreshLocalHost();
  const code = inviteCode(space, userId);
  if (code === null) return false;
  await copyText(withPage ? `Join “${space.name}” on Chickadee Chat (Windows): ${JOIN_PAGE_URL}#join=${encodeURIComponent(code)}\nInvite code: ${code}` : code);
  if (space.hosted && onlyLan(readLocalHost(), readSetting('hostAddress'))) {
    showToast('Copied · only people on your network can join · see Settings → Connection', { icon: Wifi });
  }
  return true;
}

// A newer paste supersedes an older one, so a join stuck connecting doesn't pile up waits that all adopt and cue when it lands.
let cancelWait: (() => void) | null = null;

/** Resolves true once the join to `spaceId` has its roster, false when that join is abandoned or a newer wait replaces it. */
function rosterArrived(spaceId: string): Promise<boolean> {
  cancelWait?.();
  return new Promise((resolve) => {
    // A new socket starts from an empty roster; a full one before that is the Space being left.
    let fresh = false;
    const settle = (arrived: boolean) => {
      stop();
      if (cancelWait === cancel) cancelWait = null;
      resolve(arrived);
    };
    const cancel = () => settle(false);
    cancelWait = cancel;
    const stop = subscribePresence(() => {
      const state = readPresence();
      // Slowed retries go on, and the one that lands is the join this waits for.
      if (readSetting('activeSpaceId') !== spaceId || cantConnect(state)?.final) settle(false);
      else if (state.spacePresence.length === 0) fresh = true;
      else if (fresh) settle(true);
    });
  });
}

/**
 * Saves a pasted Space key only once a member's whisper key vouches for it, so
 * a mistyped key never unlocks a composer whose lines nobody can open; a key the
 * record already holds is taken as it is.
 * `afterJoin` waits for the roster of the join that the paste started.
 */
export async function adoptSpaceKey(spaceId: string, spaceKey: string, userId: string, afterJoin = false, holdMs = 0): Promise<boolean> {
  if (readSpace(spaceId)?.spaceKey === spaceKey) return true;
  stopVouchWait();
  if (afterJoin && !(await rosterArrived(spaceId))) return false;
  const match = await keyMatchesMembers(spaceKey, spaceId, vouchers(userId));
  if (match) adopt(spaceId, spaceKey, holdMs);
  else if (match === false) showToast(KEY_MISMATCH, { icon: KeyRound });
  else {
    showToast('Chat and calls unlock once a member with this invite code is online', { icon: KeyRound });
    vouchLater(spaceId, spaceKey, userId);
  }
  return !!match;
}

const KEY_MISMATCH = "That key doesn't match this Space. Ask the Space owner for the current code";

const vouchers = (userId: string) => readPresence().spacePresence.map((p) => p.peer).filter((p) => p.userId !== userId && p.whisperKey);

function adopt(spaceId: string, spaceKey: string, holdMs = 0): void {
  playCue('chat-unlocked');
  const unlock = () => {
    adoptedAt = Date.now();
    patchSpace(spaceId, { spaceKey });
  };
  if (holdMs > 0) setTimeout(unlock, holdMs);
  else unlock();
}

// A pasted key nobody online could vouch for, re-checked as members publish keys; memory only, for this app run.
let vouchWait: { spaceId: string; stop: () => void } | null = null;

/** Whether `spaceId`'s locked chat is waiting for a member to vouch for a pasted key. */
export function awaitingVouch(spaceId: string): boolean {
  return vouchWait?.spaceId === spaceId;
}

function stopVouchWait(): void {
  vouchWait?.stop();
  vouchWait = null;
}

function vouchLater(spaceId: string, spaceKey: string, userId: string): void {
  let seen = readPresence().spacePresence;
  let checking = false;
  const wait = {
    spaceId,
    // Presence changes on every speaking edge; only a new Space roster can bring a new voucher.
    stop: subscribePresence(() => {
      const { spacePresence } = readPresence();
      if (readSetting('activeSpaceId') !== spaceId) return stopVouchWait();
      if (checking || spacePresence === seen) return;
      seen = spacePresence;
      const members = vouchers(userId);
      if (members.length === 0) return;
      checking = true;
      void keyMatchesMembers(spaceKey, spaceId, members).then((match) => {
        checking = false;
        if (vouchWait !== wait) return;
        stopVouchWait();
        if (match) adopt(spaceId, spaceKey);
        else showToast(KEY_MISMATCH, { icon: KeyRound });
      });
    }),
  };
  vouchWait = wait;
}

// The key field shows its check before the record unlocks and swaps it away.
const UNLOCK_HOLD_MS = 1000;

/** The key field's submit: resolves whether the active Space took the pasted invite code, toasting why not. */
export function enterInviteCode(code: string): Promise<boolean> {
  const spaceId = readSetting('activeSpaceId');
  if (!spaceId) return Promise.resolve(false);
  const result = spaceKeyFromCode(code, spaceId);
  if ('spaceKey' in result) return adoptSpaceKey(spaceId, result.spaceKey, store.getUserId(), false, UNLOCK_HOLD_MS);
  showToast(result.error, { icon: KeyRound });
  return Promise.resolve(false);
}
