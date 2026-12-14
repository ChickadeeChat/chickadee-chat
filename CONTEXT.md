# CONTEXT

The domain language of Chickadee Chat. Terms here are the ones to use in code,
commits and docs; where a term names a module, that module is the single place
the concept lives.

Architecture vocabulary (module, interface, depth, seam, adapter, leverage,
locality) is defined in the `codebase-design` skill and is deliberately not
repeated here: this file is the *domain*, not the method.

## Promises

What Chickadee tells its users, each with what it costs. Every claim the app,
Help or a release note makes traces to a line here, and a change that breaks one
amends it here on purpose.

- **No accounts.** Your identity lives on this PC, and only Move to another
  PC's file carries it elsewhere. Lose the PC without that file and you are a
  new person, and the Spaces you own lose their owner.
- **Calls never pass through a server.** Voice, video, screen share and files
  go PC to PC; the signaling server only introduces people, through handshakes
  sealed under the two members' keys, so it can't read them or step into a call
  or transfer. With no relay, a pair on two strict networks cannot connect.
- **The server can't read your text, names or file names.** Chat lines,
  whispers, reactions, chat image details, file offers and each member's name,
  avatar, accent, voice, status and soundboard clips, and the Space's name,
  banner, accent, pinned note and room names, are sealed with the Space key, which rides
  the invite code and never reaches a server. A new Space's or room's id is
  random, so the invite code names nothing. The server still sees what it
  relays in the clear: each member's IP address and one userId per install,
  the same in every Space; who is in which room, muted, speaking, on camera,
  sharing or on the stage, and who watches whom; who whispers, sends files to
  or browses the folder of whom, and when; which built-in sound plays, and the
  hash of each custom clip and chat image fetched; roughly how long each line,
  whisper and status is; and the owner, the ban list, room limits, the Space
  switches and the join secret.
- **Only people with the invite code connect to you.** A direct link opens only
  between holders of the same Space key. Each of them sees your public IP
  address, and your local network addresses (LAN IPv4 and global IPv6).
- **History lives on your PC.** The server keeps a short catch-up of each
  channel, and none of whispers.

Not promised:

- A Space without a key (joined from a code missing its `#key` part) has no
  chat, no file transfer and no direct links, so no calls; its bare Space ID is
  enough to join its rooms.
- A banned member keeps the Space key until the owner moves the Space.
- The server can still stop a call or transfer from connecting, by dropping or
  replaying its handshake, and it sees who connects to whom, when and roughly
  how much.
- The server is trusted with who may join and moderate. Right after it
  restarts, the first member to connect says who owns the Space; members
  follow another owner only along the owner's signed hand-overs, so someone
  else connecting first can make that server unusable for the Space, but not
  take it over.
- The server can show an older name, avatar, accent, status or Space name in
  place of a newer one: a sealed field carries no counter, and the server
  holds each one anyway.

## Space

A group of people. Holds rooms, membership, an owner, and its own connection
settings (signaling URL, backup endpoints, join secret). Shareable by invite
code. A Space exists while its signaling server remembers it, not only while
someone is connected, so an invite code opened hours later still joins it; the
server is in-memory, so a restart (or its eviction of long-idle Spaces) forgets
it, and the next joiner resurrects it from their local copy.

## Room

A call inside a Space. Capped at 8 people, or at a lower user limit the room
sets for itself. A room can also switch off its soundboard, chat or reactions;
like the user limit, that is saved on the room and binds everyone inside, the
owner included. Every room is audio plus optional
video, and a room carries no type field.

## Space chat / room chat

The two chat channels. **Space chat** reaches everyone in the Space, in any room
or none, and is what the chat panel shows in the lounge; **room chat** reaches
the room. Reactions belong to the room alone. The signaling server keeps a short
**catch-up** of each channel (never reactions) and replays it to whoever arrives
next: the room's until its session ends, the Space's past an empty Space. Each
client still keeps its own history.

## Chat log

One channel's messages as this client holds them (the Space's, a room's or a
whisper thread's), with the ones still unread (`lib/chatLog.ts`). Only a
message's author can revise it (an edit, or a delete for everyone), each
revision must go up, and a roll is never revised. A deleted message stays as a
hidden tombstone, so a restore or a replay cannot bring it back, and a second
copy of a message never replaces the first.

## Space key

The secret that seals a Space's chat lines, carried in the invite code as
`<spaceId>#<spaceKey>` (then `#<servers>`: for a Space pinned to its own
server, that server and its backups; for a hosted Space, the host's
addresses) and stored on the Space record. It never reaches a
signaling server, which is why it is separate from the join secret. A Space
created here gets one at creation; one without a key gets it from its owner's
first Copy Code. A member without it cannot read or send Space and room chat, nor
link with the members who hold it.

## Space move

The owner's Move to a new Space (`lib/spaceMove.ts`): a new id, key and name,
sealed for everyone online, who all switch to it at once, each back in their
room, with the record, bans and chat history carried over and the lock left
behind. The old Space then refuses every join, so whoever was offline needs the
new invite code; each mover's joins re-mark it, on the owner's signature, on a
server that never held the mark or lost it to a restart. The only way a Space's id changes.

## Space cipher

What opens and seals a Space's chat lines, whispers, file offers and its move
(`lib/spaceCipher.ts`), under the Space key. It reads the Space record, the
current room and presence itself, so its callers hand it a wire message or a
body and keep only their state. It also says who a whisper can reach and who
we may link with directly: only a member whose published whisper key verifies
under our Space key.

## Whisper

A private text message to one or a few people in the Space (up to seven), in
any room or the lobby. Each distinct set of people is one **thread**, listed in
the chat panel's Whispers tab; a whisper also shows as a short **preview** in
the room's chat (the Space's in the lobby) for the people in it. The server
keeps no copy and delivers only to those online.

## Peer

One connected participant as the room sees them: session id, stable `userId`,
and the presence fields everyone mirrors (name, muted, speaking, camera,
screen, deafened, status and custom status, avatar, accent, voice preference,
soundboard manifest, shared-folder flag, whisper key, video subscriptions).

`userId` is stable across reconnects and is what every authority decision keys
on: it is the install's identity public key, which every join proves by
signing the server's challenge and every published whisper key is signed by.
The session `id` is reminted on every socket. Diff membership on `userId`,
never on the session id.

## Peer mirror

A per-peer state change that the server records on the `Peer` and relays to
everyone who needs it: muting your mic, turning on your camera, changing your
avatar.

Every mirror is described once, in `packages/shared/src/peerMirrors.ts`:

- **`wire`** clamps the inbound payload into a fresh literal. Building a new
  object rather than spreading the raw message is what stops a client
  smuggling extra properties into a room-wide fan-out. The server's parse runs
  it on the client's message, and the client's parse again on the relay.
- **`patch`** maps that payload onto `Peer` fields. Both the signaling server
  and the renderer's presence reducer use it, so the two cannot drift.
- **`scope`** is how far it fans out (see below).
- **`join`**, on the mirrors a fresh socket's Peer is built with, names the join
  fields that carry it. Client-only: the server's `join` row still reads the
  join itself, and a server test checks every mirror a row says rides the join
  lands on the Peer it builds.

Adding a mirror means adding a row plus its two protocol union members (a
`space-delta` row also names its `SpaceDeltaMessage` member), and
setting it on the Local Peer from whatever owns the value. It does *not* mean
writing a handler, a dispatch arm, a reducer case, or anything that re-sends it
after a reconnect.

## Mirror scope

How far a peer mirror travels:

- **`room`**: the room only. Media and voice state, which is meaningless
  outside the current room.
- **`space-full`**: the room, plus the whole `SpacePresence` record to every
  space member. Correct when the whole Peer genuinely changed: avatar, accent.
- **`space-delta`**: the room, plus only the changed fields space-wide. Used by
  every Space-wide mirror but name, avatar and accent (status, the soundboard
  manifest, the shared-folder flag, the whisper key), because each changes
  often or on its own and touches few fields: status flips on an idle timer
  with no user action, and a manifest is re-sent on every library edit, so a
  full fan-out would re-send that member's avatar across the Space each time. The row names its message type, `spaceDelta`
  builds it from the mirror's payload and the row's `patch` applies it, so the scope and the wire shape cannot drift apart.

## Local Peer

This client's own Peer as the server should hold it: the latest value of every
peer mirror this client owns, in one record (`lib/localPeer.ts`, held by
`useSignaling`). A mirror reaches the current socket when it differs from what
that socket has been told. Every join is built from the same record and
followed by the mirrors it does not carry, so a new socket learns our state as
it is now; nothing else re-tells it, and the ordinary sender's type leaves the
mirrors out, so nothing else can send one.

## Local capture

The mic, camera and screen share this client captures to send the room. The
mic is open while we are in a room, and outside one while the Voice & audio
settings hold it for the mic test; the camera and the share start only in a
room and end when we leave it, so a direct switch to another room keeps them.
Not the Local Peer, which is what the server holds about us.

## Remote media

What each linked peer's link brings this client: their camera and voice
stream, their screen, and the link's connection state and health. It also
holds the carried peers (a call's links kept across a host change whose peer
has not arrived yet, see Re-home). It lives in `lib/remoteMedia.ts`; the mesh
is its only writer, and tiles, the stage view and the relock read it by slice,
so a link event re-renders only what shows that peer. Not Presence, which is
what the server says about each peer.

## Re-home

A call's links kept across a signaling host change: after a reconnect, a
connected link to a peer is kept when both builds support it and the peer is
back on the new server under a new session. The link, tile and audio carry on
with no gap. A peer back under its old session rebuilds, since it dropped its
half when it saw us leave, and so does one whose build lacks support. A peer not
back yet keeps its tile for up to 90 seconds. A call on a backup host moves back
to the returned primary together when every member supports it: the first to
move announces it, and the others keep its link and follow.

## Relink

One pair's link rebuilt from scratch: the step after an in-place ICE restart
fails to bring audio back, and the first one for a link that never connected.
Both ends drop their half, since a fresh connection carries a certificate the
old half cannot accept, and only the pair's impolite end (the one perfect
negotiation names) builds the new link. A relink from the polite end asks for
one; the impolite end ignores it only while the link it already built for a
relink is still connecting. Both ends show the other as recovering until the
new link carries audio, and after three failed relinks the pair shows as failed
until a room switch or a reconnect rebuilds it.

## Presence

The Local Peer's counterpart: what this client last heard from the server
about everyone else, from the room's peers and the Space's members to the
stage holder, the room moderator, locks and the connection status
(`lib/presence.ts`). `useSignaling` is its only writer, but for what members'
sealed boxes open to, which the Space cipher writes onto them. `usePresence(select)`
reads a slice and re-renders its reader only when that slice changes;
`readPresence()` reads the latest from a handler or a timer.

## Current room

The Room this client is in, as far as it knows: set by a join it asked for,
cleared by a leave, a room kick or a session that ended, so a reconnect after
the session ended lands in the Space with no room. There is one copy
(`lib/currentRoom.ts`); every join reads it as its socket opens, and the wire,
local capture and the view follow it rather than being told. Where the server
actually placed us arrives in Presence. Not the server's room session, which is
the live room itself. A call is one unbroken stay in one Room id: a switch
straight to another room starts a new one; a Space move or a dropped socket
that keeps the room does not.

## Room occupancy

Who is in a room as this client counts it: the other members whose Space
presence names that room, plus ourselves in the current room. An offline
member names no room. One count serves the sidebar row, Room Settings, the
lock offer and the join pre-check, so they cannot disagree about a full or
empty room.

## Room authority

What this client may do to one room. **Manage** (name, icon, user limit,
feature switches, delete): the owner any room, a member only the room they
created, and a member manages one room at most. A transfer hands every room
the outgoing owner created to the new owner. **Lock**: the owner any room,
the moderator their own, and only a room that is occupied while we are
connected, since nothing would ever clear an empty room's lock. The server
enforces the same rules; the client asks them only to decide what to offer.

## Space record

This client's copy of every Space it knows (`SpaceInfo`), which is the `spaces`
setting itself (`lib/spaceRecord.ts`). There is no second copy: `useSpaces`
reads it, and every change, local or from the wire, goes through one write,
`patchSpace`, which reads the record at call time and writes nothing when
nothing changes. What this PC's own server learns of a served Space has one
writer at a time (`main/servedRecords.ts`, the renderer's half in
`lib/servedRecords.ts`): the renderer that claimed the served records as it
loaded, through `patchSpace` like any change, else main,
which takes them back when that renderer is gone (its window closed, crashed or
reloaded) and writes them itself. Every join reads the record as its socket opens, since a
restarted server seeds itself from the first join after it.

A local edit is an intent (the Space operations in `lib/spaces.ts`, the room operations in `lib/rooms.ts`), and the record decides
how it reaches the server: sent while live (connected to that Space). Made
otherwise, the owner's edits (name, banner, UI accent, pinned note) are held for the next
join, a room edit is only saved (a new room is refused), and connection
settings never leave this machine.

## Host

One signaling server. A PC's server is one host whatever its addresses, named
by its certificate (`endpointHost`); any other server is a host by its address.
A Space's hosts are ranked, the primary first, and a client walks them by rank
(`lib/hostWalk.ts`):
it races one host's addresses, holds to the host that welcomed it for a while
after a drop, and returns to a higher-ranked host only when that host answers
that the Space exists.

## Hosted Space

A Space whose signaling server is this PC's in-app one (`SpaceInfo.hosted`,
never with a pinned server, never exported). Main runs the server while any
Space is hosted or backed up here; the host dials it over loopback, and the
Space's invite code carries this PC's addresses: the address friends use or
the public one, then one LAN address (`lib/localHost.ts`, `spaceEndpoint`).
Every one is `wss://` and names the certificate fingerprint (`?fp=`) of this
install's own TLS certificate, which is all that certificate's trust. While
the Space's ledger lists no hosts, members' backup lists follow those addresses. Once the
owner ranks another host first, this PC is that host's backup and the owner's
client walks to the primary like every member.

## Community server

A public signaling server named in the community list, a JSON file on GitHub
that main fetches (`communityListUrl`). Picking one pins the Space to its
address and makes its listed backups the Space's own backup list, so the invite
code carries them and a joiner needs no list; an edit to the list moves no
Space that already picked.

## Backup host

A member's PC that offers to keep a Space open while its primary host is away
(`SpaceInfo.backupHost`, this PC's own, never exported). It offers in its Space
Settings, which shows the owner its certificate fingerprint; the owner allows or
removes it there, which puts it in the Space's signed ledger. A granted host
publishes its own signed addresses so the server composes the backup list, and
members keep only granted entries. The ledger's order ranks the hosts: rank 0
is the **primary host**, which the owner can set to any granted host (Make
primary), their own PC included; every other served PC is a backup, a hosted
Space the owner's PC no longer ranks first among them. A backup serves the Space
only while no host ranked above it says it holds the Space, and stands by
otherwise, so the Space never splits while its primary is up.

## Backup list

The Space's ranked list of other servers that every member walks, in the same
order, when its host is unreachable. It is Space state that every member saves,
so it is on disk before the outage it exists for. It has one writer at a time
(`backupListWriter`): the granted backup hosts, each with its own addresses,
once the owner ledger lists any; else, for a Hosted Space, this PC with its own
addresses; else the Space Owner. Not the community list, which names servers a
Space can pick to live on.

## Served Space

A Space this PC's in-app server serves: a Hosted Space, or one this PC backs up
under its owner's grant (`servesSpace`). Its record takes what that server
holds of it (see Space record).

## Host-only mode

The setting `hostOnly`: the app can run with no window, only the main process
hosting signaling behind a tray icon. A launch with `--background` (the login
item) or `--updated` (the installer's relaunch) opens none; closing the window
destroys it and keeps hosting; the tray or a second launch opens the full window
again, and updates install unattended while there is none. While it is on and
the server runs, it also keeps the PC from idle-sleeping.

## Stage / spotlight

At most one high-quality stream per room: a spotlighted screen or camera.
Everyone else's webcam is a compressed thumbnail. The stage is a
server-arbitrated single slot (claim / release / take-over), not a peer mirror:
a losing claim is refused to the claimant alone.

What the room shows of the stage is one value: its holder, its kind, and
whether we show the stream, offer Watch, or are waiting for it.

This client's intent to hold the slot and a take-over its refused claim offers
live in `lib/stageSlot.ts`, whose commands are called by whatever offers them.

The layout follows the stage: **Voice Lounge** (no video) → **Gallery** (video,
none spotlighted) → **Theater** (one stage tile plus a filmstrip).

## Pull

One peer asking another for content it holds: a soundboard clip, a chat image,
a shared folder's catalog or files, the files of a push it accepted. The
**requester** asks; the **serving side** declines or opens one dedicated link
that carries every item of the request in order. Each kind has its own
messages (`*-fetch-request/-signal/-cancel`), and
all of them run on `webrtc/pull.ts`: it binds every signal and cancel to the
session the request went to or came from, routes each kind's messages, ends a
request to a session that left, gives up on a peer gone silent, caps
the serving side's links and backlog, and tears down. A kind supplies only what
to ask for, how to serve it, where the bytes land, and its numbers.

## Push

One person sending files to another: an **offer** the receiver consents to (the
prompt, a Trusted File Sender's auto-accept, or "Who can send me files"), then
accepts by pulling it. The sender holds the files until then and serves them
once, only to the session it offered them to. A batch is one offer. Offers
wait in the **offer queue** until their receive starts or they are declined:
one prompt at a time, and at most three from one sender, a Trusted File Sender
included.

## Shared folder

One local folder a user publishes, browsed and pulled peer to peer from their
disk while they are online. Its **catalog** is the whole listing (paths, sizes,
times) sent as one payload to whoever browses; its **audience** is set per Space
(Off, Everyone or Trusted Folder Viewers); the **Trusted Folder Viewers** are
one list across every Space. A share limited to them is announced by a directed
**notice** to each one online rather than through presence, and the host authorizes every
request itself, so a notice decides only whether a button shows.

## Person reach

What this client can do with one other member right now: **whisper** them (a
live session of theirs has whispers on and a whisper key that verifies under
our Space key, and our own Chat and Allow whispers are on), **link** with them
directly (a live session whose key verifies), and **browse** their shared folder
(linkable, and sharing with Everyone or with us by notice, while the owner's
switch allows it). One module answers it per person (`lib/personReach.ts`), so
the USERS row, the user menu and the folder browser cannot disagree.

## Space Owner / Room Moderator

The Space Owner (gold crown) is claimed by the Space's creator, transferable
by a numbered hand-over the owner signs and every member checks, and restored
after a server restart from the copy every member saves; it holds
every moderation power. The Room Moderator (silver crown) is *derived, never
stored*: the longest-present member of a room, read off the room Map's insertion
order. The owner outranks the moderator rather than displacing the slot. Who
may do what is one matrix, `canModerate` in the shared package: the server
enforces it, and the client's menus ask it before offering a command.

## Owner pin

The owner a Space record follows, with the hand-overs that led to it
(`lib/ownerPin.ts`). A server's word on the owner is taken only along signed
hand-overs from the one the record holds, and the pin alone says what the
record then holds; a record with no owner yet takes the first one a server
names, so a first join trusts its server. Not a Space's pinned server, which is
the address it connects to.

## Owner ledger

The owner's signed, numbered record of a Space's hosts, bans and switches. Each
member keeps the newest one it verified against the owner its record pins, and
carries it to any server holding an older one or none, so a server can withhold
it but never forge or roll it back. The owner's ban, unban and switch changes
are signed ledger writes. A Space move carries it to the new id when it grants
backup hosts, signed before the switch with the grants and bans and without the
lock; otherwise the owner signs a fresh one on the new Space's first welcome.
Not the moderation seed, the owner's unsigned re-seed of the backup list, the
Space name and the pinned note.

## Owner field

One of the four values only the Space Owner sets for a whole Space: its name,
banner, UI accent and pinned note (`SpaceOwnerField`). The server holds each one
only as a box sealed under the Space key, and after a restart gets it back one
of two ways: the banner and UI accent from any member's join, the name and note
only from the owner's moderation seed, since a member's copy may be one the
owner never wrote.

## Space switch

An owner-grade, Space-wide on/off that is saved: the Space lock, shared folders
off, Space chat off. Each is off by default, and on restricts the Space. Every
member saves its value on the Space record; only the owner changes one, in the
owner ledger. The server holds it until a restart and re-learns it from the
ledger any member carries back. A welcome leaves a switch out when the server
holds no record, so a restarted server can't overwrite the saved value before
a ledger restores it. One list, `SPACE_SWITCH_NAMES`, names them all, by
their Space record fields. Not a room's feature switch, which is saved on the room itself.

## Cue

One short sound the app plays at a moment: an arrival, a mute, a failed link.
Every cue belongs to exactly one **slot** (a row of `SFX_SLOTS`, `lib/sfx.ts`):
the row in Settings that can replace it with a custom sound file. A slot maps to
exactly one on/off setting and says whether Do Not Disturb silences it.

`playCue(cue)` is the whole interface: it resolves the master toggle, the cue's
slot toggle, Do Not Disturb and the volume itself, so a caller names a cue and nothing else. It
reports whether the cue was actually heard, which callers that space cues apart
in time need.

Distinct from `playSfx(cue, volume)`, the unconditional primitive beneath it.
That exists for auditioning a sound while its group is switched off, for the
speaker test and for the Sound set preview, and has no other legitimate caller.

Deciding WHICH cue an edge implies is separate again, and pure
(`lib/sfxTriggers.ts`). Those decisions never see the toggles.

## IPC channel

One named message across the process seam, declared once in
`apps/desktop/src/ipc/channels.ts` with its payload, so main and preload both
derive their half from the same row. Three kinds, one table each:

- an **invoke channel** (`InvokeChannels`): the renderer asks and main answers;
- an **event channel** (`EventChannels`): main tells the renderer, which
  subscribes;
- a **send channel** (`SendChannels`): the renderer tells main and waits for no
  answer (`get-settings`, read once at preload load, is the one synchronous
  reply).

## Setting

One persisted user preference. The schema is `PersistedSettings` in
`packages/shared/src/settings.ts` and is the single source of truth for what
exists.

One row per key beside it (`SETTINGS`) holds its default and three answers, each
required so a new key cannot skip any:

- **Reset policy** (`reset`, read as `SETTING_RESET_POLICY`): whether "Reset to
  defaults" touches the key. `preserve` is for what a reset must not destroy:
  identity, the user's Spaces, authored content, per-person data.
- **Export policy** (`export`, read as `SETTING_EXPORT_POLICY`): whether a settings
  backup carries the key. `skip` is identity and anything bound to this machine,
  such as device ids, window geometry and the download folder.
- **Report policy** (`report`, read as `SETTING_REPORT_POLICY`): what a Problem
  report's settings snapshot carries of the key. `count` is for anything naming
  other users or holding authored content, which a report holds only as how many;
  `omit` is identity, paths, and machine or session state.

A key typed as a union of strings also lists its values once (**Options**,
`SETTING_OPTIONS`), and loading or importing reads any other value as the
default, as it does a value of the wrong type.

**Search coverage** follows from the Settings rows instead of being a fourth answer:
a key is findable when a Settings row (or a section standing for a composite
control) changes it, and a key nothing in Settings changes is listed as
deliberately unsearchable.

Values are read through `useSetting('key')`, which subscribes per key: a write
re-renders only what reads that key. A value on screen is read this way, never
seeded into component state once, since a seeded copy is what Reset and Import
write past.

A **setting effect** is what a write must do beyond persisting, such as switching
the live mic when `inputDeviceId` changes, or erasing the stored chat logs when
chat history is turned off. It is registered on the key with `onSettingChange`,
in the renderer, or in main when main has to do it (the window, the login item,
hosting). Either way it runs for every writer (a tab, the control bar, Reset,
Import, or main itself) and is never wired to the one control that happens to
write the key.

## Settings row

One control in a Settings tab, declared once (`components/settings/settingsRows.ts`):
its label, its hint, and the tab and section it sits in. The tab draws the
declaration, so its text has no second copy; a row shown in two tabs is still one
declaration, homed in one of them. A row is named after the setting it changes, or
after what it does when it changes none.

Its section is one of the tab's declared sections, which the tab's headings and
the Settings sidebar both read, in page order. Rows that list items (positions,
groups, Spaces) or show a passing state keep their own text and are not Settings
rows.

Settings search reads the same declarations, so a result is a Settings row under
the label the page shows, or a section standing for a composite control no single
row covers (the sound catalog, the trigger positions).

## Problem report

What a user sends about a bug: their description, an optional contact, app and
system versions, and, if they keep them included, the scrubbed local log, a
settings snapshot with people and secrets removed, and the last crash dump. It
leaves the machine only when the user clicks Send, and lands in a private
tracker, never the public repo. Nothing is sent automatically: a crash only
offers a report on the next launch.

## Protocol version

The number every join carries, raised only when servers must turn older builds
away: a breaking wire change, or retiring a build that harms other peers. A
server admits a join at or above its floor and closes anything below as
outdated; a build from before the handshake sends none and counts as 0. An
additive server feature never raises it: the welcome carries a flag for it
instead. A server close from 4000 to 4999 is a **final close**: the client stops
reconnecting and shows why, in its own words for a code it knows and in the
server's for one it does not.

## Refusal

The server turning this client away from a Space: a denied join, a Space kick
or ban, or a final close. It ends the session (no reconnect, no backup, no
room), and what it means is decided once (`lib/refusal.ts`): what it says,
whether it offers Update, its cue, and whether it removes the Space record. A
ban or a kick always does, and a moved Space does on its owner's signature
(keeping its saved chat, since a ban or kick can be undone); a move without
that signature is no refusal at all but a failed attempt, so the walk moves on.
Any other refusal removes only a record no welcome has filled, so a refused
first join leaves nothing behind.
Every surface that says we can't connect reads one selector (`cantConnect`),
which also covers retries that have slowed (status `error`), though that is not
a refusal: the retries go on. Rooms refuse entry during both.

## Read-aloud

Other people's chat lines and join/leave announcements spoken to you alone, in
the voice you chose to hear, else an installed Windows voice picked by the
sender's synced voice preference. It is a listener's choice and costs only the
listener.

## Speak for me

Your own typed room lines spoken into the call in a voice of your choosing, so
the room hears you talk without a mic. Only the sender synthesizes; a line it
voices carries the **voiced** flag, and listeners skip reading that line aloud,
because they already heard it. Its engine is **idle**, **loading**, **loaded**
or **failed**; a failed engine voices nothing until the next load is asked for,
and its lines go out as plain text.

## Voice pack

The optional download Speak for me needs: the speech model, our pronunciation
data and the engine's native runtime. Without it Speak for me is unavailable;
Read-aloud never needs it.

## Custom voice

The one voice pack voice a user makes themselves: two of Kitten's stock voices
and a blend between them. It plays wherever a voice pack voice can.
