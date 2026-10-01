#!/bin/sh
input=$(cat)
# settings hooks fire for every session; only the executor's calls carry this agent_type
printf '%s' "$input" | grep -q '"agent_type":"executor"' || exit 0
# -n is matched only with commit's other short flags, so a message like "-name" passes
if printf '%s' "$input" | grep -Eq -- '--no-verify|core\.hooksPath|git( +-[Cc] +[^ ]+)* +push\b|git( +-[Cc] +[^ ]+)* +commit\b[^&;|]* -[amqsv]*n[amqsv]*([ "]|$)'; then
  echo "Blocked for the executor: commits go through the pre-commit hook and pushing is the user's. Fix the gate inside Scope, or report a blocker." >&2
  exit 2
fi
