#!/usr/bin/env bash
# Hourly resource check (E11 spec 5.7, D-E11-9): systemd timer krajozbior-health (as deploy).
# Alarm (healthchecks.io "fail" on HC_HEALTH_URL, i.e. an e-mail to the owner) when: free disk
# below 20%, available memory below 10%, a service is not running, the TLS certificate expires
# in less than 14 days, or Brevo refused at least one e-mail in the last hour
# (`email.brevo_rejected`), the daily pool of sign-in codes reached 80% or 100%
# (`auth.otp_global_limit_*`, `auth.otp_accounts_limit_*`, `auth.otp_new_account_limit_*`) or codes
# were skipped because a pool was full (`auth.otp_send_skipped`), or the newest backup or
# photo archive is older than 26 hours. Two alarms have their own checks: the photo archive
# (HC_PHOTOS_URL, when it is set) and errors of the application (HC_ERRORS_URL, below).
# Prints only counts and names. Keep this file ASCII-only.
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"

# So many errors of the application in one window raise the alarm.
: "${KZ_APP_ERRORS_LIMIT:=5}"

problems=()

used="$(df --output=pcent "$KZ_ROOT" | tail -n 1 | tr -dc '0-9')"
[ "${used:-100}" -le 80 ] || problems+=("dysk zajety w ${used}%")

mem="$(awk '/MemTotal/ {t=$2} /MemAvailable/ {a=$2} END {print int(a * 100 / t)}' /proc/meminfo)"
[ "${mem:-0}" -ge 10 ] || problems+=("wolna pamiec ${mem}%")

for service in db app proxy; do
  state="$(docker inspect -f '{{.State.Running}}' "$KZ_PROJECT-$service-1" 2>/dev/null || echo false)"
  [ "$state" = "true" ] || problems+=("usluga $service nie dziala")
done

site_host="$(kz_env_get "$KZ_ENV" BETTER_AUTH_URL | sed -E 's#^https://##; s#/.*$##')"
if [ -n "$site_host" ]; then
  end="$(echo | openssl s_client -connect 127.0.0.1:443 -servername "$site_host" 2>/dev/null |
    openssl x509 -noout -enddate 2>/dev/null | cut -d= -f2 || true)"
  if [ -z "$end" ]; then
    problems+=("brak certyfikatu TLS")
  else
    days=$((($(date -d "$end" +%s) - $(date +%s)) / 86400))
    [ "$days" -ge 14 ] || problems+=("certyfikat wygasa za $days dni")
  fi
fi

# No backup from the last 26 hours, once the first night after the first deployment has passed.
if [ -n "$(find "$KZ_STATE/initialized" -mmin +1560 2>/dev/null)" ] &&
  [ -z "$(find "$KZ_BACKUPS" -maxdepth 1 -name 'krajozbior-*.dump.age' -mmin -1560 2>/dev/null)" ]; then
  problems+=("brak kopii z ostatnich 26 godzin")
fi

# No media archive from the last 26 hours, but only a day after the first deployment or backup
# that saw the photo volume (marker state/media-volume-since, written by kz_media_mark). Only `fail`
# goes to the address of the photos: whether the archive is good says the nightly backup.
if [ -n "$(find "$KZ_STATE/media-volume-since" -mmin +1440 2>/dev/null)" ] &&
  [ -z "$(find "$KZ_BACKUPS" -maxdepth 1 -name 'krajozbior-media-*.tar.age' -mmin -1560 2>/dev/null)" ]; then
  no_archive="brak archiwum zdjec z ostatnich 26 godzin"
  if kz_has_ping HC_PHOTOS_URL; then
    kz_step "ALARM KOPII ZDJEC: $no_archive"
    kz_ping HC_PHOTOS_URL fail "$no_archive"
  else
    problems+=("$no_archive")
  fi
fi

# Docker volumes live in the Docker directory; a second df covers a separate file system.
: "${KZ_DOCKER_DIR:=/var/lib/docker}"
if [ -d "$KZ_DOCKER_DIR" ] && [ "$(stat -c %d "$KZ_DOCKER_DIR" 2>/dev/null)" != "$(stat -c %d "$KZ_ROOT" 2>/dev/null)" ]; then
  used_docker="$(df --output=pcent "$KZ_DOCKER_DIR" | tail -n 1 | tr -dc '0-9')"
  [ "${used_docker:-100}" -le 80 ] || problems+=("dysk katalogu Dockera zajety w ${used_docker}%")
fi

rejected="$(journalctl CONTAINER_NAME="$KZ_PROJECT-app-1" --since '-1h' -o cat --no-pager 2>/dev/null |
  grep -c 'email.brevo_rejected' || true)"
[ "${rejected:-0}" -eq 0 ] || problems+=("Brevo odmowilo $rejected razy w ostatniej godzinie")

# The daily pool of sign-in codes reached 80% or 100% (`auth.otp_global_limit_80` and `_100`, logged
# once each per day by the application). At 100% nobody new can sign in until midnight UTC, so the
# owner learns about it from the e-mail; the check runs hourly, so an alarm logged earlier in the
# same day shows up for one hour only. The window is 65 minutes, so a timer that fires a little
# late cannot leave a gap in which the one-off alarm would be missed (a double e-mail is harmless).
# The same for the two separate pools (`auth.otp_accounts_limit_*` for existing accounts and
# `auth.otp_new_account_limit_*` for new addresses), each on its own line, and the number of codes
# skipped silently because a pool or the per-IP limit of new addresses was full
# (`auth.otp_send_skipped` with pool accounts, new or new_ip; pool sent, the per-mailbox limit,
# is not counted).
# A log that cannot be read is an alarm of its own: an empty text would look like an hour without
# a single problem. `--system` matters: without it an account that lost the systemd-journal group
# reads only its own journal, finds nothing and ends with 0. Docker runs as root, so the lines of
# the containers are in the system journal.
log_unreadable="nie moge odczytac dziennika aplikacji"
log_read=1
otp_log="$(journalctl --system CONTAINER_NAME="$KZ_PROJECT-app-1" --since '-65min' -o cat --no-pager 2>/dev/null)" || log_read=0
[ "$log_read" -eq 1 ] || problems+=("$log_unreadable")
otp_count() { printf '%s\n' "$otp_log" | grep -cE "$1" || true; }
otp_alarms="$(otp_count 'auth\.otp_global_limit_')"
[ "${otp_alarms:-0}" -eq 0 ] || problems+=("pula dziennych kodow logowania wyczerpana w co najmniej 80% (alarm $otp_alarms razy w ostatniej godzinie)")
otp_accounts_alarms="$(otp_count 'auth\.otp_accounts_limit_')"
[ "${otp_accounts_alarms:-0}" -eq 0 ] || problems+=("pula kodow dla kont wyczerpana w co najmniej 80% (alarm $otp_accounts_alarms razy w ostatniej godzinie)")
otp_new_alarms="$(otp_count 'auth\.otp_new_account_limit_')"
[ "${otp_new_alarms:-0}" -eq 0 ] || problems+=("pula kodow dla nowych adresow wyczerpana w co najmniej 80% (alarm $otp_new_alarms razy w ostatniej godzinie)")
otp_skipped="$(otp_count '"event":"auth\.otp_send_skipped","pool":"(accounts|new|new_ip)"')"
[ "${otp_skipped:-0}" -eq 0 ] || problems+=("pominieto wysylke kodu logowania $otp_skipped razy w ostatniej godzinie (pelna pula albo limit nowych adresow z jednego IP)")

# Errors of the application in the same 65 minutes, with their own check: healthchecks.io sends an
# e-mail only when the state changes, so in the common check a full disk would hide them (and they
# would hide it). One line of output per log line, only its place: the route pattern of an uncaught
# error (src/lib/request-error-log.ts), the name of an event ending with _failed, the context of
# "<context> failed: <class>" (src/lib/log-failure.ts). Next.js prints whole messages of errors to
# the same log, so our line must end right after the class: a sentence is not counted or sent.
# One failure can log two lines (a failed read and the page it broke). `email.brevo_*` is left
# out: the application logs `email.send_failed` for the same message.
app_errors="$(printf '%s\n' "$otp_log" | sed -nE \
  -e '/^\{"event":"email\.brevo_/d' \
  -e 's#^\{"event":"app\.request_error",.*"route":"([][A-Za-z0-9/_.()@-]+)".*$#\1#p' -e t \
  -e 's#^\{"event":"(app\.request_error|[a-z_.]+_failed)".*$#\1#p' -e t \
  -e 's#^([A-Za-z][A-Za-z ()._-]{0,60}) failed: ([A-Za-z_$][A-Za-z0-9_$]*|unknown error)$#\1#p' -e t \
  -e 's#^(card_grant_failed): .*$#\1#p')"
app_errors_count="$(printf '%s' "$app_errors" | grep -c . || true)"
if [ "$log_read" -eq 0 ]; then
  kz_ping HC_ERRORS_URL fail "$log_unreadable"
elif [ "${app_errors_count:-0}" -ge "$KZ_APP_ERRORS_LIMIT" ]; then
  app_errors_text="bledy aplikacji: $app_errors_count w ostatniej godzinie ($(printf '%s\n' "$app_errors" |
    sort | uniq -c | sort -rn |
    awk 'NR <= 5 {n = $1; sub(/^ *[0-9]+ /, ""); printf "%s%sx %s", (NR > 1 ? ", " : ""), n, $0}'))"
  kz_step "ALARM BLEDOW: $app_errors_text"
  kz_ping HC_ERRORS_URL fail "$app_errors_text"
else
  kz_ping HC_ERRORS_URL
fi

if [ "${#problems[@]}" -eq 0 ]; then
  kz_step "zasoby w porzadku (dysk ${used}%, pamiec wolna ${mem}%)"
  kz_ping HC_HEALTH_URL
else
  kz_step "ALARM: ${problems[*]}"
  kz_ping HC_HEALTH_URL fail
  exit 1
fi
