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

# Everything pasted is read here, to the last character: what is left in the terminal would go to the
# shell after this script, so to the screen and to the history of commands. The echo is off from the
# prompt to the end of the script and comes back after every exit, also after an error or a signal.
tty=""
[ ! -t 0 ] || tty="$(stty -g)"

# Reads and forgets the rest of the input, until a second of silence. A line without an Enter at the
# end can be read only outside the line mode of the terminal (-icanon).
drain_input() {
  if [ -n "$tty" ]; then
    { stty -icanon -echo min 0 time 10 && cat >/dev/null; } 2>/dev/null || true
  else
    while IFS= read -r -t 1 _; do :; done
  fi
}

finish() {
  trap '' HUP INT QUIT TERM PIPE
  drain_input
  [ -z "$tty" ] || stty "$tty" 2>/dev/null || true
}
trap finish EXIT
trap 'exit 143' HUP INT QUIT TERM PIPE
# Ctrl+Z would give the terminal back to the shell, and a key pasted then would go there.
trap '' TSTP
[ -z "$tty" ] || stty -echo || kz_fail "nie da sie ukryc wpisywanego tekstu; nic nie zmieniono"

printf 'Wklej klucz kopii (sam klucz AGE-SECRET-KEY-1... albo cala zawartosc pliku klucza; nie bedzie widoczny) i nacisnij Enter: '
# The file of age-keygen has two lines with # before the key. Any other line without a key ends it.
KZ_RESTORE_KEY=""
more=1
for ((count = 0; count < 20 && more; count++)); do
  IFS= read -r line || more=0
  line="${line//[[:space:]]/}"
  if [[ "$line" =~ AGE-SECRET-KEY-1[0-9A-Z]{58}$ ]]; then
    KZ_RESTORE_KEY="${BASH_REMATCH[0]}"
    break
  fi
  [[ "$line" =~ ^(#.*)?$ ]] || break
done
drain_input
printf '\n'
[ -n "$KZ_RESTORE_KEY" ] ||
  kz_fail "to nie wyglada na klucz kopii (AGE-SECRET-KEY-1 + 58 znakow); nic nie zmieniono"

kz_media_restore "$archive"
