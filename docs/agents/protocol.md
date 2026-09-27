# Signaling protocol

The client/server message unions and the relay patterns: per-peer mirrors, the stage slot, directed Space relays. Pattern 4, server-authorized commands, is [moderation.md](moderation.md).

## Messages and transport

- **`ClientMessage` and `ServerMessage` (`packages/shared/src/protocol.ts`) are separate discriminated unions**: the server stamps `from`, clients only set `to`. `@chickadee/shared` is split by domain and flat-re-exported from `src/index.ts`; import from `@chickadee/shared`, never a domain file.
- **Relayed WebRTC messages are `offer`/`answer`/`ice-candidate` plus `relink`**, the mesh recovery teardown ("close your link to me; my fresh offer follows"). It exists because a recreated `RTCPeerConnection` mints a new DTLS certificate the remote's old pc can never accept, so both sides must rebuild.
- **A wire string looks a table up with `Object.hasOwn`, never `in` or a bare index**, because an inherited key such as `toString` passes `in`, and the sender chooses the string.
- **`hooks/useSignaling.ts` is the transport**: the socket, `send()`, `subscribe()`, and `setMirror()`. Every inbound message reaches its listeners first, then the presence store (`lib/presence.ts`: connection status, `selfId`, `peers` and the rest of what the server says about everyone), which it alone writes. `applyPresenceUpdate(state, msg)` is that store's pure, exported, unit-tested reducer; keep it pure.

## Pattern 1: per-peer mirrors

Every per-peer state peers see about each other is a **mirror**, described once in `PEER_MIRRORS` (`packages/shared/src/peerMirrors.ts`): what it puts on the wire, which `Peer` field it writes, how far it fans out, and whether the join carries it.

Adding one:

1. Add a field to `Peer` and a `*-state` message to both unions.
2. Add a `PEER_MIRRORS` row (`wire` / `patch` / `scope`, plus `join` if the join carries it; every space-scoped row must) and init the field in `handlers/room.ts` `handleJoin`.
3. Set it on the **Local Peer** from the module that owns the value: `signaling.setMirror(type, payload)` in an effect keyed on that value, so every path that changes it (a toggle, `onended`, a teardown, Reset, Import) reaches the record. `signaling.send` takes a `NonMirrorMessage`, so a mirror cannot bypass the record.
4. React to it in the mesh `subscribe` handler if it affects media.

No server handler, dispatch arm or reducer case is needed: `applyPeerMirror` (`apps/signaling/src/handlers/mirrors.ts`) and `applyPresenceUpdate` both read the table, so a mirror cannot reach one side and not the other. Both consume it through a cast, since TypeScript cannot correlate a narrowed `msg` with the entry it selects.

Rules the table depends on:

- **`wire` builds a fresh literal, never a spread of the parsed message.** A client can put anything on the object it sends, and this is a room- or Space-wide fan-out; a spread would relay attacker-controlled properties.
- **The Local Peer (`lib/localPeer.ts`) is the only thing that tells a new socket our state.** Each join is built from the latest values it holds, so a reconnect carries state as it is now. Mirrors the join does not carry follow the join on every socket, because the server builds a fresh socket's Peer with defaults. A room change needs nothing: the server keeps the Peer across `join-room`. `handleJoin` reads the join itself rather than from the table, so `handlers/room.test.ts` checks that every mirror a row says rides the join lands on the Peer.
- **`scope` decides the fan-out**: `room` broadcasts to the room; `space-full` also sends the whole `SpacePresence` via `broadcastSpace`; `space-delta` sends only the changed fields. The client applies room updates to `peers[]` and Space updates (`space-peer-update`, `space-peer-*`) to `spacePresence[]`.
- **Use `space-delta` for any Space-wide mirror whose trigger is automatic or frequent.** `space-peer-update` ships the whole `Peer`, avatar included; on an idle-timer status flip that re-fanned every avatar across the Space, tens of MB an hour in a 30-member Space. The delta rows (status, soundboard manifest, shared-folder flag) send `space-peer-status` / `space-peer-soundboard` / `space-peer-shared-folder`, and the client PATCHES those fields, so a delta cannot clobber a newer avatar. **Each delta row carries its own `delta` builder**; one shared fall-through literal would fan out the wrong fields for every row but one, and the table's test asserts a builder on exactly the delta rows. A client too old to know a delta type misses it until the next full presence event.
- **`customStatus` rides `status-state` / `space-peer-status` with `status`**, because the dot and the line under the name are one concept set from one editor. So **an absent `customStatus` means "none", not "unchanged"**: the field is required on both unions and the Local Peer holds the pair as one entry, set from one effect in `useCustomStatus`. The expiry stays off the wire: it is a local timestamp only the setting client acts on.
- **`MAX_CUSTOM_STATUS_LEN` (60) clamps by grapheme** (`clampGraphemes`, `packages/shared/src/text.ts`); a `slice` can split an emoji and leave a lone surrogate. An unknown status emoji is stripped, never a reason to reject the line (the `sanitizeSoundboardIcon` rule).

## Pattern 2: server-arbitrated single slot (stage spotlight)

The stage is one slot per room, arbitrated by the server, and not a mirror. The server keeps `spotlights` (`RoomId → { holderId, kind }`). `claim-spotlight {kind, force}` is granted if the slot is free, already yours, or `force` is set, then `spotlight-state {holderId, kind}` is broadcast to the whole room, claimant included; a blocked non-`force` claim gets `spotlight-busy {holderId}`, which drives the take-over prompt. `release-spotlight`, disconnect and room-leave clear it. `welcome` carries the holder for mid-joiners. The decision is the pure `evaluateSpotlightClaim` (`apps/signaling/src/logic.ts`); handlers are in `handlers/spotlight.ts`. Client state (`spotlightHolderId`/`spotlightKind`) lives in the presence store; the actions live in `hooks/useStageSpotlight.ts` (see [media.md](media.md)).

## Pattern 3: directed Space-scoped relays

- **A directed relay looks its target up in `spaceConnections` by session id**, so it reaches a peer in any room of the Space. It is neither the room-scoped `relay()` nor a mirror, and the server tracks nothing. All consumers share the clamp-and-resolve preamble `resolveRelayTarget` (`handlers/relayTarget.ts`); `resolveSpaceTarget` is its target half, for a message with no request id.
- **A push** (`file-offer`/`file-cancel`, then the `file-fetch-*` pull, all in `handlers/fileTransfer.ts`): the server sanitizes the offer's name and size (`sanitizeFileOfferMeta`) and a batch's whole `files` array (`sanitizeFileOfferFiles`: 2..`MAX_BATCH_FILES` entries, one bad entry drops the offer), and clamps the cancel reason. When `file-offer.files` is present, `transferId` is the batch id. Accepting is a `file-fetch-request` naming the offer by that `transferId` (clamped like every id; one naming none is dropped); the rest of that pull is addressed by its own `requestId` and relayed like the pulls below, `-signal` SDP/ICE verbatim.
- **The three pulls copy that shape with their own message types**, because each client consumer pattern-matches on exact type strings: `soundboard-fetch-*` (`handlers/soundboard.ts`), `chat-image-fetch-*` (`handlers/chatImage.ts`) and `shared-folder-fetch-*` (`handlers/sharedFolder.ts`). A pull has no `-answer`: the possessor opens one send link for what it can serve, or replies `-cancel`, and `-signal` carries the request's own id. Client-side these three and the push's `file-fetch-*` all run on `webrtc/pull.ts` (see [file-sharing.md](file-sharing.md)).
- **The shared-folder family is the one with gates of its own**: the owner's Space switch drops all of it, and requests and `shared-folder-notice`s spend a per-connection window (`Connection.sharedFolderRate`) that drops rather than closing the socket; signals are never charged, since one link trickles several. A download request names each file by catalog path AND size, sanitized by rejection (`sanitizeSharedFolderPath`); one bad ref drops the whole request so no index can shift.
- **New WebRTC consumers get new message types.** `usePeerMesh` treats any inbound `offer` as a media-mesh link.
