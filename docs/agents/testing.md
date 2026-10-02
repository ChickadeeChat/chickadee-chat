# Testing

How the automated suites run, how to write tests here, and what no suite can reach. When to run what, and how to hand a change off to the user, is the verification policy in [.agents/AGENTS.md](../../.agents/AGENTS.md). What a given module's tests cover: read the colocated `*.test.ts(x)`.

## The suites

- **`npm test` runs `vitest` per workspace** (`--if-present`): `apps/desktop` (standalone `vitest.config.ts`, no Electron or React plugin), `packages/shared` and `apps/signaling` (config-free). Tests are `*.test.ts`/`*.test.tsx` colocated with their source, node environment by default; a DOM-touching test opts into jsdom with a top-of-file `// @vitest-environment jsdom`.
- **`node scripts/smoke-test.mjs` covers the signaling protocol end to end** (presence, capacity, the stage slot, mirrors and deltas, chat envelopes and the catch-up replay, relink, every directed relay, moderation, governance, identity binding, backup servers, the sticky Space name, the shared-folder family). Start a server first. **Run it against a FRESHLY started server**: the sticky Space maps are never cleared, so a second run against the same process fails on stale ownership, locks, bans and identity bindings from the first, which is not a regression. Extend it when the protocol changes.
- **`npm run probe:webrtc`** measures what Chromium actually does with our encoding config (real bitrates, stereo survival, which side's SDP binds the encoder); a failing line means an encoding claim in [media.md](media.md) has gone stale.
- **The pre-commit hook runs the gate on every commit**: `.githooks/pre-commit` runs `npm run typecheck` and `npm test`, and first refuses while a tracked file has unstaged changes or an untracked file exists, because the gate tests the working tree and only proves the commit when the two match. The root `prepare` script (run by `npm install`) points `core.hooksPath` at `.githooks/`. Agents commit through it every time; `--no-verify` is the user's escape alone.
- **vitest runs from an uppercase-drive cwd** (`G:\…`): from a lowercase `g:` cwd vitest 4 loads its runner twice and every file fails with "reading 'config'". The hook `cd`s to `git rev-parse --show-toplevel`, which returns the uppercase form.
- **CI** (`.github/workflows/ci.yml`) runs `npm ci --ignore-scripts` → typecheck → `npm test` → smoke test on every PR and push to `main`.
- **Some tests guard the docs and the repo's own shape**, and fail on purpose when something is added without its bookkeeping: `settingsRows.test.ts` (every setting findable or deliberately not, and every declared Settings row and section drawn by its tab, in order), `ipc/channels.test.ts` (every channel declared once, handled or pushed through the typed wrappers, and reached by exactly one preload bridge member), `changelog.test.ts` (a `CHANGELOG.md` section for the package version), `handlers/room.test.ts` (every mirror the join carries lands on the Peer), `peerMirrors.test.ts` (a `delta` builder on exactly the delta rows), `wire.test.ts` (a sample of every message type in both directions, the first carrying every optional field, each passing its parse unchanged), and `apps/desktop/src/agentDocs.test.ts` (these docs: links resolve, the core stays under budget, every topic doc has a rule and a row in the core table, every rule glob still matches a file).

## Writing tests

- **Put decisions in pure functions that take plain values** (ids, booleans, rects), never DOM objects, refs or Electron types, and test those; the hook or handler keeps the `MediaStream`s, refs and timers. `webrtc/meshLogic.ts`, `webrtc/encodingParams.ts`, `apps/signaling/src/logic.ts` and `main/windowSize.ts` are the model.
- **jsdom here has no `AnimationEvent`**, so React DOM subscribes to the prefixed `webkitAnimationEnd` and `fireEvent.animationEnd` never reaches an `onAnimationEnd`. Define the class in `vi.hoisted` before react-dom loads (see `RoomRow.test.tsx`).
- **jsdom here has no usable `localStorage`** (opaque origin; Node ≥22 also declares a `localStorage` global that is `undefined` without a flag, which makes the failure confusing). Tests that need the settings store stub the `window.chickadee` bridge BEFORE a dynamic `import()` of the module (see `lib/settings.test.ts`).
- **Main-process logic stays Electron-free** so it runs under plain vitest (`*Logic.ts` beside each main module; `atomicWrite.ts` is tested against a real temp dir).

## What no suite reaches

- **WebRTC media**: real audio, video and screen share, and the DataChannel byte path of file transfer, pulls and the shared folder, need a **manual two-instance test in the same room, with headphones** (mics and system-audio loopback echo otherwise). That test is the user's to run.
- **The NSIS installer**: warnings-as-errors and the uninstall page only fail in a real `npm run dist` ([electron-shell.md](electron-shell.md)).
- **Chromium rendering behaviour** (compositor layers, text antialiasing, reduced motion): a headless harness with `--dump-dom` and computed-style reads answers these cheaply; note headless Chromium defaults to `prefers-reduced-motion: reduce`.
