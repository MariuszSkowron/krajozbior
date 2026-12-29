#!/usr/bin/env bash
# Nightly backup (E11 spec 5.7, D-E11-6): systemd timer krajozbior-backup (3:15, as deploy).
# pg_dump over the local socket in the db container, encrypted with the owner's public age key
# (the private key never touches the server), rotation 7 daily / 4 weekly, nothing older than
# 30 days, signal to healthchecks.io (HC_BACKUP_URL in /srv/krajozbior/healthchecks.env).
# Keep this file ASCII-only.
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"

kind=daily
[ "$(date -u +%u)" = "7" ] && kind=weekly

# The media archive comes after a good dump, so it has every photo that the dump names, except
# those deleted in between. Its failure signals `fail`; the dump stays. Both use one signal, so its
# text says which of the two failed.
problem=""
if ! kz_backup "$kind"; then
  problem="kopia bazy: nieudana; kopia zdjec: pominieta"
  # A failed dump must not stop the rotation of photo archives.
  kz_media_rotate || problem+=", nie udalo sie usunac starych archiwow"
elif ! kz_media_archive "$kind"; then
  problem="kopia zdjec: $KZ_MEDIA_PROBLEM; kopia bazy: udana"
fi

if [ -z "$problem" ]; then
  kz_ping HC_BACKUP_URL
else
  kz_ping HC_BACKUP_URL fail "$problem"
  exit 1
fi
