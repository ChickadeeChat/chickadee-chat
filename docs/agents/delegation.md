# Delegation

How the main session (the **architect**) and the `executor` subagent split work and hand it across. The executor's side of the contract is its own prompt, [.claude/agents/executor.md](../../.claude/agents/executor.md); the commit gate is the pre-commit hook in [testing.md](testing.md).

## Roles

- **The architect is the main session: Opus at medium effort**, its version pinned in [.claude/settings.json](../../.claude/settings.json) by `model` plus a `modelSettings` entry under the same id (an upgrade moves both), because a user-level per-model `effortLevel` would otherwise win over a top-level one and project settings layer over user settings. It talks to the user, reads the topic docs, decides the design, writes briefs, reviews the result and hands off to the user.
- **The executor is Sonnet at medium effort**, its version pinned in its frontmatter, with file and shell tools and no Agent tool, so it never spawns further. It implements, refactors and runs the gate from a brief, and returns design questions instead of answering them. Its frontmatter sets `effort` because a user-level `modelSettings` entry could otherwise give it more thinking than the architect gets.
- **Hooks in `.claude/settings.json` enforce what the executor's prompt asks**, and act only on calls whose hook input carries `"agent_type":"executor"`. They live in settings because this Claude Code build ignores `hooks` in agent frontmatter. `.claude/hooks/executor-guard.sh` (on Bash and PowerShell) blocks `--no-verify`, `-n` on a commit, any `core.hooksPath` change and `git push`. `.claude/hooks/executor-gate.sh` runs on `SubagentHandback`, not `SubagentStop`, because the hand-back call ends the run and a `SubagentStop` block arrives too late to send it back: with uncommitted changes it reruns typecheck and test and refuses a red hand-back once (a marker file per `agent_id`), then lets the next one through with a warning to the user, so a blocker it cannot fix inside Scope still reaches the architect.

## When to delegate

- **Delegate decided work**: implementation the plan has fully settled that spans several files, mechanical refactors (renames, moves, splitting a module), and gate runs whose output only needs summarising.
- **Keep inline** a change of a few lines, anything still being designed, any new protocol message, peer mirror, setting or IPC channel, and anything the user is steering turn by turn, because a spawn starts cold and re-reads what the architect already holds.
- **Other subagents**: use `Explore` for a broad read-only search whose conclusion is all you need, with `model: "sonnet"` because locating code needs no architect; a lookup you can aim goes inline. Spawn any other type only when the user asks or a skill they invoked calls for it.
- **Run one executor at a time**: executors share the working tree, so one's unstaged change blocks the other's commit and reddens its hand-back gate. Worktree isolation would need `worktree.baseRef: "head"` (the default branches from `origin/main`, dropping unpushed commits) and its own `npm install`.

## The brief

Every brief carries all six fields; the executor stops on a missing one rather than guessing.

```
Goal:         one sentence: the outcome, user-visible or in code.
Scope:        the files and symbols to change; everything else is read-only.
Approach:     the decided design, concrete enough that two executors write the same change
              (names, where state lives, which existing helper to extend).
Out of scope: the adjacent things it will be tempted to fix.
Done when:    checkable criteria, always including the gate; name the tests to add,
              and the smoke test when the signaling protocol changes.
Commit:       "no", or the Conventional Commit subject to use.
```

- **Brief from a clean tree**: commit or stash first, so a red gate on return belongs to the executor's change.
- **Paste the facts it needs** (the invariants from the topic doc, paths and line numbers, the user's decisions), because the executor cannot see this conversation.
- **Doc updates belong in Scope**: the topic-doc bullet the change alters and every stale description of the old mechanism, or the architect makes them after review.

## Review

- **Verify before relaying**: read `git diff` (or `git show` for a commit) against the brief, and rerun the gate when the report and the diff disagree. The report is a claim; the user hears only what the architect checked.
- **A blocker returns the decision to the architect**: revise the brief, or ask the user, then continue the same executor with `SendMessage` while its context still helps.
- **Commits follow the user's word**: a brief's `Commit` field names a subject only when the user asked for commits, and pushing stays with the user.
