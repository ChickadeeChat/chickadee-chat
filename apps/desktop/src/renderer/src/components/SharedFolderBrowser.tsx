import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowDown, ArrowUp, ChevronRight, File, Folder, RefreshCw, X } from 'lucide-react';
import { DOCK_WIDE_MODAL, useOverlay } from '../lib/overlays';
import { formatBytes } from '../webrtc/fileTransferPolicy';
import {
  isExecutableName,
  listFolder,
  planDownload,
  searchCatalog,
  type Catalog,
  type CatalogFile,
  type DownloadItem,
  type FolderSummary,
} from '../lib/sharedFolderCatalog';
import type { CatalogError, CatalogResult } from '../hooks/useSharedFolderFetch';

const POLL_MS = 30_000;
/** A folder of thousands renders its first rows; search narrows the rest. */
const MAX_ROWS = 500;

const ERROR_TEXT: Record<CatalogError, string> = {
  offline: 'They are offline.',
  denied: 'This folder is not shared with you.',
  busy: 'Their folder is busy. Try again in a moment.',
  unavailable: 'The folder is not available right now.',
  off: 'Shared folders are switched off in this Space.',
  failed: 'Could not load the folder.',
};

type SortKey = 'name' | 'size' | 'date';

interface SharedFolderBrowserProps {
  title: string;
  load: () => Promise<CatalogResult>;
  /** Absent for a preview of your own folder. */
  onDownload?: (items: DownloadItem[], label: string) => void;
  /** Refreshes every POLL_MS while true. */
  poll: boolean;
  /** Opened over Settings rather than the shell. */
  nested?: boolean;
  /** Set when the folder is a candidate: closing declines it, this accepts it. */
  onShare?: () => void;
  onClose: () => void;
}

interface Row {
  key: string;
  folder?: FolderSummary;
  file?: CatalogFile;
  name: string;
  size: number;
  mtime: number;
  /** Search results show where a file lives. */
  where?: string;
}

const dirOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf('/')));

/**
 * One host's catalog, browsed locally: navigating, searching and sorting never
 * touch the network. A conditional reload runs on open and every POLL_MS while
 * polling (the app polls while its window is focused), and costs nothing when
 * the folder has not changed.
 */
export function SharedFolderBrowser({
  title,
  load,
  onDownload,
  poll,
  nested,
  onShare,
  onClose,
}: SharedFolderBrowserProps): React.JSX.Element {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [error, setError] = useState<CatalogError | null>(null);
  const [loading, setLoading] = useState(true);
  const [dir, setDir] = useState('');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'name', desc: false });
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set());
  const loadRef = useRef(load);
  loadRef.current = load;
  const root = useRef<HTMLDivElement>(null);
  useOverlay({ dockWidth: DOCK_WIDE_MODAL, onClose, root });

  const refresh = (): void => {
    setLoading(true);
    void loadRef.current().then((result) => {
      setLoading(false);
      if ('error' in result) {
        setError(result.error);
        return;
      }
      setError(null);
      setCatalog(result.catalog);
    });
  };

  useEffect(refresh, []);
  useEffect(() => {
    if (!poll) return;
    const timer = setInterval(refresh, POLL_MS);
    return () => clearInterval(timer);
    // `refresh` reads only setters and a ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [poll]);

  const rows = useMemo((): Row[] => {
    if (!catalog) return [];
    let list: Row[];
    if (query.trim()) {
      list = searchCatalog(catalog, query).map((file) => ({
        key: `f:${file.path}`,
        file,
        name: file.name,
        size: file.size,
        mtime: file.mtime,
        where: dirOf(file.path),
      }));
    } else {
      const view = listFolder(catalog, dir);
      list = [
        ...view.folders.map((folder) => ({
          key: `d:${folder.path}`,
          folder,
          name: folder.name,
          size: folder.bytes,
          mtime: folder.mtime,
        })),
        ...view.files.map((file) => ({ key: `f:${file.path}`, file, name: file.name, size: file.size, mtime: file.mtime })),
      ];
    }
    const sign = sort.desc ? -1 : 1;
    return list.sort((a, b) => {
      if (Boolean(a.folder) !== Boolean(b.folder)) return a.folder ? -1 : 1;
      if (sort.key === 'size') return sign * (a.size - b.size);
      if (sort.key === 'date') return sign * (a.mtime - b.mtime);
      return sign * a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
    });
  }, [catalog, dir, query, sort]);

  // A refreshed catalog may have lost what was picked; keep only what still exists.
  useEffect(() => {
    if (!catalog) return;
    const paths = new Set(catalog.files.map((file) => file.path));
    setPicked((prev) => {
      const next = new Set(
        [...prev].filter((key) => {
          const path = key.slice(2);
          return key.startsWith('f:') ? paths.has(path) : catalog.files.some((f) => f.path.startsWith(`${path}/`));
        }),
      );
      return next.size === prev.size ? prev : next;
    });
  }, [catalog]);

  const toggle = (key: string): void =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const shown = rows.slice(0, MAX_ROWS);
  const allShownPicked = shown.length > 0 && shown.every((row) => picked.has(row.key));
  const toggleAll = (): void =>
    setPicked((prev) => {
      const next = new Set(prev);
      for (const row of shown) {
        if (allShownPicked) next.delete(row.key);
        else next.add(row.key);
      }
      return next;
    });

  const download = (folders: string[], files: string[], label: string): void => {
    if (!catalog || !onDownload) return;
    const items = planDownload(catalog, folders, files);
    if (items.length === 0) return;
    onDownload(items, label);
    setPicked(new Set());
  };

  const downloadPicked = (): void => {
    const keys = [...picked];
    const folders = keys.filter((k) => k.startsWith('d:')).map((k) => k.slice(2));
    const files = keys.filter((k) => k.startsWith('f:')).map((k) => k.slice(2));
    const onlyPath = keys.length === 1 ? keys[0].slice(2) : null;
    download(folders, files, onlyPath ? onlyPath.slice(onlyPath.lastIndexOf('/') + 1) : `${keys.length} items`);
  };

  const sortBy = (key: SortKey): void =>
    setSort((prev) => ({ key, desc: prev.key === key ? !prev.desc : key !== 'name' }));
  const sortMark = (key: SortKey): React.ReactNode =>
    sort.key !== key ? null : sort.desc ? <ArrowDown size={11} /> : <ArrowUp size={11} />;

  const crumbs = dir ? dir.split('/') : [];
  const totalBytes = catalog?.files.reduce((sum, file) => sum + file.size, 0) ?? 0;

  return (
    <div className={`backdrop backdrop--scrim ${nested ? 'backdrop--nested' : 'backdrop--modal'}`} onClick={onClose}>
      <div
        ref={root}
        className="modal-panel dialog-surface modal-panel--wide share-browser"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-panel__head">
          <h2 className="dialog-title modal-panel__title">{title}</h2>
          <button className="icon-btn" onClick={refresh} disabled={loading} title="Refresh" aria-label="Refresh">
            <RefreshCw size={14} />
          </button>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={14} />
          </button>
        </div>

        <div className="share-browser__bar">
          <nav className="share-browser__crumbs" aria-label="Folder">
            <button className="share-browser__crumb" onClick={() => setDir('')} disabled={!dir && !query}>
              Shared folder
            </button>
            {crumbs.map((segment, i) => (
              <span key={i} className="share-browser__crumb-wrap">
                <ChevronRight size={12} />
                <button
                  className="share-browser__crumb"
                  onClick={() => setDir(crumbs.slice(0, i + 1).join('/'))}
                  disabled={i === crumbs.length - 1}
                >
                  {segment}
                </button>
              </span>
            ))}
          </nav>
          <input
            className="input share-browser__search"
            placeholder="Search this folder"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoFocus
          />
        </div>

        {error && <div className="share-browser__notice">{ERROR_TEXT[error]}</div>}

        {!catalog && !error && <div className="share-browser__notice">{loading ? 'Loading…' : 'Nothing here yet.'}</div>}

        {catalog && (
          <div className="share-browser__table" role="table">
            <div className="share-browser__row share-browser__row--head" role="row">
              {onDownload ? (
                <input type="checkbox" checked={allShownPicked} onChange={toggleAll} aria-label="Select all" />
              ) : (
                <span />
              )}
              <button className="share-browser__sort" onClick={() => sortBy('name')}>
                Name {sortMark('name')}
              </button>
              <button className="share-browser__sort share-browser__num" onClick={() => sortBy('size')}>
                Size {sortMark('size')}
              </button>
              <button className="share-browser__sort share-browser__num" onClick={() => sortBy('date')}>
                Modified {sortMark('date')}
              </button>
            </div>
            <div className="scroll-host scroll-host--fill">
              <div className="share-browser__list">
                {shown.length === 0 && (
                  <div className="share-browser__notice">{query.trim() ? 'No matches.' : 'This folder is empty.'}</div>
                )}
                {shown.map((row) => {
                  const risky = row.file ? isExecutableName(row.name) : false;
                  return (
                    <div key={row.key} className="share-browser__row" role="row">
                      {onDownload ? (
                        <input
                          type="checkbox"
                          checked={picked.has(row.key)}
                          onChange={() => toggle(row.key)}
                          aria-label={`Select ${row.name}`}
                        />
                      ) : (
                        <span />
                      )}
                      {row.folder ? (
                        <button
                          className="share-browser__name share-browser__name--folder"
                          onClick={() => {
                            setQuery('');
                            setDir(row.folder?.path ?? '');
                          }}
                          title={`${row.folder.files} files`}
                        >
                          <Folder size={14} />
                          <span>{row.name}</span>
                        </button>
                      ) : (
                        <span className="share-browser__name" title={row.where ? `${row.where}/${row.name}` : row.name}>
                          {risky ? (
                            <AlertTriangle size={14} className="share-browser__risk" aria-label="Runs or installs something when opened" />
                          ) : (
                            <File size={14} />
                          )}
                          <span>{row.name}</span>
                          {row.where && <span className="share-browser__where">{row.where}</span>}
                        </span>
                      )}
                      <span className="share-browser__num">{formatBytes(row.size)}</span>
                      <span className="share-browser__num">{row.mtime ? new Date(row.mtime).toLocaleDateString() : ''}</span>
                    </div>
                  );
                })}
                {rows.length > MAX_ROWS && (
                  <div className="share-browser__notice">
                    Showing {MAX_ROWS} of {rows.length}. Search to find the rest.
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {catalog && (
          <div className="share-browser__foot">
            <span className="hint">
              {catalog.files.length} files, {formatBytes(totalBytes)}
              {catalog.truncated ? '. They share more than can be listed; this is the top of the folder.' : ''}
              {rows.some((row) => row.file && isExecutableName(row.name))
                ? ' Files marked with a warning run or install something when opened.'
                : ''}
            </span>
            {onDownload && dir && !query.trim() && (
              <button className="btn" onClick={() => download([dir], [], crumbs[crumbs.length - 1])}>
                Download this folder
              </button>
            )}
            {onShare && (
              <button className="btn btn--primary" onClick={onShare}>
                Share this folder
              </button>
            )}
            {onDownload && (
              <button className="btn btn--primary" onClick={downloadPicked} disabled={picked.size === 0}>
                {picked.size > 0 ? `Download ${picked.size} selected` : 'Download selected'}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
