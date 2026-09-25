# Moderation & governance

Space Owner and Room Moderator authority, identity binding, sticky Space state and room governance. This is Pattern 4 of the protocol: server-authorized commands over sticky Space state plus derived room state (`apps/signaling/src/handlers/moderation.ts`).

## Roles

- **Space Owner** (gold crown): the `spaceOwners` record, transferable. Can kick from a room or the Space, ban/unban by `userId`, lock the Space, lock any active room, rename the Space, manage every room, set the Space's fallback servers and switch shared folders off Space-wide.
- **Room Moderator** (silver crown): the room's longest-present member. Can kick from the room and lock it while the owner is away. **Derived, never stored**: `roomModeratorId(roomId)` is the first entry of the room's insertion-ordered members Map. A join cannot change it, so only the two leave paths call `syncRoomModerator` (broadcasting `moderator-state` room-wide), and `welcome` carries `moderatorId` at BOTH welcome sites. The owner outranks the moderator (`isOwner || isModerator`) rather than taking the slot. Accepted: a moderator's reconnect blip passes the role on.
- **Every moderation command is authorized by the pure `canModerate` matrix over `ModAction`** (`packages/shared/src/moderation.ts`, unit-tested; `OWNER_ONLY_ACTIONS` lists the owner-grade ones) and is a **silent no-op on deny**: a deterrent, not a security boundary. The matrix confines a moderator to their own room, so a command that names a room instead of a target (the room lock) passes that room to `allowed`. Space metadata (`rename-space`, the banner, the UI accent; `handlers/spaceMeta.ts`) is owner-gated the same silent way.

## Identity binding

**`userId` is bound to a per-Space identity token, and the whole authority model rests on it.** Every member reads every other member's `userId` off presence, and ownership, `canModerate`, the room-creation quota and the file-transfer trust list all key on it; unbound, asserting someone's `userId` in a `join` would claim their authority.

- The client mints a `crypto.randomUUID()` per Space (`SpaceInfo.identityToken`), persists it, and replays it on every join, reconnects included. It travels only client → server.
- The server's sticky `spaceIdentities` (spaceId → userId → token) is **adopt-if-absent, enforce-if-present** (`evaluateIdentityClaim`, pure); a mismatch is `join-denied {reason:'identity-conflict'}`.
- **The gate runs BEFORE the ghost cleanup in `handleJoin`.** The cleanup evicts any live connection with the same `userId` (right for a genuine reconnect on a half-open socket); gating after it would let an impostor disconnect the real user on every rejected attempt.
- **A join must carry both halves.** `sanitizeJoinRequest` drops a join with no `userId` (like one with no `spaceId`) unanswered, and a join with no usable token is denied even for an unclaimed `userId`, since admitting it would leave that `userId` unbound for someone else to claim.
- **The token outlives the Space's local record**: removing a Space moves it to `removedSpaceIdentityTokens` and `ensureSpaceIdentityToken` restores it on re-add, because the server keeps the binding and a re-minted token would lock the user out until the server restarts.
- **The cap `MAX_IDENTITIES_PER_SPACE` never evicts the owner's binding or a connected member's**: an evicted binding is a claimable `userId`, so throwaway joins could otherwise push the owner out and take the Space.
- Accepted limit: the map is in-memory, so right after a server restart binding is first-claim-wins. No client can honestly re-seed it (any client can assert any binding).

## Ownership

- **Every join carries the joiner's saved `ownerId`, adopted only when the server has no record**, so a restart restores the owner everyone recorded. A Space is unowned only when nobody who connects knew one, and a `null` welcome never erases the saved owner.
- **Every join reads the owner from the Space record as its socket opens** (`JoinParams.spaceFields`), never from what `join()` was given, and the record follows `welcome`/`owner-state`: replaying a pre-transfer owner into a restarted server would hand the Space back. The banner, UI accent and room list ride the join the same way, so a reconnect cannot seed a restarted server with values from before a change either.
- **An unowned Space is strict until claimed**: nobody passes the owner checks (members can still create their one room). `claim-ownership` is the manual claim, offered only while connected to that Space, since `handleClaimOwnership` cannot act for any other.
- Accepted: a member offline across both a transfer and a restart who reconnects first restores the previous owner.

## Sticky Space state

- **`spaceOwners`, `spaceIdentities`, `spaceBans` (userId → display name at ban time), `spaceFallbacks`, `spaceNames`, `spaceLocks`, `spaceSharedFoldersOff`, `spaceBanners` and the room list `spaces` survive `scheduleSpaceCleanup`**; all of them vanish only on a full server restart.
- **Every member persists the moderation mirror** (`SpaceInfo.bannedUsers`/`locked`, from Space-wide `ban-state`/`space-lock-state`/`welcome` fields), and the client a connection confirms as owner sends one idempotent `seed-moderation`. The server adopts each part only if it has no record (`shouldAdoptSeed`).
- **The room list is sticky because rooms carry saved settings** (`userLimit`, `featuresOff`). A joiner seeds it only when the server holds no record, so a member's stale copy can win only right after a restart.
- **`spaceNames` + `welcome.spaceName` are how a rename reaches anyone not connected for it**, the same shape as the banner and UI accent. `welcome` omits the field when there is no record (omit-means-keep), so a post-restart welcome cannot blank a client's name before the owner reseeds. The name's seed is **owner-only** (inside `seed-moderation`): a non-owner's copy may be `parseSpaceName`'s un-slugged guess from an invite code, which must not outrank the real name.
- **An owner edit (name, banner, UI accent) made while that Space is not live is held in `SpaceInfo.pending` and PUSHED on the next fresh-join welcome**; otherwise the re-sync would revert it. `decideSpaceSync` decides push and re-sync in one pass, so a pushed field's re-sync is dropped, and a field the welcome shows the server already holding (our join may have seeded it) is not pushed at all. One table in `lib/spaceSync.ts` maps each owner field to its message, for the live send and the push alike. The markers are spent either way (left standing they would suppress every later change), are dropped unsent if that welcome names a different owner, only a welcome with `msg.ownerId !== undefined` can spend them (not a room-switch welcome), and they are stripped on export. Room edits are never held ([spaces.md](spaces.md)). Accepted: last-to-connect wins between two of the owner's own machines. Rename comparison is case-sensitive, so a capitalisation-only rename is a rename.
- **Shared folders are a saved, owner-grade Space switch** (`set-space-shared-folders` → Space-wide `space-shared-folders-state`; `welcome.sharedFoldersOff` omitted without a record; re-seeded through `seed-moderation`). The relay enforces it by dropping every shared-folder message in the Space; clients cancel their own live links, since the server cannot cut a P2P link.
- **`spaceFallbacks` is owner-only** because it decides where every member's client connects on failover (see [deployment.md](deployment.md)).

## Bans, locks and join gates

- **Bans key on `userId`**: a deliberate identity reset evades them (a new `userId` is a new person; accepted), identity theft does not (the token binding). Banning also evicts the target from `spacePresence`, dropping them off the locked-Space allowlist.
- **Space gates run in `handleJoin` BEFORE the ghost cleanup** (`evaluateJoinGate`): ban beats lock; a locked Space admits the owner and anyone in `spacePresence` (members and reconnects within 10 minutes). They reject with `join-denied {reason}`, terminal client-side as status `'kicked'`.
- **Room gates never end the Space session** (`evaluateRoomEntry`, in both room-entry paths): lock beats full; the owner and anyone the lock remembers pass the lock, nobody passes `roomCapacity(room)`. A refused `join` still admits the Space in no room, a refused `join-room` takes the lobby branch, and both send `kicked {scope:'room', reason:'room-full'|'room-locked'}`. The server leaves the old room BEFORE evaluating the new one, so a refused switch lands in no room.
- **A room lock blocks newcomers, not blips.** `roomLocks` is ephemeral (composite room id → the `userId`s inside when it was set; only ACTIVE rooms can be locked). `handleSetRoomLock` snapshots members only on a change (re-snapshotting would drop anyone mid-reconnect), `handleDisconnect` keeps a dropped member's place, and a deliberate leave or room-kick through `handleJoinRoom` gives it up.
- **`endRoomSession` clears the lock with the rest of the room session and broadcasts the unlock**, because sidebars outside the room show the lock and would otherwise keep refusing entry to an empty room.
- **Kicks**: a room-kick sends `kicked {scope:'room'}` then `handleJoinRoom(target, null)` (the Space connection survives; the client calls `leaveRoom()` and toasts). A Space kick or ban sends `kicked {scope:'space', reason}` then a normal `socket.close(4000)` with listeners intact, so `handleDisconnect` runs; terminal client-side, no auto-reconnect.

## Soundboard mute

The room-lock pattern with one deliberate break.

- **`soundboardMutes` (keyed `${roomId}:${userId}`) sits beside `roomLocks` in `state.ts`**: ephemeral, outside `STICKY_SPACE_MAPS`, cleared by `endRoomSession`. `mute-soundboard` is moderator-grade and needs its target inside a room, since state on an empty room is state nothing clears.
- **`handleSoundboardTrigger` checks, in order: the room's saved soundboard switch, the per-user mute, the rate window**, so a muted user never spends budget a later unmute needs.
- **The break: a mute is BROADCAST, not silently enforced.** A muted client plays its own clips optimistically; dropped at the relay alone, the target would hear themselves and reach nobody, indistinguishable from a network fault. `soundboard-mute-state` is room-scoped and rides `welcome.mutedSoundboards` for mid-joiners; as a room-scoped field, a lobby welcome CLEARS it rather than omit-means-keep.
- **The trigger rate window lives on `Connection`**, not in `guards` (every trigger is post-join; the socket-wide `isRateLimited` also covers pre-join messages). It DROPS rather than closing the socket, unlike `MSG_RATE_LIMIT`, and `SOUNDBOARD_RATE_LIMIT` (40/min) sits well above the client's own 6/min so a compliant client is never charged.

## Room governance

- **`update-rooms` is a whole-list replace, diffed server-side by stable room id** (`evaluateRoomsUpdate`, `logic.ts`, pure): the owner may do anything; a member may edit (label, icon, `userLimit`, `featuresOff`) or remove only rooms with `Room.createdBy === userId` (the shared `canManageRoom`), and hold at most one created room after the update (delete-then-recreate in one update is legal).
- **Surviving rooms keep their CURRENT `createdBy`** (anti-tamper); adds are stamped with the sender server-side; unstamped rooms (incl. `DEFAULT_ROOMS`) are owner-managed and count against nobody's quota. `createdBy` persists in every member's room list and re-seeds on join; `sanitizeRoomList` guards seeds and updates (`MAX_ROOMS` cap).
- **`handleUpdateRooms` keys on `conn.space` and ignores the wire `spaceId`**, so a client cannot rewrite another Space's rooms. A denied update resyncs ONLY the sender with the authoritative `rooms-updated`, reverting their optimistic write.
- **Removing a room with a live session empties it**: everyone inside except the sender gets `kicked {scope:'room', reason:'room-deleted'}` plus the lobby return (off `evaluateRoomsUpdate`'s `removed`); the sender's client leaves by itself.
- **Room features are saved room settings, not moderation.** `Room.featuresOff` (`RoomFeature`: soundboard, chat, reactions) rides the room list like `userLimit`, so a room keeps its character across sessions and can be set while empty. `sanitizeRoomFeatures` keeps known features once each in canonical order, which lets the governance diff compare lists as strings. The server enforces the STORED record through `isRoomFeatureOff` for everyone inside, the owner included: `handleChat` drops a message or a reaction by its own feature, `handleSoundboardTrigger` drops a trigger. The lock stays live because it is about who is inside right now.
- **The client derives the feature switches from its room record** (revalidated, since a malformed value would throw in render) and disables the composer (keeping the draft) or the React button, closing an open reaction popover: messages and reactions echo optimistically, so a silent drop would look sent.

## Client surfaces

- **State lives in `useSignaling`** (`moderatorId`/`lockedRooms`/`spaceLocked`/`bannedUsers`); `welcome` merges Space fields omit-means-keep.
- **`RoleStar`** (gold owner, silver moderator; gold suppresses silver) renders in `FriendRow` and `ParticipantTile`.
- **`UserContextMenu` opens for everyone**, because it carries the LOCAL soundboard mute (a preference, not an authority); every moderation item is gated individually at its render site, mirroring `canModerate`.
- **The room lock appears in `RoomContextMenu` and Room Settings' Moderation tab, both gated by one `canLockRoom` in App** so they cannot disagree.
- **`canManageRoom` gates Room Settings' General edits (feature switches included) and Delete Room**, plus the context menu's feature switches and Delete room. The menu opens for everyone. Its switches leave it open, so the Sidebar hands it the LIVE room, not the copy taken at right-click. The sidebar "+" pre-checks the one-room quota with a toast.
- **Room Settings** (a cog on room-row hover, or right-click) is open to every member: General holds name, icon, user limit, the feature switches and a this-device Clear chat history; Moderation holds the live lock; the footer holds Delete Room.
- **The Space lock lives only in `SpaceSettingsModal`'s owner-gated Moderation tab** (lock, transfer, ban list; live-gated to the connected Space), since no switcher tile or banner action holds a live Space. Its name field is disabled for non-owners. Non-owners see "Leave Space" where the owner sees "Delete Space" (the same local-only removal).
- **`joinRoom()` pre-blocks locked rooms, and full ones by `roomCapacity`**, because the server leaves your current room before refusing the next. It returns the refusal instead of toasting it, and `RoomRow` flashes the indicator that refused (the lock or the full count) with the one-shot `refusedFlash`, cleared on `animationend` so a later-mounted icon cannot replay it.
