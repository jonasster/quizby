#!/usr/bin/env bash
# Shows the parts of the two Moodle checkouts and moodle-docker that the setup depends on.
source "$(cd "$(dirname "$0")" && pwd)/base.sh"
cd "$BASE"
ls moodle-503 | head -30
echo "--- 503 version"; grep -E "^\\\$(release|branch)" moodle-503/public/version.php moodle-503/version.php 2>/dev/null
echo "--- 405 version"; grep -E "^\\\$(release|branch)" moodle-405/version.php
echo "--- php requirement 503"; grep -rhoE "php version=\"[0-9.]+\"" moodle-503/public/admin/environment.xml moodle-503/admin/environment.xml 2>/dev/null | tail -3
echo "--- moodle-docker on public/"; grep -n -i -E "public|5\.1" moodle-docker/README.md | head -20
grep -n -i "public" moodle-docker/base.yml moodle-docker/bin/moodle-docker-compose 2>/dev/null | head -20
