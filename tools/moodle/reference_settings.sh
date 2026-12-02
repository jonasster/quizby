#!/usr/bin/env bash
# Builds the settings reference quiz in Moodle 4.5 (the layout quizby writes), backs it up and unpacks it
# into spike/out/reference-settings-<v>/.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
source "$(cd "$(dirname "$0")" && pwd)/base.sh"
OUT="$HERE/../../spike/out"
for v in ${VERSIONS:-405}; do
  mkdir -p "$BASE/moodle-$v/quizby/assets"
  cp "$HERE/make_reference_settings.php" "$BASE/moodle-$v/quizby/"
  cp "$HERE/../../spike/mbz/assets/"*.png "$BASE/moodle-$v/quizby/assets/"
  bash "$HERE/moodle.sh" php "$v" quizby/make_reference_settings.php /tmp/reference-settings.mbz 2>&1 | grep -v "controller\|^$" | tail -5
  export COMPOSE_PROJECT_NAME="$PROJECT$v" MOODLE_DOCKER_WWWROOT="$BASE/moodle-$v" MOODLE_DOCKER_DB=pgsql
  "$BASE/moodle-docker/bin/moodle-docker-compose" cp webserver:/tmp/reference-settings.mbz "$OUT/reference-settings-$v.mbz" >/dev/null 2>&1
  rm -rf "$OUT/reference-settings-$v" && mkdir -p "$OUT/reference-settings-$v"
  (cd "$OUT/reference-settings-$v" && (unzip -q "../reference-settings-$v.mbz" 2>/dev/null || tar -xzf "../reference-settings-$v.mbz"))
  find "$OUT/reference-settings-$v" -type f | sed "s#$OUT/##" | sort
done
