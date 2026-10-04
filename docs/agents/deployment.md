# Deployment, ICE & hardening

The signaling server's deployment, failover endpoints, the embeddable local server, ICE, server hardening and resource bounds. Self-hosting for users: [docs/self-hosting-signaling-server.md](../self-hosting-signaling-server.md).

## Production

- **Signaling runs on Bun**: the `oven/bun` image runs `apps/signaling/src/index.ts` directly (no build; Bun resolves shared's `.ts` entry). `apps/signaling/Dockerfile` builds from the **repo root** context and runs `bun install --ignore-scripts`, because the root `prepare` script calls git, which the image lacks.
- **Render auto-deploys from `main` on every push: merging to `main` IS a production deploy of the signaling server.** The server ships before clients that depend on it. Branches: `main` and `dev`.
- **The packaged app defaults to `wss://chickadee-signaling.onrender.com`** (chosen via `app.isPackaged` in `buildConfig`), overridable by env or a `.env` beside the exe.

## Failover endpoints

An outage of the one hosted server stops everyone from JOINING (an established call survives, media being P2P). So the client walks an ORDERED endpoint list: `resolveEndpoints` (`packages/shared/src/signalingEndpoints.ts`, pure; in shared because `buildConfig` parses the same env var) builds it, and `useSignaling` walks it via `endpointsRef`/`endpointIndexRef`.

- **The backup list is SPACE state, never a per-user preference.** Failover works only if every member walks the same list in the same order; one member with a private list fails over alone into an empty room. So it is owner-managed (`set-space-fallbacks` → `space-fallbacks-state`), mirrored to and persisted by every member like `bannedUsers`/`locked`, and re-seeded via `seed-moderation.fallbackUrls`. The mirror is required, not redundant: **the list cannot be delivered through the server it replaces**, so it must be on disk before the outage.
- **A Space's pinned `customSignalingUrl` REPLACES the app default rather than preceding it**: a private deployment failing over to the public server would send its join (and join secret, which an open server accepts) there and resurrect the Space under the same id.
- **Rotation happens on EVERY failed attempt**, not after the ~85 s reconnect burst (`reconnectPolicy`), and wraps, so a recovering endpoint is retried next lap.
- **The last-known-good endpoint is remembered per Space and TIME-BOUNDED** (`ENDPOINT_PREFERENCE_TTL_MS`, 12 h), so a group that failed over to a friend's PC returns to the hosted server once it recovers. A future timestamp counts as stale (clock jumps).
- **That preference is its own key, never written into `SpaceInfo.customSignalingUrl`**: `useSpaces`' connection effect depends on that field and `signaling.join` rebuilds the mesh. For the same reason the effect depends on the endpoint **signature**, never the array identity, and the Space's backup list falls back to a module-level empty array.
- **`verifySpace` probes ALL endpoints in parallel**: during an outage an invite-code Space may exist only on a backup, and a sequential probe costs the full 8 s timeout per dead host. A Space's own list arrives only once joined, which is what `CHICKADEE_SIGNALING_URLS` covers.
- **`sanitizeSignalingEndpoints` is the real gate, server-side**: these URLs are broadcast to every member and handed to a WebSocket constructor, so the ws:/wss: allowlist (`normalizeEndpoint`) and the `MAX_SPACE_FALLBACKS` (4) cap are enforced there, not in the UI.
- **Nothing ships a default backup**: a hardcoded second URL that is not running turns a clear "server is down" into a slow walk through dead hosts. `SignalingState.endpoint`/`usingFallback` are surfaced because failover is otherwise invisible.

## Two ways out of an outage

They differ in whether the server has to be up, so keep both, and keep the copy honest about which is which.

- **Pre-arranged: the owner's backup list.** It rides the signaling server, so it can only be set up while things work; `FallbackServerList` is gated `canEdit && isLive`. Edited in Space Settings; Settings → Connection only reports whether one exists.
- **Recovery: `SpaceInfo.customSignalingUrl`**, editable by EVERY member and a purely local write (`editSpace`; the only server call in that save is `rename-space`, skipped unless the name changed), so anyone can repoint their client with nothing reachable. Changing it feeds `useSpaces`' endpoint memo and so its connection effect, so the reconnect is immediate. It is one value with two entry points: Settings → Connection (where a user goes when the connection is broken) and Space Settings. Host mode's URL rows carry **"Use for this Space"**, which writes it directly.
- **Settings → Connection is ordered read-only state, then actions**: **Status** (the current signaling server and its backups) is open; "Use a different signaling server" and "Host a signaling server" sit behind a collapsed **Advanced Connection Settings** disclosure (`components/settings/SettingsDisclosure.tsx`), as recovery tools.
- **A collapsed disclosure does not render its children, so it must open for settings search**: `SettingsDisclosure` takes the `sectionIds` it contains and the `openSectionId` being jumped to and opens itself on a match (an effect, so the user can collapse it again), and `SettingsModal.scrollToSection` defers the scroll by a macrotask for both callers (search results and the sidebar sub-item nav).
- **Every user-facing string says "signaling server"**, matching the connection errors ("Lost connection to the signaling server"), so the setting reads as the fix for the error.
- **Two traps the copy covers**: a pinned server that stops responding (the override hint switches to "clear the box and save" when `signalingStatus === 'error'` and an override is set), and stopping host mode while the active Space is pinned to one of this PC's own URLs (warned in the host section).

## Embeddable server

- **`apps/signaling` is a factory**: `startSignalingServer(config)` (`src/server.ts`) has no import-time side effects; `src/index.ts` calls it with `loadConfigFromEnv()` (Docker and `bun src/index.ts` unchanged), and `src/embed.ts` is the desktop app's entry, a SEPARATE subpath export, since importing `.` would bind :8080 as a side effect. Only `port`/`joinSecret`/`allowedOrigins` are per-instance; the `MAX_*` bounds stay module-level env reads.
- **Await `RunningSignalingServer.ready`**: ws reports a bind failure as an `'error'` EVENT, not a throw, so without it a caller sees success and then an unhandled `'error'` kills the process. The error listener stays attached for the server's life, since a post-bind `'error'` with no listener is fatal in Node.
- **`close()` calls `resetState()`, which cancels the roster's expiry timers and `spaceGraceTimers` before clearing the maps**; a timer left armed across stop/start would fire against the next run's state and tear down a Space that shares an id.
- **Desktop side**: `main/localSignaling.ts` (start/stop/status IPC, a port scan from 8080 via `portCandidates`, since EADDRINUSE is routine) over the Electron-free `main/localSignalingLogic.ts` (`pickLanAddresses`: IPv4, non-internal, home-router ranges first, 169.254 link-local last since it means DHCP failed).
- **Bundling**: `ws` is a real `dependency` of the desktop app (electron-builder prunes dev deps) and stays external; `@chickadee/signaling` is bundled into main through `externalizeDepsPlugin`'s `exclude`, like `@chickadee/shared`.
- **Reachability, not the server, is the limit**: LAN works with no configuration, the internet needs a port forward or tunnel, so the UI shows the URL to share rather than advertising one.
- **An older client hosting a Space serves its own bundled protocol** (so, for example, it drops chat images).

## ICE

- **STUN-only by default, TURN opt-in.** `STUN_SERVERS` lists three independent providers (Google, Cloudflare, Nextcloud on :443) so one outage cannot sink candidate gathering; TURN comes only from `CHICKADEE_TURN_*` env. There is no public TURN default: free public relays are unreliable and each doomed allocation costs every negotiation. Symmetric NAT on both sides needs a self-hosted TURN.

## Hardening and access

- **The server is open by default**: any client with a (non-secret) `spaceId` can join. Private deployments lock down with `CHICKADEE_JOIN_SECRET` (clients send a matching `secret` in `join`) and `CHICKADEE_ALLOWED_ORIGINS` (empty allows all, since the Electron client sends no Origin).
- **Every client field is validated or clamped by shared helpers** (`packages/shared/src/sanitize.ts`: `sanitizeAvatarDataUrl` 256 KB + image mime, `clampString`, `sanitizeStatus`, `sanitizeAccentColor`, …), the socket has a WS `maxPayload`, and each connection is rate-limited (200 msg/s; window math pure in `logic.ts`). `parseClientMessage` rebuilds each message by its row in `CLIENT_WIRE` ([protocol.md](protocol.md)), so handlers take typed fields and check none: `join-room`'s room is clamped like the join's (a non-string lands in no room rather than matching a room's key and slipping its user limit), and chat's `reaction` relays as `true` or not at all.
- **The socket listener catches per message**: a handler that throws logs the message type and drops that one message, because an uncaught throw there exits the process and takes every Space's in-memory state with it. The embedded server runs inside the host's Electron main, so the same holds there.
- **The renderer binds what parse and Import validated, unchecked**, to an `<img src>` or a CSS custom property: `parseServerMessage` rebuilds each message by its row ([protocol.md](protocol.md)), and `readSettingsBackup` checks a backup's avatar, accents and Spaces by the same rules, because a Space may point at ANY signaling server and a backup may come from anyone.
- **`broadcast`/`broadcastSpace` serialize a message ONCE and reuse the string** (lazily, so a broadcast to nobody costs nothing); a per-recipient `send()` would re-encode a ~256 KB avatar-bearing `space-peer-update` per member. `send` is for directed messages.
- **External links pass three independent gates, and all three stay**: `lib/chatText.ts` only mints `https?://` or bare `www.` candidates; `sanitizeExternalUrl` (shared) vets each before an `<a href>` exists, degrading a reject to plain text; `main/index.ts`'s `setWindowOpenHandler` allowlists `http:`/`https:` for `shell.openExternal`. The renderer gate is not redundant: Chromium executes an in-page `javascript:`/`data:` href in the renderer without ever reaching the window-open handler. Any new peer-controlled URL surface needs the same renderer-side gate.

## Resource bounds

The server is one in-memory process on a small instance, so every unbounded map or connection count is an eventual OOM. Bounds live in `apps/signaling/src/config.ts` (env-overridable); decisions are pure in `logic.ts`.

- **Connections**: `MAX_CONNECTIONS` (2000) refuses new sockets rather than degrading everyone; `MAX_CONNECTIONS_PER_IP` (25) is generous because a household or CGNAT shares one address. `resolveClientIp` takes the **LAST** `x-forwarded-for` hop: behind a proxy `remoteAddress` is the load balancer, and the proxy APPENDS what it saw, so a forged header only pollutes earlier entries. Count in the `connection` handler, never `verifyClient`, whose rejection fires no `connection` event and so would leak an increment. **Every socket keeps its `close`/`error` listeners to the end**, because they release its slot: a ghost evicted without them would spend a slot for good, and after 25 reconnects the address would be refused. So `handleDisconnect` acts only on a connection still registered: the evicted ghost's own close comes after its eviction, and one socket can end through both `error` and `close`.
- **Space size**: `MAX_SPACE_MEMBERS` (100) bounds `broadcastSpace` fan-out, gated in `handleJoin` before the ghost cleanup. `evaluateSpaceCapacity` counts distinct `userId`s and always readmits an existing member, since a reconnect races its own unreaped ghost.
- **Sticky Space state** (see [moderation.md](moderation.md)) outlives `scheduleSpaceCleanup`, so it is LRU-capped: `touchStickySpace` (on join) keeps recency and evicts past `MAX_STICKY_SPACES` (2000). **Banners get their own `MAX_STICKY_BANNERS` (128)**: one banner is up to 400 KB against a few hundred bytes for the rest, and banner eviction self-heals (the next joiner reseeds) while governance eviction does not. **The Space chat catch-up gets `MAX_STICKY_SPACE_CHATS` (256)** for the same size reason (up to `CHAT_REPLAY_MAX` lines, tens of KB); evicting it costs only the replay, since every member keeps their own log. `planLruEvictions` takes an `isEvictable` predicate, and `touchStickySpace` passes "has no live connections", because a Space occupied for days gets no new joins and drifts to the old end; an over-cap map with nothing evictable stays over cap. `spaceIdentities` also caps per Space (`MAX_IDENTITIES_PER_SPACE`, 256), skipping the owner and anyone connected.

## Dependencies

- **`js-yaml` is pinned by a root `overrides` entry** (see `overridesNote` beside it): it is the one advisory that reaches the packaged app, since `electron-updater` parses the update feed's `latest.yml` with it. The committed `package-lock.json` is what enforces it; the override declares intent for a regeneration. **After touching `overrides`, verify with `npm ls <pkg> --omit=dev`**: npm 11 reported "up to date" without applying a new override here, and `npm audit fix` was what moved it.
- **Every other `npm audit` finding is in the `electron-builder` dev tree** (build-time only). Its proposed `--force` fix is a major electron-builder downgrade that breaks the build, so leave it.
