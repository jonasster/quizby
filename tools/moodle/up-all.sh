#!/usr/bin/env bash
# Starts both test Moodles (installing them the first time), then runs any extra command given.
HERE="$(cd "$(dirname "$0")" && pwd)"
for v in 405 503; do bash "$HERE/moodle.sh" up "$v" 2>&1 | tail -2; done
if [ "$#" -gt 0 ]; then bash "$HERE/$1" "${@:2}"; fi
