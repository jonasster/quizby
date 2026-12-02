#!/usr/bin/env bash
# Builds the image reference quiz in Moodle 4.5 (the layout quizby writes), backs it up and unpacks it
# into spike/out/reference-image-<v>/.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
source "$(cd "$(dirname "$0")" && pwd)/base.sh"
OUT="$HERE/../../spike/out"
for v in ${VERSIONS:-405}; do
  mkdir -p "$BASE/moodle-$v/quizby/assets"
  cp "$HERE/make_reference_image.php" "$BASE/moodle-$v/quizby/"
  cp "$HERE/../../spike/mbz/assets/"*.png "$BASE/moodle-$v/quizby/assets/"
  bash "$HERE/moodle.sh" php "$v" quizby/make_reference_image.php /tmp/reference-image.mbz /tmp/reference-image.xml 2>&1 | grep -v "controller\|^$" | tail -5
  export COMPOSE_PROJECT_NAME="$PROJECT$v" MOODLE_DOCKER_WWWROOT="$BASE/moodle-$v" MOODLE_DOCKER_DB=pgsql
  "$BASE/moodle-docker/bin/moodle-docker-compose" cp webserver:/tmp/reference-image.mbz "$OUT/reference-image-$v.mbz" >/dev/null 2>&1
  "$BASE/moodle-docker/bin/moodle-docker-compose" cp webserver:/tmp/reference-image.xml "$OUT/reference-image-$v.xml" >/dev/null 2>&1
  rm -rf "$OUT/reference-image-$v" && mkdir -p "$OUT/reference-image-$v"
  (cd "$OUT/reference-image-$v" && (unzip -q "../reference-image-$v.mbz" 2>/dev/null || tar -xzf "../reference-image-$v.mbz"))
  find "$OUT/reference-image-$v" -type f | sed "s#$OUT/##" | sort
done
