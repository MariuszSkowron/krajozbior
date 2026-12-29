#!/usr/bin/env bash
# Brings lost photos back from the nightly archives. Started by hand on the server as `deploy`
# (docs/deployment.md, "Prawdziwe odtworzenie plikow"):
#   bash /srv/krajozbior/src/scripts/ops/server/restore-media.sh [name of the last archive]
# Only files missing in the volume are added; nothing is overwritten or deleted (kz_media_restore).
# The owner's private key is pasted at the prompt: it is not shown, not written to a file and not an
# argument, so there is nothing to clean up after an error. Keep this file ASCII-only.
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"

archive="${1:-}"
# The value is not repeated: it could be a key pasted in the wrong place.
[[ "$archive" =~ ^(krajozbior-media-[0-9]{8}-[0-9]{6}-(full|incr)\.tar\.age)?$ ]] ||
  kz_fail "argumentem moze byc tylko nazwa archiwum krajozbior-media-...-full.tar.age albo ...-incr.tar.age"

printf 'Wklej klucz kopii (AGE-SECRET-KEY-1...; nie bedzie widoczny) i nacisnij Enter: '
IFS= read -rs KZ_RESTORE_KEY || true
printf '\n'
KZ_RESTORE_KEY="${KZ_RESTORE_KEY//[[:space:]]/}"
[[ "$KZ_RESTORE_KEY" =~ ^AGE-SECRET-KEY-1[0-9A-Z]{58}$ ]] ||
  kz_fail "to nie wyglada na klucz kopii (AGE-SECRET-KEY-1 + 58 znakow); nic nie zmieniono"

kz_media_restore "$archive"
