#!/usr/bin/env bash
# grep_moodle.sh <pattern> [versions]: search the test Moodles' PHP code, to see how a version handles something.
source "$(cd "$(dirname "$0")" && pwd)/base.sh"
pat="${1:?pattern}"
for v in ${2:-405 503}; do
  echo "===== Moodle $v"
  grep -rn --include=*.php "$pat" "$BASE/moodle-$v" | grep -v "/tests/" | sed "s#$BASE/moodle-$v/##" | head -${LIMIT:-30}
done
