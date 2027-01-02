#!/usr/bin/env bash
# Weekly restore test (E11 spec 5.7): systemd timer krajozbior-restore-test (Sunday 4:00).
# The owner's private key is not on the server, so the test makes a fresh dump encrypted with
# the separate TEST key pair (/srv/krajozbior/restore-test.key, D-E11-6), restores it at once into
# a throw-away postgres container without network, prints only counts and deletes the dump.
# Then the photo volume goes through the same key pair and back, and its files are counted.
# Signal: HC_RESTORE_URL; a failed test of the photos goes to HC_PHOTOS_URL, when it is set, so it does
# not hide a failure of the database. A good one sends nothing there: it would turn off the alarm of
# the nightly backup. Keep this file ASCII-only.
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"

key="$KZ_ROOT/restore-test.key"
recipient="$KZ_RUN/restore-test.pub"
dump="$KZ_RUN/restore-test.dump.age"
trap 'rm -f "$dump" "$dump.part" "$recipient"' EXIT

if age-keygen -y "$key" >"$recipient" &&
  kz_dump_encrypted "$recipient" "$dump" &&
  kz_restore_check "$dump" "$key"; then
  if kz_media_restore_check "$recipient" "$key"; then
    kz_step "test odtworzenia: udany"
    kz_ping HC_RESTORE_URL
    exit 0
  fi
  if kz_has_ping HC_PHOTOS_URL; then
    kz_step "test odtworzenia: baza udana, zdjecia nieudane"
    kz_ping HC_RESTORE_URL
    kz_ping HC_PHOTOS_URL fail "tygodniowy test kopii zdjec: nieudany"
    exit 1
  fi
fi
kz_step "test odtworzenia: nieudany"
kz_ping HC_RESTORE_URL fail
exit 1
