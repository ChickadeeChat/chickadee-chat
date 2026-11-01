#!/bin/sh
[ "$CLAUDE_CODE_REMOTE" = true ] || exit 0
cd "$CLAUDE_PROJECT_DIR" || exit 1
git config core.hooksPath .githooks
# --ignore-scripts: process-loopback's install compiles WASAPI code that cannot build on Linux
[ -d node_modules ] || npm ci --ignore-scripts
