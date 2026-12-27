#!/usr/bin/env bash
# Daily e-mail to the teams about new reports of a problem with a place: systemd timer
# krajozbior-report-digest (07:05 Polish time, as deploy). The script does not check the hour or
# the date: the database decides the day (nothing before 7:00 Polish time) and takes it once per
# organization, so a repeated or late run sends nothing twice. Prints only counts.
# Keep this file ASCII-only.
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"

# Not in the middle of a change of passwords or keys (and none starts while this runs): the database
# takes the day before the mail is sent, so a send that fails halfway is not repeated today.
kz_secrets_lock 600 || kz_fail "nic nie wyslano; zgloszenia wejda do jutrzejszej wiadomosci"
# At most 30 minutes: a hung job would keep the lock and stop every deployment.
KZ_TIMEOUT=1800 kz_ops reports:digest
