#!/usr/bin/env bash
# Lists Moodle's newest stable branches.
git ls-remote --heads https://github.com/moodle/moodle.git 'MOODLE_*_STABLE' \
  | awk '{print $2}' | sed 's#refs/heads/##' | sort -V | tail -6
