#!/usr/bin/env bash
# Runs probe_calc.php in a test Moodle with the cases in a JSON lines file: probe_calc.sh <cases.jsonl> [405|503]
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
source "$(cd "$(dirname "$0")" && pwd)/base.sh"
v="${2:-503}"
mkdir -p "$BASE/moodle-$v/quizby"
cp "$HERE/probe_calc.php" "$BASE/moodle-$v/quizby/"
export COMPOSE_PROJECT_NAME="$PROJECT$v" MOODLE_DOCKER_WWWROOT="$BASE/moodle-$v" MOODLE_DOCKER_DB=pgsql
"$BASE/moodle-docker/bin/moodle-docker-compose" exec -T webserver php quizby/probe_calc.php < "$1"
