---
name: doc-sync
description: Bring the agent docs, CONTEXT.md and README back in line with the code. Use before committing a change that renamed, moved, removed or reworked a mechanism, when reviewing a branch, or when asked whether the docs are still accurate.
argument-hint: "[base ref, default HEAD]"
---

Check the docs against the tree and against one change (`git diff $1`, default `HEAD`: the uncommitted work), fix what drifted, and stop. Do not commit.

## 1. Mechanical drift

```bash
node .claude/skills/doc-sync/doc-drift.mjs
```

It lists code names and file paths in backticks that exist nowhere outside the docs, relative links that do not resolve, and every em-dash in the repo outside the third-party notices. For each finding:

- **Stale**: find what it became (`git log -S <name> --oneline`, then `git show` the hit) and rewrite the sentence for the current code, not by swapping the token blindly: a renamed table often means a merged or reshaped one.
- **Cited on purpose** (another API's name, a placeholder, a runtime or hypothetical file): add it to `ABSENT` in the script.

Rerun until it prints `no drift found`.

## 2. Meaning drift in this change

The script cannot see a rule that changed under an unchanged name. For the diff:

- Map each changed source file to its topic doc through the `paths:` globs in `.claude/rules/*.md`, and read the bullets that describe what the diff touched. Rewrite any that no longer hold.
- Grep the docs, CONTEXT.md and code comments for the old mechanism's names and for what replaced it (AGENTS.md: the stale descriptions are rarely beside the edit).
- A new term, or a term whose meaning moved, belongs in `CONTEXT.md` (the `domain-modeling` skill).

## 3. The doc rules, on every line you wrote

- Current behavior and its reason ("the rule, then because"). History phrasing such as "no longer", "any more", "used to" or "was replaced" goes, unless it describes runtime behavior ("a file the host no longer has").
- One fact in ONE topic doc: extend the existing bullet rather than appending a new one.
- Numbers only if measured; no em-dash.

## Report

List the doc lines changed and any finding left open with why. Nothing else.
