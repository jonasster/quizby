#!/usr/bin/env bash
# restore_check.sh <file.mbz> [versions]: restore the file on each test Moodle, then inspect and grade the quiz.
HERE="$(cd "$(dirname "$0")" && pwd)"
f="${1:?mbz file}"
for v in ${2:-405 503}; do
  echo "===== Moodle $v"
  out=$(bash "$HERE/moodle.sh" restore "$v" "$f" 2>&1)
  course=$(echo "$out" | sed -n 's/.*Restored course ID: \([0-9]*\).*/\1/p')
  if [ -z "$course" ]; then echo "RESTORE FAILED"; echo "$out" | tail -30; continue; fi
  echo "restored as course $course"
  bash "$HERE/check.sh" "$v" "$course" 2>&1 | grep -v "Undefined property" | grep -v '^$'
done
