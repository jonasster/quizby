#!/usr/bin/env bash
# import_check.sh <questions.xml>: import the file twice on each test Moodle and list the result.
HERE="$(cd "$(dirname "$0")" && pwd)"
source "$(cd "$(dirname "$0")" && pwd)/base.sh"
f="${1:?xml file}"
for v in ${2:-405 503}; do
  echo "===== Moodle $v"
  mkdir -p "$BASE/moodle-$v/quizby"
  cp "$HERE/import_xml.php" "$BASE/moodle-$v/quizby/"
  export COMPOSE_PROJECT_NAME="$PROJECT$v" MOODLE_DOCKER_WWWROOT="$BASE/moodle-$v" MOODLE_DOCKER_DB=pgsql
  "$BASE/moodle-docker/bin/moodle-docker-compose" cp "$f" webserver:/tmp/questions.xml >/dev/null 2>&1
  bash "$HERE/moodle.sh" php "$v" quizby/import_xml.php /tmp/questions.xml 2>&1 | grep -v '^$' | tail -20
done
