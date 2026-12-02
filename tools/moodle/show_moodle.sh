#!/usr/bin/env bash
# show_moodle.sh <version> <path> <from> <to>: print lines of a file in a test Moodle's code.
source "$(cd "$(dirname "$0")" && pwd)/base.sh"
sed -n "${3:-1},${4:-80}p" "$BASE/moodle-${1:?version}/${2:?path}"
