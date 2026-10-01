#!/bin/sh
input=$(cat)
printf '%s' "$input" | grep -q '"agent_type":"executor"' || exit 0
agent=$(printf '%s' "$input" | sed -n 's/.*"agent_id":"\([^"]*\)".*/\1/p')
# rev-parse returns the uppercase drive letter; vitest fails every suite from a lowercase g: cwd
cd "$(git rev-parse --show-toplevel)" || exit 1
# a clean tree was either untouched or committed through the pre-commit hook
[ -z "$(git status --porcelain)" ] && exit 0
marker="${TMPDIR:-/tmp}/chickadee-executor-red-$agent"
out=$({ npm run typecheck && npm test; } 2>&1) && { rm -f "$marker"; exit 0; }
# one forced retry, then let the hand-back through so a blocker it cannot fix in Scope still gets reported
if [ -e "$marker" ]; then
  rm -f "$marker"
  echo '{"systemMessage":"The executor handed back with a failing typecheck or test run; check its report."}'
  exit 0
fi
touch "$marker"
# npm runs every workspace, so passing output after the failure would push it out of a plain tail
printf '%s\n' "$out" | grep -E -A3 'FAIL |error TS|npm error workspace' | head -n 60 >&2
echo "The gate is red. Fix it inside Scope, or report it under Deviations and blockers, then hand back again." >&2
exit 2
