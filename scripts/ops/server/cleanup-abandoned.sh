#!/usr/bin/env bash
# Daily retention cleanup: accounts that never accepted the terms (older than 7 days), expired
# sessions, stale sign-in and code-send counters (privacy policy 1.1, sections 9 and retention
# table): systemd timer krajozbior-cleanup-abandoned (4:30, as deploy). Independent of site
# traffic. Prints only the numbers of removed rows; exits with an error if any stage failed.
# Keep this file ASCII-only.
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"

# Not in the middle of a change of passwords or keys (and none starts while this runs).
kz_secrets_lock 600 || kz_fail "nic nie usunieto; nastepna proba jutro"
# At most 30 minutes: a hung job would keep the lock and stop every deployment.
KZ_TIMEOUT=1800 kz_ops auth:cleanup-abandoned
