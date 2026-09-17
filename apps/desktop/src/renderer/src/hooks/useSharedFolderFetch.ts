import { useRef, useState, type RefObject } from 'react';
import {
  MAX_SHARED_FOLDER_FETCH_FILES,
  type ClientMessage,
  type PeerId,
  type ServerMessage,
  type SpacePresence,
} from '@chickadee/shared';
import { createReceiveLink } from '../webrtc/fileTransferLink';
import { formatBytes } from '../webrtc/fileTransferPolicy';
import type { ReceiverIo } from '../webrtc/transferQueue';
import { batchFileIo, openSaveIo } from '../lib/saveIo';
import { readSetting } from '../lib/settings';
import { downloadLimit } from '../lib/transferLimits';
import { MAX_CATALOG_BYTES, parseCatalog, type Catalog, type DownloadItem } from '../lib/sharedFolderCatalog';
import type { TransferCardStore, TransferHooks } from './useTransferCards';

type FetchSignal = Extract<ServerMessage, { type: 'shared-folder-fetch-signal' }>;
type FetchCancel = Extract<ServerMessage, { type: 'shared-folder-fetch-cancel' }>;

/** A host that never answers: gone mid-request, or the request lost on the way. */
const REQUEST_TIMEOUT_MS = 45_000;
const PROGRESS_INTERVAL_MS = 250;

export type CatalogError = 'offline' | 'denied' | 'busy' | 'unavailable' | 'off' | 'failed';
export type CatalogResult = { catalog: Catalog } | { error: CatalogError };

export interface SharedFolderFetchArgs {
  store: TransferCardStore;
  send: (message: ClientMessage) => void;
  iceServers: RTCIceServer[];
  spacePresenceRef: RefObject<SpacePresence[]>;
}

export interface SharedFolderFetch {
  /** Conditional: a host whose folder has not changed answers without a connection. */
  loadCatalog: (hostUserId: string) => Promise<CatalogResult>;
  download: (hostUserId: string, hostName: string, items: DownloadItem[], label: string) => void;
  /** Requests only what did not arrive, into the same folder. */
  retry: (jobId: string) => void;
  /** False when the message belongs to none of this client's requests. */
  handleSignal: (msg: FetchSignal) => boolean;
  handleCancel: (msg: FetchCancel) => boolean;
  /** The owner switched shared folders off: every pull still pending ends. */
  cancelAll: () => void;
}

interface PendingCatalog {
  host: PeerId;
  hostUserId: string;
  resolve: (result: CatalogResult) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface PullJob {
  id: string;
  hostUserId: string;
  hostName: string;
  items: DownloadItem[];
  total: number;
  /** One loose file saves as itself; anything else goes through a batch folder. */
  single: boolean;
  state: 'queued' | 'running' | 'settled';
  /** Batch folder held in main; a single file's save is spent by a failure, so it is reopened. */
  authorized: boolean;
  done: Set<number>;
  /** Items this run already asked for, so a skipped one is not asked for twice in one run. */
  attempted: Set<number>;
  doneBytes: number;
  host?: PeerId;
  requestId?: string;
  chunk: number[];
  timer?: ReturnType<typeof setTimeout>;
  lastProgress: number;
}

const CATALOG_ERRORS: ReadonlySet<string> = new Set(['denied', 'busy', 'off']);

/**
 * The requester side of the shared folder. Every download is a job with one
 * card, run one host at a time, over one link per request of at most
 * MAX_SHARED_FOLDER_FETCH_FILES files. A signal is accepted only from the
 * session the request went to.
 */
export function useSharedFolderFetch(args: SharedFolderFetchArgs): SharedFolderFetch {
  const argsRef = useRef(args);
  argsRef.current = args;
  // Built once per mount: it holds only refs and the store's stable callbacks,
  // and App re-renders on every speaking change.
  const [pull] = useState(() => createSharedFolderFetch(args, argsRef));
  return pull;
}

function createSharedFolderFetch(
  { store, spacePresenceRef }: SharedFolderFetchArgs,
  argsRef: RefObject<SharedFolderFetchArgs>,
): SharedFolderFetch {
  const { linksRef, addCard, track, patch, revive, settleCard, sendCancelSignal, handleProgress } = store;
  const catalogCache = new Map<string, Catalog>();
  const pendingCatalogs = new Map<string, PendingCatalog>();
  const pullJobs = new Map<string, PullJob>();
  const requestJobs = new Map<string, string>();

  const send = (message: ClientMessage): void => argsRef.current.send(message);
  const findHost = (userId: string): PeerId | undefined =>
    spacePresenceRef.current.find((p) => p.peer.userId === userId && p.leftAt === undefined)?.peer.id;

  const settleCatalog = (requestId: string, result: CatalogResult): void => {
    const pending = pendingCatalogs.get(requestId);
    if (!pending) return;
    pendingCatalogs.delete(requestId);
    clearTimeout(pending.timer);
    linksRef.current.get(requestId)?.close();
    linksRef.current.delete(requestId);
    pending.resolve(result);
  };

  const loadCatalog = (hostUserId: string): Promise<CatalogResult> =>
    new Promise((resolve) => {
      const host = findHost(hostUserId);
      if (!host) {
        resolve({ error: 'offline' });
        return;
      }
      const requestId = crypto.randomUUID();
      const cached = catalogCache.get(hostUserId);
      pendingCatalogs.set(requestId, {
        host,
        hostUserId,
        resolve,
        timer: setTimeout(() => settleCatalog(requestId, { error: 'failed' }), REQUEST_TIMEOUT_MS),
      });
      send({ type: 'shared-folder-fetch-request', to: host, requestId, ...(cached ? { rev: cached.rev } : {}) });
    });

  const openCatalogLink = (requestId: string, pending: PendingCatalog): void => {
    const chunks: Uint8Array[] = [];
    const io: ReceiverIo = {
      write: async (chunk) => {
        chunks.push(chunk);
      },
      finish: async () => {},
      abort: async () => {
        chunks.length = 0;
      },
    };
    const fail = (): void => settleCatalog(requestId, { error: 'failed' });
    linksRef.current.set(
      requestId,
      createReceiveLink({
        transferId: requestId,
        payloads: [{ size: MAX_CATALOG_BYTES, upTo: true, io }],
        iceServers: argsRef.current.iceServers,
        sendSignal: (payload) => send({ type: 'shared-folder-fetch-signal', to: pending.host, requestId, ...payload }),
        cb: {
          onProgress: () => {},
          onDone: () => {
            void new Blob(chunks as BlobPart[]).text().then((text) => {
              const catalog = parseCatalog(text);
              if (catalog) catalogCache.set(pending.hostUserId, catalog);
              settleCatalog(requestId, catalog ? { catalog } : { error: 'failed' });
            });
          },
          onError: fail,
          onPeerCancel: fail,
        },
      }),
    );
  };

  const isRunning = (job: PullJob): boolean => job.state === 'running';

  const fail = (job: PullJob, reason: string, canRetry: boolean): void => {
    if (!isRunning(job)) return;
    sendCancelSignal(job.id, 'cancelled');
    settleCard(job.id, 'error', { error: reason, ...(canRetry ? { canRetry: true } : {}) });
  };

  const release = (job: PullJob): void => {
    if (!job.single) void window.chickadee?.fileTransfer?.releaseBatch(job.id).catch(() => undefined);
  };

  const startNextFor = (hostUserId: string): void => {
    const jobs = [...pullJobs.values()].filter((job) => job.hostUserId === hostUserId);
    if (jobs.some(isRunning)) return;
    const next = jobs.find((job) => job.state === 'queued');
    if (next) void runJob(next);
  };

  const hooksFor = (job: PullJob): TransferHooks => ({
    cancel: (reason) => {
      if (job.host && job.requestId) {
        send({ type: 'shared-folder-fetch-cancel', to: job.host, requestId: job.requestId, ...(reason ? { reason } : {}) });
      }
    },
    settled: (status) => {
      clearTimeout(job.timer);
      job.state = 'settled';
      // An error may be retried into the same folder, so it holds on until dismissed.
      if (status !== 'error') release(job);
      startNextFor(job.hostUserId);
    },
    dismissed: () => {
      release(job);
      pullJobs.delete(job.id);
      for (const [requestId, jobId] of requestJobs) {
        if (jobId === job.id) requestJobs.delete(requestId);
      }
    },
  });

  const finishJob = (job: PullJob): void => {
    if (job.done.size === 0) {
      fail(job, 'Those files changed or are gone', true);
      return;
    }
    const skipped = job.items.length - job.done.size;
    settleCard(job.id, 'done', { bytesDone: job.doneBytes, canReveal: true, ...(skipped ? { skipped } : {}) });
  };

  const requestChunk = (job: PullJob): void => {
    const chunk = job.items
      .map((_, index) => index)
      .filter((index) => !job.done.has(index) && !job.attempted.has(index))
      .slice(0, MAX_SHARED_FOLDER_FETCH_FILES);
    if (chunk.length === 0 || !job.host) {
      finishJob(job);
      return;
    }
    for (const index of chunk) job.attempted.add(index);
    const requestId = crypto.randomUUID();
    job.chunk = chunk;
    job.requestId = requestId;
    requestJobs.set(requestId, job.id);
    job.timer = setTimeout(() => fail(job, `${job.hostName} did not respond`, true), REQUEST_TIMEOUT_MS);
    send({
      type: 'shared-folder-fetch-request',
      to: job.host,
      requestId,
      files: chunk.map((index) => job.items[index].ref),
    });
  };

  const openJobLink = (job: PullJob, host: PeerId, requestId: string): void => {
    const bridge = window.chickadee?.fileTransfer;
    if (!bridge) return;
    clearTimeout(job.timer);
    const { chunk } = job;
    const base = job.doneBytes;
    linksRef.current.set(
      job.id,
      createReceiveLink({
        transferId: requestId,
        payloads: chunk.map((index) => {
          const item = job.items[index];
          return {
            size: item.ref.size,
            io: job.single ? openSaveIo(bridge, job.id) : batchFileIo(bridge, job.id, index, item.name, item.relDir),
          };
        }),
        iceServers: argsRef.current.iceServers,
        sendSignal: (payload) => send({ type: 'shared-folder-fetch-signal', to: host, requestId, ...payload }),
        rateLimit: downloadLimit,
        cb: {
          // Per payload the link emits on completion, which for a folder of small
          // files would patch the card once per file.
          onProgress: (bytes) => {
            const now = Date.now();
            if (now - job.lastProgress < PROGRESS_INTERVAL_MS) return;
            job.lastProgress = now;
            handleProgress(job.id, job.total, base + bytes);
          },
          onPayload: (position, ok) => {
            const index = chunk[position];
            if (ok) {
              job.done.add(index);
              job.doneBytes += job.items[index].ref.size;
            }
            const next = chunk[position + 1];
            if (next !== undefined) patch(job.id, { fileIndex: next, fileName: job.items[next].name });
          },
          onDone: () => {
            linksRef.current.get(job.id)?.close();
            linksRef.current.delete(job.id);
            requestChunk(job);
          },
          onError: (reason) => fail(job, reason, true),
          onPeerCancel: () => settleCard(job.id, 'cancelled'),
        },
      }),
    );
  };

  const runJob = async (job: PullJob): Promise<void> => {
    job.state = 'running';
    job.attempted = new Set();
    patch(job.id, { status: 'connecting' });
    const bridge = window.chickadee?.fileTransfer;
    const host = findHost(job.hostUserId);
    if (!bridge) {
      fail(job, 'Could not save', false);
      return;
    }
    if (!host) {
      fail(job, `${job.hostName} is offline`, true);
      return;
    }
    if (!job.authorized) {
      const ask = readSetting('askWhereToSave') === true;
      const first = job.items[0];
      let ok = false;
      try {
        if (job.single) {
          ok = (await (ask ? bridge.beginSave(job.id, first.name) : bridge.beginAutoSave(job.id, first.name))) != null;
        } else {
          ok = (await (ask ? bridge.beginBatchSave(job.id) : bridge.authorizeAutoBatch(job.id))) != null;
        }
      } catch {
        ok = false;
      }
      const dropSave = (): void => {
        void (job.single ? bridge.abortSave(job.id) : bridge.releaseBatch(job.id)).catch(() => undefined);
      };
      // Cancelled while the dialog was open: give back what it just granted.
      if (!isRunning(job)) {
        if (ok) dropSave();
        return;
      }
      if (!ok) {
        if (ask) settleCard(job.id, 'cancelled');
        else fail(job, 'Could not save', false);
        return;
      }
      const needed = job.total - job.doneBytes;
      const free = await bridge.freeSpace(job.id).catch(() => null);
      if (free !== null && free < needed) {
        dropSave();
        fail(job, `Not enough disk space (${formatBytes(needed)} needed)`, false);
        return;
      }
      job.authorized = !job.single;
    }
    if (!isRunning(job)) return;
    job.host = host;
    requestChunk(job);
  };

  const download = (hostUserId: string, hostName: string, items: DownloadItem[], label: string): void => {
    if (items.length === 0) return;
    const job: PullJob = {
      id: crypto.randomUUID(),
      hostUserId,
      hostName,
      items,
      total: items.reduce((sum, item) => sum + item.ref.size, 0),
      single: items.length === 1 && !items[0].relDir,
      state: 'queued',
      authorized: false,
      done: new Set(),
      attempted: new Set(),
      doneBytes: 0,
      chunk: [],
      lastProgress: 0,
    };
    pullJobs.set(job.id, job);
    addCard({
      id: job.id,
      direction: 'receive',
      peerName: hostName,
      fileName: label,
      size: job.total,
      bytesDone: 0,
      rateBps: 0,
      status: 'queued',
      ...(items.length > 1 ? { fileIndex: 0, fileCount: items.length } : {}),
    });
    track(job.id, hooksFor(job));
    startNextFor(hostUserId);
  };

  const retry = (jobId: string): void => {
    const job = pullJobs.get(jobId);
    if (!job || job.state !== 'settled') return;
    revive(jobId, { status: 'queued', error: undefined, canRetry: undefined });
    job.state = 'queued';
    startNextFor(job.hostUserId);
  };

  const handleSignal = (msg: FetchSignal): boolean => {
    const pending = pendingCatalogs.get(msg.requestId);
    if (pending) {
      if (pending.host !== msg.from) return true;
      if (!linksRef.current.has(msg.requestId)) openCatalogLink(msg.requestId, pending);
      void linksRef.current.get(msg.requestId)?.handleSignal({ sdp: msg.sdp, candidate: msg.candidate });
      return true;
    }
    const job = pullJobs.get(requestJobs.get(msg.requestId) ?? '');
    if (!job) return false;
    if (job.requestId !== msg.requestId || job.host !== msg.from || !isRunning(job)) return true;
    if (!linksRef.current.has(job.id)) openJobLink(job, msg.from, msg.requestId);
    void linksRef.current.get(job.id)?.handleSignal({ sdp: msg.sdp, candidate: msg.candidate });
    return true;
  };

  const handleCancel = (msg: FetchCancel): boolean => {
    const pending = pendingCatalogs.get(msg.requestId);
    if (pending) {
      if (pending.host !== msg.from) return true;
      const cached = catalogCache.get(pending.hostUserId);
      const reason = msg.reason ?? '';
      settleCatalog(
        msg.requestId,
        reason === 'unchanged' && cached
          ? { catalog: cached }
          : { error: CATALOG_ERRORS.has(reason) ? (reason as CatalogError) : 'unavailable' },
      );
      return true;
    }
    const job = pullJobs.get(requestJobs.get(msg.requestId) ?? '');
    if (!job) return false;
    if (job.requestId !== msg.requestId || job.host !== msg.from || !isRunning(job)) return true;
    if (msg.reason === 'cancelled') settleCard(job.id, 'cancelled');
    else if (msg.reason === 'denied' || msg.reason === 'off') fail(job, 'No longer shared with you', false);
    else if (msg.reason === 'busy') fail(job, `${job.hostName}'s folder is busy`, true);
    else fail(job, 'Not available right now', true);
    return true;
  };

  const cancelAll = (): void => {
    for (const requestId of [...pendingCatalogs.keys()]) settleCatalog(requestId, { error: 'off' });
    const live = [...pullJobs.values()].filter((job) => job.state !== 'settled');
    // First, or ending one job would start the next queued one (and maybe its save dialog).
    for (const job of live) if (job.state === 'queued') job.state = 'settled';
    for (const job of live) {
      linksRef.current.get(job.id)?.cancel();
      sendCancelSignal(job.id, 'cancelled');
      settleCard(job.id, 'cancelled');
    }
  };

  return { loadCatalog, download, retry, handleSignal, handleCancel, cancelAll };
}
