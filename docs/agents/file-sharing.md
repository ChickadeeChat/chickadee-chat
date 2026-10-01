# File sharing

P2P file transfer (push to a person) and the shared folder (a host publishes, viewers pull). The server-side relay is Pattern 3 in [protocol.md](protocol.md).

## Sending files

- **Files go to any online Space member, in any room**, from the USERS list: the row's hover button (multi-select picker) or a drop onto the row. The receiver gets an accept prompt, then a native Save As, then the file streams to disk; a destination without room for the offer declines it, on a card that says how much is needed. Floating bottom-right cards show rate, i/N, cancel and "Show in folder". Files of 2 GB+ keep renderer memory flat; transfers run concurrently.
- **A batch is one offer, one prompt, one folder pick and ONE link** carrying up to 32 files in order under one card; the first failure aborts the rest.
- **Trusted File Senders skip every dialog** ("Always accept" on the prompt, or the switch in a user's right-click menu, hidden while nobody may send; managed in Settings → File Sharing with a master toggle). Their files save to the download folder (`downloadDirectory`, Downloads when unset), collision-suffixed, with an OS notification for auto-starts and for offers arriving while unfocused. **main's `autoSaveDir()` falls back to Downloads whenever the chosen folder is gone**: an unplugged drive would otherwise silently fail an auto-accept the sender believes is running. Auto-accept falls back to the manual prompt if the dialog-less save cannot start or has no room for the offer, since the prompt's Save As can pick another drive; it never declines silently.
- **"Who can send me files"** (`incomingFiles`: everyone / trusted / nobody) declines a refused offer without a prompt, gated once in `useFileReceive.receiveOffer`.
- **Every received file gets Mark-of-the-Web** (`markOfTheWeb` writes the `Zone.Identifier` stream, best effort, after `end-file-save` and after a chat image's Save image as), so SmartScreen and Office Protected View treat it like a browser download. Offer names display as `sanitizeSaveFileName` will save them, which strips the bidi controls that let an `.exe` pose as a picture. Known quirk: it strips leading dots, so `.env` arrives as `env`.
- **A push is an offer its receiver accepts by pulling** (`hooks/useFileTransfers.ts` orchestrates): an offer FIFO shows one accept modal at a time (which also serializes the Save/folder dialogs). Accepting sends a `file-fetch-request` naming the offer, and the sender serves it from the files it holds, only to the session it offered to and only once; a decline, or the sender taking an offer back, is a `file-cancel` that counts only from the offer's own peer. From there a push is a pull (see "Pulls"), so a reconnect mid-handshake times out (accepted) and a sender quiet for 45 s mid-file ends the receive as an error. Its serves are uncapped: each is one the user started, and a queued one would sit silent past the receiver's watchdog. A batch's files each open their `ReceiverIo` lazily (`lib/saveIo.ts`).

## Transfer link and wire

- **Each transfer rides its own `RTCPeerConnection` (`webrtc/fileTransferLink.ts`), never the mesh's `peerLink`**, so an open DataChannel survives room switches, mesh rebuilds and signaling reconnects. The sender is the offerer with fixed roles (no perfect negotiation) and no ICE restart: fail fast, retry.
- **Wire**: binary frames are ordered 64 KiB chunks (offsets implicit); string frames are JSON control `{t:'pause'|'resume'|'done'|'ack-done'|'skip'|'cancel'|'error'|'limit'}`, parsed by `fileTransferPolicy.parseControlMessage`. Constants and pure decisions live in `webrtc/fileTransferPolicy.ts`; tune there.
- **Two flow controls, both required**: the sender pauses at `dc.bufferedAmount` ≥ 8 MiB (resuming on `bufferedAmountLowThreshold`), and the receiver sends `pause`/`resume` as its disk queue (`webrtc/transferQueue.ts`) crosses 16/4 MiB, which is what keeps a 2 GB receive at flat memory.
- **Only `ack-done` completes a card**: the sender's last `send()` proves only local buffering, and the receiver sends `ack-done` after the `.part` rename.
- **A payload is a `Blob` or a `PayloadSource`** (bytes read on demand, closed however the payload ends); an optional `throttle` is awaited before each chunk.

## Receiver disk IO (main)

- **All receive IO lives in `main/fileTransfer.ts`.** The sandboxed renderer moves opaque `transferId`s and `Uint8Array` chunks over IPC and never handles a filesystem path: `begin-file-save` (Save dialog + `.part` stream), `write-file-chunk` (the awaited invoke IS the backpressure), `end-file-save` (rename), `abort-file-save` (unlink). `show-file-in-folder` takes a card's id: a single save's transferId, or a batch id, which resolves to its first finished file. Only card ids are remembered, for the session, so a batch of thousands of files leaves one entry.
- **Batches and trusted saves add destination channels around the same byte path**, landing in the same `saves` map under `makeBatchFileId` keys that never leave main: `begin-batch-save` (one folder pick authorizes `batchDirs`), `begin-batch-file-save` (one file's stream, opened lazily on first write; zero-byte files open at finish), `save-free-space`, `begin-auto-save`/`authorize-auto-batch` (dialog-less, into `autoSaveDir()`), `release-batch`. `choose-download-directory` is a separate picker because `begin-batch-save` registers `batchDirs` as a side effect. Pushes and shared-folder downloads claim a destination through one `claimDestination` (`lib/saveIo.ts`): a save or a batch folder, behind a dialog or not, then `save-free-space`, giving back a claim short of room.
- **Auto-chosen names are collision-suffixed Explorer-style** (`suffixedFileName` checks the target, its `.part` and active saves).
- **Every `.part` write in main goes through one keyed sink (`main/partSink.ts`)**: file saves by transferId (landing is the rename plus Mark-of-the-Web) and the chat image and soundboard caches by hash (landing re-hashes before the rename). The final name appears only when a write lands, so a torn transfer never looks finished, and an end that fails removes its `.part`. A key stays held until its end settles, because a second write of the same hash opening meanwhile would truncate the `.part` being verified and could land a torn file under a verified name; an abort frees its key at once, so a retry right behind it can reopen. `will-quit` destroys open streams and batch state.

## Content caches (main)

- **The chat image and soundboard caches are one module, `main/contentCache.ts`**, each an instance over `userData/<dir>/<sha256><ext>`. The renderer names only a hash; every method taking one validates it (sanitized hash, one of the cache's extensions) before it becomes a path, and `resolve` is the only way a `chickadee-img://` name does.
- **A file's mtime IS its last-used time**: every read touches it (best effort, un-awaited), instead of a second index that could drift from the bytes.
- **Retention is planned purely (`main/contentCacheLogic.ts`) over one partition**: the files backing a hash the cache keeps (clips the manifest references; images keep none), the evictable rest, crash debris (`.tmp-*`, `*.part`), and foreign files, which nothing ever deletes. The startup sweep removes debris, evictable files past the TTL, then the coldest past the byte cap, and reports kept hashes with no file. The kept set is read BEFORE the scan, or a file added mid-scan would be reported missing and its record deleted. After each accepted file a debounced, single-flight budget check drops the coldest evictable files past the cap, since a peer flooding fresh hashes grows a cache that age alone cannot bound.

## Upload and download limits

- **One upload cap (`uploadLimitMbps`) throttles every upload**, the shared folder's included, through one shared token bucket (`lib/transferLimits.ts` over the pure `lib/tokenBucket.ts`), awaited per chunk via `createSendLink`'s `throttle`, because a DataChannel otherwise competes with the call's media for the uplink. By default it binds only while in a room (`transferLimitScope`).
- **The download limit (`downloadLimitMbps`, same scope) is enforced by the SENDER.** The sender's own cap follows the sender's call, so a host outside a room uploads at full speed and floods a downloader's call (a DataChannel backs off only on loss, call media on delay). The receiver's only brake, pause/resume, lets megabytes through per cycle. So a receive link sends `{t:'limit'}` when its channel opens and on every change (`downloadLimit`), and the send link paces at that on top of its own cap, floored at `MIN_PEER_LIMIT_BPS` so a near-zero request can neither park a serve slot nor overflow `setTimeout`.

## Shared folder

- **One local folder a user publishes to people they choose**, who browse it and pull from the host's disk while the host is online (Settings → File Sharing, off by default).
- **Access is per Space** (`sharedFolderSpaces`): absent means Off, else `everyone`, or `trusted` against ONE global `trustedFolderViewers` list (also switchable from the right-click menu). Absent is the default so a new or re-added Space starts hidden; `deleteSpace` drops its entry. The Space Owner can switch shared folders off Space-wide ([moderation.md](moderation.md)).
- **Everyone mode rides presence** as the `sharedFolder` space-delta mirror. **A Trusted-viewers share never touches presence**: the host sends each online viewer a directed `shared-folder-notice`, re-sent per session, so nobody else can tell the share exists. A notice only decides whether a button shows.
- **The host authorizes EVERY request** (`authorizeRequester`) and re-asks every running grant whenever an input changes, which is what ends a download already in progress when a viewer is removed.
- **A sharer's USERS row keeps its folder button visible** by default (`alwaysShowSharedFolderButton`, Settings → User Interface), so a share is noticeable; the row's other actions stay hover-only and take no width until revealed, so an idle row never truncates a name.
- **The catalog travels P2P as one bounded payload** (at most 10,000 files, the whole tree, marked `upTo` so its size is a bound), fetched conditionally on open and every 30 s while focused. A host whose revision matches answers `unchanged` with no connection, which makes the polling free; the server never sees a file name.

## Shared folder: host (main)

- **Main owns the index and every byte** (`main/sharedFolder.ts`, decisions pure in `sharedFolderLogic.ts`). The renderer names a catalog path and size; main opens the file only if the index holds it at that size, its realpath stays inside the root's, and `fstat` still matches size and mtime. Naming the size too means a host that rescanned in between can never serve one file under another's name.
- **The index is built on demand; the watcher only marks it dirty**, so an idle share costs a guard check.
- **The root is re-judged on every scan, never trusted from the pick** (`evaluateShareRoot`): drive roots, the home folder, and system and app-data folders (anything holding `userData`) are refused; the shared and download folders may not overlap either way, or received files would be published on arrival. A broad personal folder is allowed with a warning.
- **The host uploads two jobs at once** (one per requester, a queue of 8, then `busy`) under the same upload cap as pushes, with an upload card, a session-only "Recent downloads" log, a cue and a toast.
- **The host reads through `lib/diskSource.ts`** in 1 MiB blocks sliced into 64 KiB chunks (about 2,000 IPC calls for 2 GB instead of 32,000). Every open handle closes when its payload ends however it ends, and all of them when the renderer reloads.
- **Nothing in this feature deletes inside the share.**

### What Node reports about Windows files (Electron 42 / Node 24, NTFS)

These facts set the scan's rules:

- `readdir(withFileTypes)` reports junctions and symlinks as NEITHER file nor directory, so indexing only `isFile() || isDirectory()` never follows a link and needs no `lstat`. A junction's realpath resolves outside the root, so serve-time containment checks the realpath too.
- A cloud-only OneDrive file is a plain file with `blocks === 0`, but so is a tiny file NTFS keeps inside its MFT record (seen at 50 bytes); `isCloudOnly`'s 4096-byte floor tells them apart. Serving a placeholder would make OneDrive download it onto the host first.
- Listing a folder bumps its last-access time, which the recursive watcher reports as a `change`; the watcher ignores `change` on folders it indexed, or every scan dirties its own index.
- Writing `file:Zone.Identifier` works on NTFS and fails harmlessly on FAT, exFAT and some network drives.
- `rmSync` with `recursive` can leave a junction behind without throwing.

## Shared folder: viewer

- **One pull is one job and one card; a request is at most 256 files over one link**, chained under one card. `useSharedFolderFetch` runs a host's jobs one at a time over `webrtc/pull.ts`, which accepts a signal or cancel only from the session the request went to and ends a chunk whose host goes 45 s silent as a retryable error.
- **A download keeps the picked folder's tree and lands as `Mods` or `Mods (2)`**, never overwriting or merging, after a free-space check. Main allocates the top folder once per batch in `topDirs`, keyed by the REQUESTED name so `.git` and `git` (which sanitize alike) never merge.
- **Retry asks only for what did not arrive, into the same folder**: a batch that ends in error keeps its folder authorization until the card is dismissed. Files the host no longer has arrive as `skip` frames, so a job can finish with some skipped; a job that got nothing is a retryable error.
- **A single file's save opens before its request** (a batch opens each lazily via `lib/saveIo.ts`), so the pull aborts it when the request ends before its link; left open, main would still hold the id and refuse the Retry's save.
- **A card ends its own work in its `settled` hook** (a download's request, an upload's serve, a push's offer or pull), not in `cancel`, since every way a card ends passes through there. A card settles once: `useTransferCards` writes every change to its live list before React renders it, because a link's end and a tray cancel can land in the same tick, and a list refreshed only on render would let both settle it (two cues, two Recent downloads rows). A flow opens its card once (`open`) and moves it only through the handle it gets back (progress, patch, settle, revive, one timer). An id someone else chose is checked with `has` first: an offer naming a card in the tray is ignored, and a download request whose id a card still holds is declined `busy` in `decide`, before a queued serve could open a second card under it.
- **`useSharedFolderFetch`, `useSharedFolderServe` and the pull they share are each built once per mount** (a factory held in `useState`; the pull lives in `useFileTransfers`, answered by the serving half). App re-renders often and their jobs, queues and maps live in those closures.

## Pulls (`webrtc/pull.ts`)

All four pulls (chat images, soundboard clips, the shared folder, an accepted push) run on one module that owns what each repeats: request ids, one link per request, the session binding (a signal or cancel counts only from the session the request went to or came from), the requester's watchdog, the serving side's slots and backlog, and teardown.
