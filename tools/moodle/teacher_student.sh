#!/usr/bin/env bash
# teacher_student.sh <file.mbz>: on each test Moodle, an editing teacher restores the file into their course
# and a student takes the quiz (see teacher_and_student.php).
HERE="$(cd "$(dirname "$0")" && pwd)"
source "$(cd "$(dirname "$0")" && pwd)/base.sh"
f="${1:?mbz file}"
for v in ${2:-405 503}; do
  echo "===== Moodle $v"
  mkdir -p "$BASE/moodle-$v/quizby"
  cp "$HERE/teacher_and_student.php" "$BASE/moodle-$v/quizby/"
  export COMPOSE_PROJECT_NAME="$PROJECT$v" MOODLE_DOCKER_WWWROOT="$BASE/moodle-$v" MOODLE_DOCKER_DB=pgsql
  "$BASE/moodle-docker/bin/moodle-docker-compose" cp "$f" webserver:/tmp/quizby-quiz.mbz >/dev/null 2>&1
  bash "$HERE/moodle.sh" php "$v" quizby/teacher_and_student.php /tmp/quizby-quiz.mbz 2>&1 \
    | grep -v "controller\|^$\|checksum\|loading\|saving\|setting \|applying\|checking\|instantiating\|processing file"
done
