import { useState } from 'react';
import { MAX_SHARED_FOLDER_FETCH_FILES, type PeerId } from '@chickadee/shared';
import { formatBytes, type TransferStatus } from '../webrtc/fileTransferPolicy';
import { readPresence } from '../lib/presence';
import type { PullFailure } from '../webrtc/pull';
import { batchFileIo, claimDestination, openSaveIo, releaseDestination } from '../lib/saveIo';
import { readSetting } from '../lib/settings';
import { downloadLimit } from '../lib/transferLimits';
import { MAX_CATALOG_BYTES, parseCatalog, type Catalog, type DownloadItem } from '../lib/sharedFolderCatalog';
import type { SharedFolderPull } from './useSharedFolderServe';
import type { TransferCardHandle, TransferCardStore } from './useTransferCards';

const PROGRESS_INTERVAL_MS = 250;

export type CatalogError = 'offline' | 'denied' | 'busy' | 'unavailable' | 'off' | 'failed';
export type CatalogResult = { catalog: Catalog } | { error: CatalogError };

export interface SharedFolderFetchArgs {
  store: TransferCardStore;
  pull: SharedFolderPull;
  /** A host's session answered `denied` or `off`: whatever granted this client its folder no longer holds. */
  onRefused: (host: PeerId) => void;
}

export interface SharedFolderFetch {
  /** Conditional: a host whose folder has not changed answers without a connection. */
  loadCatalog: (hostUserId: string) => Promise<CatalogResult>;
  download: (hostUserId: string, hostName: string, items: DownloadItem[], label: string) => void;
  /** Requests only what did not arrive, into the same folder. */
  retry: (jobId: string) => void;
  /** The owner switched shared folders off: every pull still pending ends. */
  cancelAll: () => void;
}

interface PullJob {
  id: string;
  card: TransferCardHandle;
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
  lastProgress: number;
}

const CATALOG_ERRORS: ReadonlySet<string> = new Set(['denied', 'busy', 'off']);

const refused = (failure: PullFailure): boolean =>
  failure.kind === 'declined' && (failure.reason === 'denied' || failure.reason === 'off');

/** A cancel over the channel is the link failing under us, as it always was; a decline over signaling is the host's answer. */
function catalogFailure(failure: PullFailure, cached: Catalog | undefined): CatalogResult {
  if (failure.kind !== 'declined' || failure.reason === 'cancelled') return { error: 'failed' };
  if (failure.reason === 'unchanged' && cached) return { catalog: cached };
  return { error: CATALOG_ERRORS.has(failure.reason) ? (failure.reason as CatalogError) : 'unavailable' };
}

/**
 * The requester side of the shared folder. Every download is a job with one
 * card, run one host at a time, over one pull request per chunk of at most
 * MAX_SHARED_FOLDER_FETCH_FILES files.
 */
export function useSharedFolderFetch(args: SharedFolderFetchArgs): SharedFolderFetch {
  // Built once per mount: it holds only the pull and the store's stable
  // callbacks, and App re-renders often.
  const [fetch] = useState(() => createSharedFolderFetch(args));
  return fetch;
}

function createSharedFolderFetch({ store, pull, onRefused }: SharedFolderFetchArgs): SharedFolderFetch {
  const { open } = store;
  const catalogCache = new Map<string, Catalog>();
  /** Kept so the owner's switch can answer them: the pull calls nothing back for a request it was told to cancel. */
  const pendingCatalogs = new Map<string, (result: CatalogResult) => void>();
  const pullJobs = new Map<string, PullJob>();

  const findHost = (userId: string): PeerId | undefined =>
    readPresence().spacePresence.find((p) => p.peer.userId === userId && p.leftAt === undefined)?.peer.id;

  const loadCatalog = (hostUserId: string): Promise<CatalogResult> =>
    new Promise((resolve) => {
      const host = findHost(hostUserId);
      if (!host) {
        resolve({ error: 'offline' });
        return;
      }
      const cached = catalogCache.get(hostUserId);
      const chunks: Uint8Array[] = [];
      const settle = (result: CatalogResult): void => {
        pendingCatalogs.delete(requestId);
        resolve(result);
      };
      const requestId = pull.request({
        to: host,
        body: cached ? { rev: cached.rev } : {},
        payloads: [
          {
            size: MAX_CATALOG_BYTES,
            upTo: true,
            io: {
              write: async (chunk) => {
                chunks.push(chunk);
              },
              finish: async () => {},
              abort: async () => {
                chunks.length = 0;
              },
            },
          },
        ],
        on: {
          done: () => {
            void new Blob(chunks as BlobPart[]).text().then((text) => {
              const catalog = parseCatalog(text);
              if (catalog) catalogCache.set(hostUserId, catalog);
              settle(catalog ? { catalog } : { error: 'failed' });
            });
          },
          fail: (failure) => {
            if (refused(failure)) onRefused(host);
            settle(catalogFailure(failure, cached));
          },
        },
      });
      pendingCatalogs.set(requestId, resolve);
    });

  const isRunning = (job: PullJob): boolean => job.state === 'running';

  const fail = (job: PullJob, reason: string, canRetry: boolean): void => {
    if (!isRunning(job)) return;
    job.card.settle('error', { error: reason, ...(canRetry ? { canRetry: true } : {}) });
  };

  const failJob = (job: PullJob, failure: PullFailure): void => {
    if (refused(failure) && job.host) onRefused(job.host);
    if (failure.kind === 'timeout') fail(job, `${job.hostName} did not respond`, true);
    else if (failure.kind === 'error') fail(job, failure.reason, true);
    else if (failure.reason === 'cancelled') job.card.settle('cancelled');
    else if (failure.reason === 'denied' || failure.reason === 'off') fail(job, 'No longer shared with you', false);
    else if (failure.reason === 'busy') fail(job, `${job.hostName}'s folder is busy`, true);
    else fail(job, 'Not available right now', true);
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

  const jobSettled = (job: PullJob, status: TransferStatus): void => {
    // However the card settled, a cancel included, its request ends with it.
    if (job.requestId) pull.cancel(job.requestId);
    job.state = 'settled';
    // An error may be retried into the same folder, so it holds on until dismissed.
    if (status !== 'error') release(job);
    startNextFor(job.hostUserId);
  };

  const jobDismissed = (job: PullJob): void => {
    release(job);
    pullJobs.delete(job.id);
  };

  const finishJob = (job: PullJob): void => {
    if (job.done.size === 0) {
      fail(job, 'Those files changed or are gone', true);
      return;
    }
    const skipped = job.items.length - job.done.size;
    job.card.settle('done', { bytesDone: job.doneBytes, canReveal: true, ...(skipped ? { skipped } : {}) });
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
    job.card.patch({ fileIndex: chunk[0], fileName: job.items[chunk[0]].name });
    const bridge = window.chickadee.fileTransfer;
    const base = job.doneBytes;
    job.requestId = pull.request({
      to: job.host,
      body: { files: chunk.map((index) => job.items[index].ref) },
      payloads: chunk.map((index) => {
        const item = job.items[index];
        return {
          size: item.ref.size,
          io: job.single ? openSaveIo(bridge, job.id) : batchFileIo(bridge, job.id, index, item.name, item.relDir),
        };
      }),
      rateLimit: downloadLimit,
      on: {
        // Per payload the link emits on completion, which for a folder of small
        // files would patch the card once per file.
        progress: (bytes) => {
          const now = Date.now();
          if (now - job.lastProgress < PROGRESS_INTERVAL_MS) return;
          job.lastProgress = now;
          job.card.progress(base + bytes);
        },
        payload: (position, ok) => {
          const index = chunk[position];
          if (ok) {
            job.done.add(index);
            job.doneBytes += job.items[index].ref.size;
          }
          const next = chunk[position + 1];
          if (next !== undefined) job.card.patch({ fileIndex: next, fileName: job.items[next].name });
        },
        done: () => requestChunk(job),
        fail: (failure) => failJob(job, failure),
      },
    });
  };

  const runJob = async (job: PullJob): Promise<void> => {
    job.state = 'running';
    job.attempted = new Set();
    job.card.patch({ status: 'connecting' });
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
      const needed = job.total - job.doneBytes;
      const claim = await claimDestination(bridge, job.id, {
        single: job.single,
        ask,
        name: job.items[0].name,
        bytes: needed,
      });
      // Cancelled while the dialog was open: give back what it just granted.
      if (!isRunning(job)) {
        if (claim === 'ok') releaseDestination(bridge, job.id, job.single);
        return;
      }
      if (claim === 'full') {
        fail(job, `Not enough disk space (${formatBytes(needed)} needed)`, false);
        return;
      }
      if (claim === 'refused') {
        if (ask) job.card.settle('cancelled');
        else fail(job, 'Could not save', false);
        return;
      }
      job.authorized = !job.single;
    }
    job.host = host;
    requestChunk(job);
  };

  const download = (hostUserId: string, hostName: string, items: DownloadItem[], label: string): void => {
    if (items.length === 0) return;
    const id = crypto.randomUUID();
    const total = items.reduce((sum, item) => sum + item.ref.size, 0);
    const job: PullJob = {
      id,
      card: open(
        {
          id,
          direction: 'receive',
          peerName: hostName,
          fileName: label,
          size: total,
          bytesDone: 0,
          rateBps: 0,
          status: 'queued',
          ...(items.length > 1 ? { fileIndex: 0, fileCount: items.length } : {}),
        },
        { settled: (status) => jobSettled(job, status), dismissed: () => jobDismissed(job) },
      ),
      hostUserId,
      hostName,
      items,
      total,
      single: items.length === 1 && !items[0].relDir,
      state: 'queued',
      authorized: false,
      done: new Set(),
      attempted: new Set(),
      doneBytes: 0,
      lastProgress: 0,
    };
    pullJobs.set(id, job);
    startNextFor(hostUserId);
  };

  const retry = (jobId: string): void => {
    const job = pullJobs.get(jobId);
    if (!job || job.state !== 'settled') return;
    job.card.revive({ status: 'queued', error: undefined, canRetry: undefined });
    job.state = 'queued';
    startNextFor(job.hostUserId);
  };

  const cancelAll = (): void => {
    for (const [requestId, resolve] of pendingCatalogs) {
      pull.cancel(requestId);
      resolve({ error: 'off' });
    }
    pendingCatalogs.clear();
    const live = [...pullJobs.values()].filter((job) => job.state !== 'settled');
    // First, or ending one job would start the next queued one (and maybe its save dialog).
    for (const job of live) if (job.state === 'queued') job.state = 'settled';
    for (const job of live) job.card.settle('cancelled');
  };

  return { loadCatalog, download, retry, cancelAll };
}
