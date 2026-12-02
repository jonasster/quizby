#!/usr/bin/env bash
# check.sh <version> <courseid>: copy check_quiz.php into that Moodle and run it.
HERE="$(cd "$(dirname "$0")" && pwd)"
source "$(cd "$(dirname "$0")" && pwd)/base.sh"
v="$1"; course="$2"
mkdir -p "$BASE/moodle-$v/quizby"
cp "$HERE/check_quiz.php" "$BASE/moodle-$v/quizby/"
bash "$HERE/moodle.sh" php "$v" quizby/check_quiz.php "$course"
