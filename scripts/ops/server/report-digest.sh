#!/usr/bin/env bash
# Daily e-mail to the teams about new reports of a problem with a place: systemd timer
# krajozbior-report-digest (07:05 Polish time, as deploy). The script does not check the hour or
# the date: the database decides the day (nothing before 7:00 Polish time) and takes it once per
# organization, so a repeated or late run sends nothing twice. Prints only counts.
# Keep this file ASCII-only.
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"

kz_ops reports:digest
