#!/bin/sh
set -eu
umask 077

: "${FLOW_ARTIFACT_ROOT:?Set a private artifact directory outside the checkout}"
artifacts=$(mktemp -d "$FLOW_ARTIFACT_ROOT/e2e-flow.XXXXXXXX")

test_exit=0
node run.mjs || test_exit=$?

# Preserve the runner's exit even if delivery or artifact storage fails.
for file in .e2e-flow/ci.json .e2e-flow/bundles .e2e/report.json .e2e/results reports/junit.xml; do
  if [ -e "$file" ]; then
    cp -R --parents "$file" "$artifacts/" || printf 'Failed to retain %s\n' "$file" >&2
  fi
done
printf 'Private job artifacts: %s\n' "$artifacts"
exit "$test_exit"
