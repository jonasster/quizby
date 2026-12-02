#!/usr/bin/env bash
# Builds the calculated reference quiz in Moodle 4.5 (the layout quizby writes), backs it up and unpacks it
# into spike/out/reference-calc-<v>/.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
source "$(cd "$(dirname "$0")" && pwd)/base.sh"
OUT="$HERE/../../spike/out"
for v in ${VERSIONS:-405}; do
  mkdir -p "$BASE/moodle-$v/quizby/assets"
  cp "$HERE/make_reference_calc.php" "$BASE/moodle-$v/quizby/"
  cp "$HERE/../../spike/mbz/assets/"*.png "$BASE/moodle-$v/quizby/assets/"
  bash "$HERE/moodle.sh" php "$v" quizby/make_reference_calc.php /tmp/reference-calc.mbz /tmp/reference-calc.xml 2>&1 | grep -v "controller\|^$" | tail -5
  export COMPOSE_PROJECT_NAME="$PROJECT$v" MOODLE_DOCKER_WWWROOT="$BASE/moodle-$v" MOODLE_DOCKER_DB=pgsql
  "$BASE/moodle-docker/bin/moodle-docker-compose" cp webserver:/tmp/reference-calc.mbz "$OUT/reference-calc-$v.mbz" >/dev/null 2>&1
  "$BASE/moodle-docker/bin/moodle-docker-compose" cp webserver:/tmp/reference-calc.xml "$OUT/reference-calc-$v.xml" >/dev/null 2>&1
  rm -rf "$OUT/reference-calc-$v" && mkdir -p "$OUT/reference-calc-$v"
  (cd "$OUT/reference-calc-$v" && (unzip -q "../reference-calc-$v.mbz" 2>/dev/null || tar -xzf "../reference-calc-$v.mbz"))
  find "$OUT/reference-calc-$v" -type f | sed "s#$OUT/##" | sort
done
