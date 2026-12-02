#!/usr/bin/env bash
# grade_cases.sh <courseid> <cases.json> <version>: Moodle grades prescribed answers (see grade_cases.php).
HERE="$(cd "$(dirname "$0")" && pwd)"
source "$(cd "$(dirname "$0")" && pwd)/base.sh"
course="${1:?course id}"; cases="${2:?cases.json}"; v="${3:?version}"
mkdir -p "$BASE/moodle-$v/quizby"
cp "$HERE/grade_cases.php" "$BASE/moodle-$v/quizby/"
export COMPOSE_PROJECT_NAME="$PROJECT$v" MOODLE_DOCKER_WWWROOT="$BASE/moodle-$v" MOODLE_DOCKER_DB=pgsql
"$BASE/moodle-docker/bin/moodle-docker-compose" cp "$cases" webserver:/tmp/quizby-cases.json >/dev/null 2>&1
bash "$HERE/moodle.sh" php "$v" quizby/grade_cases.php "$course" /tmp/quizby-cases.json 2>&1 | grep -E "^case |rror|xception"
