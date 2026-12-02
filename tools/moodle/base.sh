# Sourced by the scripts here: where the test Moodles live and what their Docker Compose projects are called.
# Test Moodles installed under the project's first name (~/benbur-moodle) keep that folder and project
# name, so their databases stay; new setups use ~/quizby-moodle.
if [ -z "${BASE:-}" ]; then
  if [ -d "$HOME/benbur-moodle" ] && [ ! -d "$HOME/quizby-moodle" ]; then BASE="$HOME/benbur-moodle"; else BASE="$HOME/quizby-moodle"; fi
fi
if [ -z "${PROJECT:-}" ]; then
  case "$BASE" in */benbur-moodle) PROJECT=benbur ;; *) PROJECT=quizby ;; esac
fi
