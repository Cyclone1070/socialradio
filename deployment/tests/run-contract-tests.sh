#!/bin/sh
# Tier 2: short contract probes against real providers.
#
# Deliberately separate from run-docker-test.sh (Tier 1). The probes live in
# contracts/, not suites/, so the docker runner cannot reach them by accident.
# Every probe must actually run: a SKIP means the check did not happen, so the
# runner exits 2. A deployment gate must not treat an unavailable target as a
# pass.
set -eu
cd "$(dirname "$0")"
ROOT=$(cd ../.. && pwd)

if [ -f "$ROOT/.env" ]; then
  set -a
  . "$ROOT/.env"
  set +a
fi

cd "$ROOT"
skipped=0
failed=0
for probe in deployment/tests/contracts/*.ts; do
  echo "=== $probe ==="
  log=$(mktemp "${TMPDIR:-/tmp}/socialradio-tier2.XXXXXX")
  if npx ts-node --transpile-only "$probe" >"$log" 2>&1; then
    cat "$log"
    if grep -q '^ *SKIP:' "$log"; then
      echo "  ... Tier 2 INCOMPLETE: a live check was skipped"
      skipped=$((skipped + 1))
    fi
  else
    cat "$log"
    failed=$((failed + 1))
  fi
  rm -f "$log"
done

if [ "$failed" -ne 0 ]; then
  echo "Tier 2 FAILED: $failed probe(s) failed."
  exit 1
fi
if [ "$skipped" -ne 0 ]; then
  echo "Tier 2 INCOMPLETE: $skipped probe(s) skipped; this is not a pass."
  exit 2
fi
echo "Tier 2 passed: all live contract probes executed."
