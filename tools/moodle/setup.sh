#!/usr/bin/env bash
# Pass 0: fetch Moodle 4.5 LTS and the newest 5.x, plus Moodle's own Docker setup.
# Run inside WSL (Ubuntu 24.04 has Docker 29 running):
#   wsl -d Ubuntu-24.04 -- bash /mnt/d/Coding/quiz-builder/tools/moodle/setup.sh
# Code lives on the WSL disk ($BASE), not on /mnt/d, because Moodle is slow over the Windows mount.
# Not run yet. Next steps after it: check moodle-docker's README for Moodle 5.1+'s public/ folder,
# start each version with its own COMPOSE_PROJECT_NAME and MOODLE_DOCKER_WEB_PORT, and install
# with admin/cli/install_database.php (test admin password kept in tools/moodle/.env, not in git).
set -euo pipefail
source "$(cd "$(dirname "$0")" && pwd)/base.sh"
VERSIONS="${VERSIONS:-405 503}"
mkdir -p "$BASE"
cd "$BASE"
[ -d moodle-docker ] || git clone --depth 1 https://github.com/moodlehq/moodle-docker.git
for v in $VERSIONS; do
  if [ ! -d "moodle-$v" ]; then
    git clone --depth 1 --branch "MOODLE_${v}_STABLE" https://github.com/moodle/moodle.git "moodle-$v"
  fi
  [ -f "moodle-$v/config.php" ] || cp moodle-docker/config.docker-template.php "moodle-$v/config.php"
done
ls -la "$BASE"
