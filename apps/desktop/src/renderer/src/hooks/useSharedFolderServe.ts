import { useEffect, useRef, useState, type RefObject } from 'react';
import type { ClientMessage, PeerId, ServerMessage, SharedFolderFileRef, SpacePresence } from '@chickadee/shared';
import { createSendLink } from '../webrtc/fileTransferLink';
import { formatBytes } from '../webrtc/fileTransferPolicy';
import { openDiskSource } from '../lib/diskSource';
import { notify } from '../lib/notify';
import { readSetting } from '../lib/settings';
import { playCue } from '../lib/sfx';
import { throttleUpload } from '../lib/transferLimits';
import {
  CATALOG_CONCURRENCY,
  MAX_QUEUED_SERVES,
  SERVE_CONCURRENCY,
  audienceFor,
  authorizeRequester,
  takeCatalogSlot,
  trustedViewerIds,
  type RateWindow,
  type ServeVerdict,
} from '../lib/sharedFolderPolicy';
import { useSetting } from './useSetting';
import { recordShareActivity } from './useShareActivity';
import type { TransferCardStore } from './useTransferCards';

type FetchRequest = Extract<ServerMessage, { type: 'shared-folder-fetch-request' }>;
type FetchSignal = Extract<ServerMessage, { type: 'shared-folder-fetch-signal' }>;
type FetchCancel = Extract<ServerMessage, { type: 'shared-folder-fetch-cancel' }>;

export interface SharedFolderServeArgs {
  store: TransferCardStore;
  send: (message: ClientMessage) => void;
  iceServers: RTCIceServer[];
  spacePresenceRef: RefObject<SpacePresence[]>;
  currentSpaceId: string | null;
  /** Sharing is on and main reports the folder ready. */
  live: boolean;
  /** The current Space's owner switched shared folders off. */
  spaceOff: boolean;
  windowFocusedRef: RefObject<boolean>;
}

export interface SharedFolderServe {
  handleRequest: (msg: FetchRequest) => void;
  /** False when the message belongs to none of this client's serves. */
  handleSignal: (msg: FetchSignal) => boolean;
  handleCancel: (msg: FetchCancel) => boolean;
}

/** A requester, and the Space its access was granted in: revocation re-asks that Space. */
interface Grant {
  requestId: string;
  to: PeerId;
  userId: string;
  spaceId: string | null;
}

interface ServeJob extends Grant {
  name: string;
  files: SharedFolderFileRef[];
}

const baseName = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

/**
 * The host side of the shared folder, shaped like useSoundboardServe: a
 * hook-level cap on file jobs across every requester (their queue bounded, and
 * one job per requester), and catalog sends on slots of their own so browsing
 * never waits behind a download.
 */
export function useSharedFolderServe(args: SharedFolderServeArgs): SharedFolderServe {
  const argsRef = useRef(args);
  argsRef.current = args;
  // Built once per mount, like useSharedFolderFetch's.
  const [serve] = useState(() => createSharedFolderServe(args, argsRef));

  // Every input a grant rests on: a change re-asks each one, and ends what no longer holds.
  const [viewers] = useSetting('trustedFolderViewers');
  const [spaces] = useSetting('sharedFolderSpaces');
  useEffect(() => {
    serve.revalidate();
    // revalidate reads these through refs and the store; they are listed to re-run it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewers, spaces, args.live, args.spaceOff, args.currentSpaceId]);

  return serve;
}

function createSharedFolderServe(
  { store, spacePresenceRef, windowFocusedRef }: SharedFolderServeArgs,
  argsRef: RefObject<SharedFolderServeArgs>,
): SharedFolderServe & { revalidate: () => void } {
  const { linksRef, addCard, track, patch, settleCard, linkCallbacks } = store;
  let queue: ServeJob[] = [];
  const activeJobs = new Map<string, ServeJob>();
  const catalogSends = new Map<string, Grant>();
  const ledger = new Map<string, RateWindow>();

  const cancelTo = (to: PeerId, requestId: string, reason: string): void => {
    argsRef.current.send({ type: 'shared-folder-fetch-cancel', to, requestId, reason });
  };

  const verdictFor = (userId: string, spaceId: string | null): ServeVerdict => {
    const { live, spaceOff, currentSpaceId } = argsRef.current;
    return authorizeRequester({
      live,
      // The switch is only known for the Space this client is connected to.
      spaceOff: spaceOff && spaceId === currentSpaceId,
      audience: audienceFor(readSetting('sharedFolderSpaces'), spaceId),
      trustedViewers: trustedViewerIds(readSetting('trustedFolderViewers')),
      requesterUserId: userId,
    });
  };

  const drain = (): void => {
    while (activeJobs.size < SERVE_CONCURRENCY && queue.length > 0) {
      startJob(queue.shift() as ServeJob);
    }
  };

  const startJob = (job: ServeJob): void => {
    const { requestId, to, files } = job;
    const total = files.reduce((sum, f) => sum + f.size, 0);
    activeJobs.set(requestId, job);
    addCard({
      id: requestId,
      direction: 'send',
      peerName: job.name,
      fileName: baseName(files[0].path),
      size: total,
      bytesDone: 0,
      rateBps: 0,
      status: 'connecting',
      ...(files.length > 1 ? { fileIndex: 0, fileCount: files.length } : {}),
    });
    let sentFiles = 0;
    let sentBytes = 0;
    let skipped = 0;
    track(requestId, {
      cancel: (reason) => cancelTo(to, requestId, reason ?? 'cancelled'),
      settled: (status) => {
        activeJobs.delete(requestId);
        recordShareActivity({
          id: requestId,
          at: Date.now(),
          userId: job.userId,
          who: job.name,
          what: baseName(files[0].path),
          files: sentFiles,
          bytes: sentBytes,
          outcome: status === 'done' ? 'done' : status === 'cancelled' ? 'cancelled' : 'error',
        });
        drain();
      },
    });
    const cb = linkCallbacks(requestId, total);
    linksRef.current.set(
      requestId,
      createSendLink({
        transferId: requestId,
        payloads: files.map((f) => () => openDiskSource(f.path, f.size)),
        iceServers: argsRef.current.iceServers,
        throttle: throttleUpload,
        sendSignal: (payload) =>
          argsRef.current.send({ type: 'shared-folder-fetch-signal', to, requestId, ...payload }),
        cb: {
          ...cb,
          onPayload: (index, ok) => {
            if (ok) {
              sentFiles += 1;
              sentBytes += files[index].size;
            } else {
              skipped += 1;
            }
            const next = files[index + 1];
            if (next) patch(requestId, { fileIndex: index + 1, fileName: baseName(next.path) });
          },
          onDone: () => settleCard(requestId, 'done', { bytesDone: sentBytes, ...(skipped ? { skipped } : {}) }),
        },
      }),
    );
    playCue('shared-folder-download');
    if (!windowFocusedRef.current) {
      const what = files.length > 1 ? `${files.length} files` : baseName(files[0].path);
      notify('shared-folder', 'Shared folder', `${job.name} is downloading ${what} (${formatBytes(total)}) from you`);
    }
  };

  const serveCatalog = async (grant: Grant, rev: string | undefined): Promise<void> => {
    const { requestId, to, userId } = grant;
    const catalogs = [...catalogSends.values()];
    if (
      catalogs.length >= CATALOG_CONCURRENCY ||
      catalogs.some((c) => c.userId === userId) ||
      !takeCatalogSlot(ledger, userId, Date.now())
    ) {
      cancelTo(to, requestId, 'busy');
      return;
    }
    // Held across the await, which may be a whole rescan.
    catalogSends.set(requestId, grant);
    const catalog = await window.chickadee?.sharedFolder.catalog(rev).catch(() => null);
    // Revoked, or cancelled by the requester, while main was answering.
    if (!catalogSends.has(requestId)) return;
    if (!catalog || 'unchanged' in catalog) {
      catalogSends.delete(requestId);
      cancelTo(to, requestId, catalog ? 'unchanged' : 'unavailable');
      return;
    }
    const release = (): void => {
      catalogSends.delete(requestId);
      linksRef.current.get(requestId)?.close();
      linksRef.current.delete(requestId);
    };
    linksRef.current.set(
      requestId,
      createSendLink({
        transferId: requestId,
        payloads: [async () => new Blob([catalog.bytes as Uint8Array<ArrayBuffer>])],
        iceServers: argsRef.current.iceServers,
        throttle: throttleUpload,
        sendSignal: (payload) =>
          argsRef.current.send({ type: 'shared-folder-fetch-signal', to, requestId, ...payload }),
        cb: { onProgress: () => {}, onDone: release, onError: release, onPeerCancel: release },
      }),
    );
  };

  const handleRequest = (msg: FetchRequest): void => {
    const presence = spacePresenceRef.current.find((p) => p.peer.id === msg.from && p.leftAt === undefined);
    // Their presence may not have rendered yet; a busy answer is one they retry.
    if (!presence) {
      cancelTo(msg.from, msg.requestId, 'busy');
      return;
    }
    const grant: Grant = {
      requestId: msg.requestId,
      to: msg.from,
      userId: presence.peer.userId,
      spaceId: argsRef.current.currentSpaceId,
    };
    const verdict = verdictFor(grant.userId, grant.spaceId);
    if (verdict !== 'ok') {
      cancelTo(msg.from, msg.requestId, verdict);
      return;
    }
    if (!msg.files) {
      void serveCatalog(grant, msg.rev);
      return;
    }
    const pending = [...activeJobs.values(), ...queue];
    if (pending.some((job) => job.userId === grant.userId) || queue.length >= MAX_QUEUED_SERVES) {
      cancelTo(msg.from, msg.requestId, 'busy');
      return;
    }
    queue.push({ ...grant, name: presence.peer.displayName, files: msg.files });
    drain();
  };

  const handleSignal = (msg: FetchSignal): boolean => {
    const grant = activeJobs.get(msg.requestId) ?? catalogSends.get(msg.requestId);
    if (!grant) return false;
    if (grant.to === msg.from) void linksRef.current.get(msg.requestId)?.handleSignal({ sdp: msg.sdp, candidate: msg.candidate });
    return true;
  };

  const dropCatalog = (requestId: string): void => {
    catalogSends.delete(requestId);
    linksRef.current.get(requestId)?.close();
    linksRef.current.delete(requestId);
  };

  const handleCancel = (msg: FetchCancel): boolean => {
    const queued = queue.findIndex((job) => job.requestId === msg.requestId && job.to === msg.from);
    if (queued >= 0) {
      queue.splice(queued, 1);
      return true;
    }
    if (catalogSends.get(msg.requestId)?.to === msg.from) {
      dropCatalog(msg.requestId);
      return true;
    }
    if (activeJobs.get(msg.requestId)?.to !== msg.from) return false;
    settleCard(msg.requestId, 'cancelled');
    return true;
  };

  const revalidate = (): void => {
    queue = queue.filter((job) => {
      const verdict = verdictFor(job.userId, job.spaceId);
      if (verdict !== 'ok') cancelTo(job.to, job.requestId, verdict);
      return verdict === 'ok';
    });
    for (const grant of [...catalogSends.values()]) {
      const verdict = verdictFor(grant.userId, grant.spaceId);
      if (verdict === 'ok') continue;
      dropCatalog(grant.requestId);
      cancelTo(grant.to, grant.requestId, verdict);
    }
    for (const job of [...activeJobs.values()]) {
      const verdict = verdictFor(job.userId, job.spaceId);
      if (verdict === 'ok') continue;
      linksRef.current.get(job.requestId)?.cancel();
      cancelTo(job.to, job.requestId, verdict);
      settleCard(job.requestId, 'cancelled');
    }
  };

  return { handleRequest, handleSignal, handleCancel, revalidate };
}
