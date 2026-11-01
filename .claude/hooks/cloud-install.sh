#!/bin/sh
[ "$CLAUDE_CODE_REMOTE" = true ] || exit 0
cd "$CLAUDE_PROJECT_DIR" || exit 1
# the image ships Node 22; the tests need Uint8Array.toBase64 (Node 25+)
node=/opt/node26
if [ ! -x "$node/bin/node" ]; then
  dist=https://nodejs.org/dist/latest-v26.x
  tarball=$(curl -fsSL "$dist/SHASUMS256.txt" | grep -o 'node-v[0-9.]*-linux-x64\.tar\.gz' | head -n 1)
  mkdir -p "$node" && curl -fsSL "$dist/$tarball" | tar -xz -C "$node" --strip-components=1 || exit 1
fi
export PATH="$node/bin:$PATH"
echo "export PATH=\"$node/bin:\$PATH\"" >> "$CLAUDE_ENV_FILE"
git config core.hooksPath .githooks
# --ignore-scripts: process-loopback's install compiles WASAPI code that cannot build on Linux
[ -d node_modules ] || npm ci --ignore-scripts
