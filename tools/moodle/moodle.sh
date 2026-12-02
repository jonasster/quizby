#!/usr/bin/env bash
# Pass 0 test Moodles, run in WSL. One Docker Compose project per Moodle version.
#   moodle.sh up 405        start Moodle 4.5 on http://localhost:8405 (installs it the first time)
#   moodle.sh up 503        start Moodle 5.3 on http://localhost:8503
#   moodle.sh down 405      stop it (keeps the database)
#   moodle.sh php 405 ...   run php inside the web container, from the Moodle root
#   moodle.sh restore 405 /path/file.mbz   restore an .mbz into a new course as admin
# The test admin password is in tools/moodle/.env (created on first run, not committed).
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
source "$(cd "$(dirname "$0")" && pwd)/base.sh"
cmd="${1:?command}"; v="${2:?version, e.g. 405}"; shift 2 || true

ENV_FILE="$HERE/.env"
if [ ! -f "$ENV_FILE" ]; then
  echo "MOODLE_ADMIN_PASSWORD=$(tr -dc 'A-Za-z0-9' </dev/urandom | head -c 20)!" > "$ENV_FILE"
fi
# shellcheck disable=SC1090
source "$ENV_FILE"

export COMPOSE_PROJECT_NAME="$PROJECT$v"
export MOODLE_DOCKER_WWWROOT="$BASE/moodle-$v"
export MOODLE_DOCKER_DB=pgsql
export MOODLE_DOCKER_PHP_VERSION="${MOODLE_DOCKER_PHP_VERSION:-8.3}"
export MOODLE_DOCKER_WEB_PORT="127.0.0.1:8$v"
export MOODLE_DOCKER_WEB_HOST=localhost
DC="$BASE/moodle-docker/bin/moodle-docker-compose"

# Moodle 5.1+ moved the web files into public/, but config.php and admin/cli stay in the
# repository root, so command-line scripts run from the root in every version.
CODE=/var/www/html

case "$cmd" in
  up)
    "$DC" up -d
    "$BASE/moodle-docker/bin/moodle-docker-wait-for-db"
    if ! "$DC" exec -T webserver test -f /var/www/moodledata/$PROJECT-installed; then
      "$DC" exec -T webserver php "$CODE/admin/cli/install_database.php" --agree-license \
        --fullname="Quizby test $v" --shortname="qb$v" --summary="Quizby test Moodle" \
        --adminuser=admin --adminpass="$MOODLE_ADMIN_PASSWORD" --adminemail=admin@example.com
      "$DC" exec -T webserver touch /var/www/moodledata/$PROJECT-installed
    fi
    echo "Moodle $v on http://localhost:8$v (admin / see tools/moodle/.env)"
    ;;
  down) "$DC" down ;;
  php) "$DC" exec -T webserver bash -c "cd $CODE && php $*" ;;
  restore)
    f="${1:?mbz file}"
    "$DC" cp "$f" webserver:/tmp/restore.mbz
    "$DC" exec -T webserver php "$CODE/admin/cli/restore_backup.php" --file=/tmp/restore.mbz --categoryid=1
    ;;
  *) echo "unknown command $cmd" >&2; exit 1 ;;
esac
