#!/usr/bin/env bash
# Enforces the zero-AI-attribution policy (agent instructions §1.1):
#   1. No commit message in RANGE may carry co-author / sign-off / generator trailers.
#   2. No tracked source or doc file may reference AI assistant tooling.
#
# Usage: scripts/check-attribution.sh [<git-range>]
#   e.g. scripts/check-attribution.sh origin/main..HEAD
#   Without a range, every commit reachable from HEAD is checked.
set -euo pipefail

RANGE="${1:-HEAD}"
status=0

# Portable word boundaries (BSD and GNU regex disagree on \b).
B_START='(^|[^[:alnum:]_])'
B_END='([^[:alnum:]_]|$)'
TOOLS='(claude|anthropic|chatgpt|openai|copilot)'
COMMIT_PATTERN="(co-authored-by:|signed-off-by:|generated (by|with)|assisted by|noreply@anthropic\.com|${B_START}${TOOLS}${B_END}|🤖)"

echo "Checking commit messages in: ${RANGE}"
while IFS= read -r sha; do
  [ -z "$sha" ] && continue
  if git log -1 --format=%B "$sha" | grep -qiE "$COMMIT_PATTERN"; then
    echo "::error::Commit ${sha:0:7} contains prohibited attribution:"
    git log -1 --format=%B "$sha" | grep -iE "$COMMIT_PATTERN" | sed 's/^/    /'
    status=1
  fi
done < <(git rev-list "$RANGE")

FILE_PATTERN="${B_START}(claude|anthropic|chatgpt|copilot)${B_END}|co-authored-by"
echo "Checking tracked files for AI tooling references"
if matches=$(git grep -nIiE "$FILE_PATTERN" -- . ':!scripts/check-attribution.sh' ':!.github/workflows/*' ':!package-lock.json'); then
  echo "::error::Tracked files reference AI tooling:"
  echo "$matches" | sed 's/^/    /'
  status=1
fi

if [ "$status" -eq 0 ]; then
  echo "Attribution check passed."
fi
exit "$status"
