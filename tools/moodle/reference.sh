#!/usr/bin/env bash
# Builds a reference quiz in each test Moodle, backs it up, and unpacks the .mbz into spike/out/reference-<v>/.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
source "$(cd "$(dirname "$0")" && pwd)/base.sh"
OUT="$HERE/../../spike/out"
mkdir -p "$OUT"
for v in ${VERSIONS:-405 503}; do
  code=$(curl -s -o /dev/null -w '%{http_code}' "http://localhost:8$v/login/index.php")
  echo "== Moodle $v login page: HTTP $code"
  mkdir -p "$BASE/moodle-$v/quizby"
  cp "$HERE/make_reference.php" "$BASE/moodle-$v/quizby/"
  bash "$HERE/moodle.sh" php "$v" quizby/make_reference.php /tmp/reference.mbz
  export COMPOSE_PROJECT_NAME="$PROJECT$v" MOODLE_DOCKER_WWWROOT="$BASE/moodle-$v" MOODLE_DOCKER_DB=pgsql
  "$BASE/moodle-docker/bin/moodle-docker-compose" cp webserver:/tmp/reference.mbz "$OUT/reference-$v.mbz"
  rm -rf "$OUT/reference-$v" && mkdir -p "$OUT/reference-$v"
  (cd "$OUT/reference-$v" && (unzip -q "../reference-$v.mbz" 2>/dev/null || tar -xzf "../reference-$v.mbz"))
  find "$OUT/reference-$v" -type f | sed "s#$OUT/##" | sort
done
