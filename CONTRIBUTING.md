# Contributing

Thanks for helping with Chickadee Chat.

## Licence

Chickadee Chat is licensed under the [GNU AGPL, version 3 only](LICENSE) (`AGPL-3.0-only`), and every contribution comes in under that same licence. There is no contributor agreement to sign.

By contributing, you agree that your contribution may be packaged and distributed in official binary builds.

## Sign off your commits

Every commit needs a `Signed-off-by` line, which certifies the [Developer Certificate of Origin 1.1](https://developercertificate.org/): you wrote the change, or otherwise have the right to submit it under this licence. `git commit -s` adds the line from your Git name and email:

```
Signed-off-by: Your Name <you@example.com>
```

A pull request with an unsigned commit is not merged until it is signed off.

## Before you open a pull request

- Open it against `dev`, not `main`: a merge to `main` redeploys the signaling servers, so `main` only takes merges from `dev`.
- Run `npm run typecheck` and `npm test`. Both must pass; the pre-commit hook runs them too.
- If you changed the signaling protocol, also run `node scripts/smoke-test.mjs` against a freshly started server (`npm run dev:signaling`).
- Read [.agents/AGENTS.md](.agents/AGENTS.md) for the project's conventions and the topic doc for the area you touched.
