# Security

## Reporting a vulnerability

Report it privately through GitHub: **Security → Report a vulnerability** on this repo ([new advisory](https://github.com/ChickadeeChat/chickadee-chat/security/advisories/new)). Please don't open a public issue for it.

## Scope

- The desktop app (`apps/desktop` and the native modules under `packages/`)
- The signaling server (`apps/signaling`) and the protocol and sanitizers it shares with the app (`packages/shared`)
- The problem-report Worker (`apps/report-worker`)

Only the latest release is supported: fixes ship as a new release, which installed apps pick up through auto-update. Installs older than 0.13.0 cannot auto-update; reinstall from the [latest release](https://github.com/ChickadeeChat/chickadee-chat/releases/latest).

A community or self-hosted signaling server is run by its operator, not this project; report a problem with one to them. A flaw that lets any server operator read sealed content or impersonate a member is in scope.

## Response

Chickadee Chat is a hobby project. There is no promised response time, bounty or fix deadline; reports are read and fixed as time allows.
