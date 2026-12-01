# Host address questions stay with their callers

Each question about a Space's hosts keeps its own short derivation beside the one caller that asks it:
- what this PC dials: `signalingUrls` in `hooks/useSpaces.ts`, this PC's own host on loopback
- the home host: `homeOf` in `lib/spaces.ts`
- what an invite code carries: `lib/spaceKey.ts`, without this PC's loopback
- where main publishes this PC's addresses and which hosts rank above it: `walkOf`, `publishTargets` and `higherHostAddresses` in `main/localSignalingLogic.ts`

The shared core they build on, `hostRanks`, `endpointHost` and `fingerprintOf` in `packages/shared/src/signalingEndpoints.ts`, is already one module. A shared `spaceHosts(space, self)` module answering all of these was proposed in the 2026-12-01 architecture review and rejected: each method would have one caller, so it moves code without concentrating any, and the differences between the derivations are the questions, not drift.

Likewise `onBackupHost` (`lib/presence.ts`: on a PC backup host, which refuses unsigned writes; false on a cloud backup) and Space Settings' `onBackup` (`!onOwnHost(homeOf(space), endpoint)`: off the Space's home host, any backup, which locks the backup list) are two rules on purpose; merging them changes what a cloud backup allows.
