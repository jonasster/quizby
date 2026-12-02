#!/usr/bin/env bash
# Builds the rich reference quiz in Moodle 4.5 (the layout quizby writes), backs it up and unpacks it
# into spike/out/reference-rich-<v>/.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
source "$(cd "$(dirname "$0")" && pwd)/base.sh"
OUT="$HERE/../../spike/out"
for v in ${VERSIONS:-405}; do
  mkdir -p "$BASE/moodle-$v/quizby/assets"
  cp "$HERE/make_reference_rich.php" "$BASE/moodle-$v/quizby/"
  cp "$HERE/../../spike/mbz/assets/"*.png "$BASE/moodle-$v/quizby/assets/"
  bash "$HERE/moodle.sh" php "$v" quizby/make_reference_rich.php /tmp/reference-rich.mbz 2>&1 | grep -v "controller\|^$" | tail -5
  export COMPOSE_PROJECT_NAME="$PROJECT$v" MOODLE_DOCKER_WWWROOT="$BASE/moodle-$v" MOODLE_DOCKER_DB=pgsql
  "$BASE/moodle-docker/bin/moodle-docker-compose" cp webserver:/tmp/reference-rich.mbz "$OUT/reference-rich-$v.mbz" >/dev/null 2>&1
  rm -rf "$OUT/reference-rich-$v" && mkdir -p "$OUT/reference-rich-$v"
  (cd "$OUT/reference-rich-$v" && (unzip -q "../reference-rich-$v.mbz" 2>/dev/null || tar -xzf "../reference-rich-$v.mbz"))
  find "$OUT/reference-rich-$v" -type f | sed "s#$OUT/##" | sort
done
