#!/usr/bin/env bash
# export_moodle_xml.sh <out.xml> [version]: Moodle's own Moodle XML export of a varied question set (see export_moodle_xml.php).
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
source "$(cd "$(dirname "$0")" && pwd)/base.sh"
out="${1:?output file}"
v="${2:-503}"
mkdir -p "$BASE/moodle-$v/quizby/assets"
cp "$HERE/export_moodle_xml.php" "$BASE/moodle-$v/quizby/"
cp "$HERE/../../spike/mbz/assets/"*.png "$BASE/moodle-$v/quizby/assets/"
bash "$HERE/moodle.sh" php "$v" quizby/export_moodle_xml.php /tmp/moodle-export.xml 2>&1 | grep -v "^$" | tail -3
export COMPOSE_PROJECT_NAME="$PROJECT$v" MOODLE_DOCKER_WWWROOT="$BASE/moodle-$v" MOODLE_DOCKER_DB=pgsql
"$BASE/moodle-docker/bin/moodle-docker-compose" cp webserver:/tmp/moodle-export.xml "$out" >/dev/null 2>&1
