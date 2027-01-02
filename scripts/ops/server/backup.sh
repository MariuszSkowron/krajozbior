#!/usr/bin/env bash
# Nightly backup (E11 spec 5.7, D-E11-6): systemd timer krajozbior-backup (3:15, as deploy).
# pg_dump over the local socket in the db container, encrypted with the owner's public age key
# (the private key never touches the server), rotation 7 daily / 4 weekly, nothing older than
# 30 days except the last good copy, signals to healthchecks.io: HC_BACKUP_URL for the database and
# HC_PHOTOS_URL for the photos (/srv/krajozbior/healthchecks.env). Keep this file ASCII-only.
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"

kind=daily
[ "$(date -u +%u)" = "7" ] && kind=weekly

# The media archive comes after a good dump, so it has every photo that the dump names, except
# those deleted in between. Its failure signals `fail`; the dump stays. The signal of the database
# goes out before the photos start, because their archive can take hours.
own_photos=0
if kz_has_ping HC_PHOTOS_URL; then own_photos=1; fi

# From here to the end the owner cannot confirm a loss of photos (kz_media_lock). The database never
# waits for the lock: when it is taken now, kz_media_archive waits for it later.
kz_media_lock 0 || true

database=""
photos=""
if kz_backup "$kind"; then
  [ "$own_photos" = 0 ] || kz_ping HC_BACKUP_URL
  kz_media_archive "$kind" || photos="kopia zdjec: $KZ_MEDIA_PROBLEM"
else
  # Not always a failed dump: a saved one with old dumps that cannot be deleted also needs a look.
  database="kopia bazy: $KZ_BACKUP_PROBLEM"
  photos="kopia zdjec: pominieta"
  [ "$own_photos" = 0 ] || kz_ping HC_BACKUP_URL fail "$database"
  # A failed dump must not stop the rotation of photo archives.
  kz_media_rotate || photos+=", nie udalo sie usunac starych archiwow"
fi

if [ "$own_photos" = 1 ]; then
  # Without the address of the database this is the only signal, so it names the failed dump too.
  if [ -n "$database" ] && ! kz_has_ping HC_BACKUP_URL; then photos="$database; $photos"; fi
  if [ -z "$photos" ]; then kz_ping HC_PHOTOS_URL; else kz_ping HC_PHOTOS_URL fail "$photos"; fi
elif [ -n "$database" ]; then
  # One signal for both, so its text says which of the two failed.
  kz_ping HC_BACKUP_URL fail "$database; $photos"
elif [ -n "$photos" ]; then
  kz_ping HC_BACKUP_URL fail "$photos; kopia bazy: udana"
else
  kz_ping HC_BACKUP_URL
fi
[ -z "$database$photos" ] || exit 1
