---
description: Draft the CHANGELOG.md section for the next release from commits since the last tag
argument-hint: "[version]"
---

Draft the patch notes for `$1` (default: the `version` in `apps/desktop/package.json`) and write them into `CHANGELOG.md`. Do not bump any version, commit, or tag: this command writes one file and stops.

## Gather

```bash
git describe --tags --abbrev=0          # last release tag
git log <tag>..HEAD --format='%s%n%b'   # subjects + bodies
git log <tag>..HEAD --stat              # which areas actually moved
date +%F                                # today, ISO 8601
```

Read the bodies, not just the subjects. A one-line subject like `feat: implement reactive settings management` says nothing about what a user sees; the body and the diffstat usually do.

## Condense

**Write for someone who uses the app and has never read the code.** A bullet earns its place only if a user would notice the difference.

- **Collapse a run of commits on one feature into one bullet.** v0.6.3 was 13 commits, 12 of them the settings overhaul (`feat: implement AudioTab…`, `feat: add VideoTab…`, `feat: implement ProfileTab…`). That is one line: *"Settings is now a searchable, tabbed window."* Shipping twelve is the failure mode this command exists to prevent.
- **Drop entirely:** refactors, tests, docs, CI, dependency bumps, and internal renames, unless they changed behaviour. `refactor(sfx): resolve the cue gate in one module` is invisible to users.
- **Name the thing, not the file.** "Chat panel gained search, replies and a right-click menu", never "added ChatPanel search component".
- **A fix bullet says what was broken**, in the user's terms: *"Fixed renaming a Space discarding its owner, banner and accent color."*
- **A release whose client needs newer signaling-server code leads with:** *"If you run your own signaling server, update it before updating the app."* (the "server deploys first" releases). Self-hosters have no other signal: nothing checks the server's version, and a public-repo deploy never rebuilds on its own. `docs/self-hosting-signaling-server.md` tells them to watch for this line.
- **Target 6 bullets, hard-stop at 10.** If a release genuinely has more, the list is not condensed enough.
- One sentence per bullet, ending in a period. No trailing "!", no marketing voice.

## Write

Insert below the `# Changelog` preamble, above the newest existing section. Replace the section in place if one already exists for this version.

```md
## <version> - <YYYY-MM-DD>

- First thing.
- Second thing.
```

Constraints that the parser and the release pipeline depend on:

- **Plain text only**, no bold, italic, links, or inline code. `apps/desktop/src/renderer/src/lib/changelog.ts` reads `## <version> - <date>` headings and `- ` bullets and ignores everything else, so any other markdown silently renders as literal characters in the app.
- Bullets must be **unique within a section**: they are used as React keys.
- Keep ` - ` between version and date in the heading, and use `YYYY-MM-DD`.

## Then report

Print the drafted section and these remaining steps verbatim:

1. Edit `CHANGELOG.md`: this draft ships to users unread otherwise.
2. Bump the version in `package.json`, `apps/desktop/package.json` and `package-lock.json` (3 version strings in the lock).
3. `git commit -m "chore(release): v<version>"`
4. `git tag v<version> && git push origin v<version>`

`npm test` fails until `CHANGELOG.md` has a section matching the bumped version, so step 2 cannot silently ship a release whose update prompt is blank.
