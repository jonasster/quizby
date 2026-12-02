#!/usr/bin/env bash
# Skims how each Moodle version structures a quiz activity backup.
source "$(cd "$(dirname "$0")" && pwd)/base.sh"
cd "$BASE"
for v in 405 503; do
  f=$(find "moodle-$v" -path "*mod/quiz/backup/moodle2/backup_quiz_stepslib.php" | head -1)
  echo "== $v $f"
  grep -n "new backup_nested_element\|add_child\|question_set_reference\|question_reference\|annotate_ids" "$f" | head -40
done
