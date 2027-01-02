# shellcheck shell=bash
# Common functions of the server-side deployment scripts (E11 spec, F-K4).
#
# Nothing here runs on its own: scripts/ops/deploy.ps1 (started by the owner from wdroz.ps1)
# sends one payload over the SSH connection's standard input:
#   preamble with KZ_* variables (secrets base64-encoded, never in argv)
#   + this file + bootstrap.sh or remote.sh + a final `kz_main` call.
# Secrets therefore exist only in the memory of that one bash process and, for the length of
# one operator command, in a file /run/krajozbior/ops.XXXXXX (RAM, mode 600, own file per
# call), which kz_ops removes on exit and on a signal.
#
# Paths can be overridden for tests (tests/scripts/ops-server-lib.test.ts).
# Keep this file ASCII-only: the payload is also read by Windows PowerShell 5.1.

: "${KZ_ROOT:=/srv/krajozbior}"
: "${KZ_RUN:=/run/krajozbior}"
: "${KZ_PROJECT:=krajozbior}"
KZ_SRC="$KZ_ROOT/src"
KZ_ENV="$KZ_ROOT/.env.production"
# Default path of the variable file; kz_ops replaces it with its own file for each call.
KZ_OPS_ENV="$KZ_RUN/ops.env"
KZ_STATE="$KZ_ROOT/state"
KZ_GATE_DIR="$KZ_ROOT/caddy-gate"
KZ_BACKUPS="$KZ_ROOT/backups"
KZ_IMPORTS="$KZ_ROOT/imports"
KZ_DB_HOST="db:5432"
KZ_DB_NAME="krajozbior"
# Image repositories of the app and ops services and the backup file suffix. The showcase target
# (showcase.sh, rehearsal on the local showcase) sets its own values before this file is read.
: "${KZ_IMAGE_REPOS:=krajozbior-app krajozbior-ops}"
: "${KZ_DUMP_SUFFIX:=dump.age}"

# Never on the server (security-notes.md, section 2; D-E11-8).
KZ_DEMO_FLAGS=(ALLOW_DEMO_SEED DEMO_ACCOUNTS_TEST_ONLY EMAIL_OUTBOX_TEST_ONLY)

# A message that cannot be written (the owner's window is gone) never stops the work.
kz_step() { printf '[krajozbior] %s\n' "$*" || true; }
kz_fail() {
  printf '[krajozbior] BLAD: %s\n' "$*"
  exit 1
}

# Decodes a base64 value from the preamble (empty stays empty).
kz_b64() {
  if [ -n "${1:-}" ]; then printf '%s' "$1" | base64 -d; fi
}

# Random lowercase hex secret (URL-safe, no quoting problems in env files).
kz_secret() { od -An -N"${1:-24}" -tx1 /dev/urandom | tr -d ' \n'; }

# Value of NAME from an env file (last assignment wins), without evaluating the file.
kz_env_get() {
  local file="$1" name="$2"
  [ -f "$file" ] || return 0
  sed -n "s/^[[:space:]]*\(export[[:space:]]\{1,\}\)\{0,1\}${name}=//p" "$file" | tail -n 1
}

# Writes the complete new .env.production next to the old one ($KZ_ENV.part, mode 600):
# kz_env_prepare NAME VALUE [NAME VALUE ...]. Every assignment of a NAME gets its new value, all
# other lines stay byte for byte. Only shell builtins touch the values, so they are never an argument
# of a process. Returns 1 (and leaves no file) when a NAME is not in the file or the write fails; the
# old file is not changed here.
kz_env_prepare() {
  local part="$KZ_ENV.part" line end i
  local -a names=() values=() assignments=()
  while [ "$#" -ge 2 ]; do
    names+=("$1")
    values+=("$2")
    assignments+=("^[[:space:]]*(export[[:space:]]+)?$1=")
    shift 2
  done
  rm -f "$part" || return 1
  for i in "${!names[@]}"; do
    grep -qE "${assignments[$i]}" "$KZ_ENV" && continue
    kz_step "w pliku srodowiska nie ma ${names[$i]}"
    return 1
  done
  if ! (
    umask 077
    while end=$'\n'; IFS= read -r line || { end=""; [ -n "$line" ]; }; do
      for i in "${!names[@]}"; do
        if [[ "$line" =~ ${assignments[$i]} ]]; then
          line="${BASH_REMATCH[0]}${values[$i]}"
          break
        fi
      done
      printf '%s%s' "$line" "$end" || exit 1
    done <"$KZ_ENV" >"$part"
    for i in "${!names[@]}"; do
      [ "$(kz_env_get "$part" "${names[$i]}")" = "${values[$i]}" ] || exit 1
    done
  ) 2>/dev/null; then
    rm -f "$part"
    kz_step "nie udalo sie zapisac nowego pliku srodowiska (pelny dysk?)"
    return 1
  fi
  # Best effort, as for the gate file: a power cut must not leave an empty file after the swap.
  sync "$part" 2>/dev/null || true
}

# One lock for everything that uses or changes the passwords and keys of the server: two of the
# owner's commands, or a command and a timer, never run at the same time. kz_secrets_lock <seconds
# to wait>. The kernel releases it when the script and the programs it started have ended: after a
# killed script a `docker compose` that still works keeps it, and that is what we want.
# -Zamknij, -Otworz, -WylogujWszystkich, -Diagnoza and the nightly backup do not take it: they use
# none of these values, and closing the service must not wait for anything. The backup has its own lock
# (kz_media_lock).
KZ_SECRETS_LOCK="$KZ_RUN/secrets.lock"
KZ_SECRETS_HELD=""
kz_secrets_lock() {
  command -v flock >/dev/null || { kz_step "brak programu flock"; return 1; }
  mkdir -p "$KZ_RUN" || return 1
  { exec 9>>"$KZ_SECRETS_LOCK"; } 2>/dev/null || { kz_step "nie moge otworzyc blokady $KZ_SECRETS_LOCK"; return 1; }
  if ! flock -w "$1" 9; then
    kz_step "$KZ_BUSY"
    return 1
  fi
  KZ_SECRETS_HELD=1
}
# deploy.ps1 looks for this text (exit code 5 alone could come from any program).
KZ_BUSY="inne polecenie jeszcze trwa"

# Prints every demo flag named anywhere in the given files (empty = clean).
kz_find_demo_flags() {
  local flag file
  for flag in "${KZ_DEMO_FLAGS[@]}"; do
    for file in "$@"; do
      if [ -f "$file" ] && grep -q -- "$flag" "$file"; then
        printf '%s\n' "$flag"
        break
      fi
    done
  done
}

# Names of the variables an operator command needs in ops.env (docs/deployment.md,
# "Co ma zawierac plik operatora"; test: tests/lib/config/operator-env.test.ts).
kz_ops_env_vars() {
  case "$1" in
    db:roles) echo "DATABASE_ADMIN_URL KRAJOZBIOR_OWNER_DB_PASSWORD KRAJOZBIOR_APP_DB_PASSWORD KRAJOZBIOR_AUTH_DB_PASSWORD KRAJOZBIOR_OPS_DB_PASSWORD" ;;
    db:migrate) echo "DATABASE_MIGRATION_URL" ;;
    ops:curator) echo "DATABASE_OPS_URL" ;;
    ops:revoke-cards) echo "DATABASE_OPS_URL" ;;
    auth:create-admin) echo "DATABASE_OPS_URL DATABASE_AUTH_URL BETTER_AUTH_SECRET BETTER_AUTH_URL AUTH_CLIENT_IP_HEADER" ;;
    auth:throttle) echo "DATABASE_AUTH_URL BETTER_AUTH_SECRET BETTER_AUTH_URL AUTH_CLIENT_IP_HEADER" ;;
    auth:cleanup-abandoned) echo "DATABASE_AUTH_URL BETTER_AUTH_SECRET BETTER_AUTH_URL AUTH_CLIENT_IP_HEADER" ;;
    # The only command with the mail key: the daily e-mail to the teams (timer krajozbior-report-digest).
    # No session secret and no sign-in settings: it only sends mail and reads the addresses.
    reports:digest) echo "DATABASE_AUTH_URL BETTER_AUTH_URL EMAIL_TRANSPORT BREVO_API_KEY EMAIL_FROM" ;;
    news:import) echo "DATABASE_OPS_URL BETTER_AUTH_URL" ;;
    catalog:import) echo "DATABASE_URL DATABASE_OPS_URL BETTER_AUTH_URL" ;;
    photos:fetch) echo "DATABASE_OPS_URL BETTER_AUTH_URL" ;;
    legal:final) echo "" ;;
    *) return 1 ;;
  esac
}

# Value of one ops.env variable: owner/ops passwords come from the payload (KZ_OWNER_PW,
# KZ_OPS_PW), the superuser URL only during the first deployment (KZ_PG_BOOTSTRAP_PW),
# everything else from .env.production.
kz_ops_env_value() {
  case "$1" in
    KRAJOZBIOR_OWNER_DB_PASSWORD) printf '%s' "${KZ_OWNER_PW:-}" ;;
    KRAJOZBIOR_OPS_DB_PASSWORD) printf '%s' "${KZ_OPS_PW:-}" ;;
    DATABASE_MIGRATION_URL)
      [ -n "${KZ_OWNER_PW:-}" ] && printf 'postgres://krajozbior_owner:%s@%s/%s' "$KZ_OWNER_PW" "$KZ_DB_HOST" "$KZ_DB_NAME" ;;
    DATABASE_OPS_URL)
      [ -n "${KZ_OPS_PW:-}" ] && printf 'postgres://krajozbior_ops:%s@%s/%s' "$KZ_OPS_PW" "$KZ_DB_HOST" "$KZ_DB_NAME" ;;
    DATABASE_ADMIN_URL)
      [ -n "${KZ_PG_BOOTSTRAP_PW:-}" ] && printf 'postgres://postgres:%s@%s/%s' "$KZ_PG_BOOTSTRAP_PW" "$KZ_DB_HOST" "$KZ_DB_NAME" ;;
    *) kz_env_get "$KZ_ENV" "$1" ;;
  esac
  return 0
}

# Writes ops.env with exactly the variables of one command (mode 600, in RAM).
kz_ops_env_write() {
  local command="$1" names name value content=""
  names="$(kz_ops_env_vars "$command")" || kz_fail "nieznane polecenie operatora: $command"
  for name in $names; do
    value="$(kz_ops_env_value "$name")"
    [ -n "$value" ] || kz_fail "brak wartosci $name dla $command"
    content+="$name=$value"$'\n'
  done
  mkdir -p "$KZ_RUN"
  (umask 077 && printf '%s' "$content" >"$KZ_OPS_ENV")
  chmod 600 "$KZ_OPS_ENV"
}

# docker compose of the server project, from the checked-out commit. KZ_TIMEOUT=<seconds> before
# the call limits it (emergency closing: a hung Docker must not stop the script for good).
kz_compose() {
  ${KZ_TIMEOUT:+timeout -k 10 "$KZ_TIMEOUT"} docker compose -p "$KZ_PROJECT" -f "$KZ_SRC/deploy/compose.yaml" "$@" </dev/null
}

# One operator command in the `ops` container with its own ops.env, removed right after.
# Extra `-e NAME` options (values taken from this shell) go before `--`.
kz_ops() {
  local command="$1"
  shift
  local -a run_opts=()
  while [ "$#" -gt 0 ] && [ "$1" != "--" ]; do
    run_opts+=("$1")
    shift
  done
  [ "${1:-}" = "--" ] && shift
  # Own file per call (-Otworz does not take the lock, so two calls may overlap), removed on exit and
  # on a signal. The subshell keeps its traps away from the EXIT trap of the calling script.
  mkdir -p "$KZ_RUN"
  (
    umask 077
    KZ_OPS_ENV="$(mktemp "$KZ_RUN/ops.XXXXXX")"
    pid=""
    trap 'rm -f "$KZ_OPS_ENV"' EXIT
    # `kill` reaches the background subshell running kz_compose; its child (docker) gets TERM
    # first, so a manual interrupt does not leave `docker compose run` going.
    trap '[ -z "$pid" ] || { pkill -TERM -P "$pid" 2>/dev/null || true; kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; }; exit 143' INT TERM
    kz_ops_env_write "$command"
    KRAJOZBIOR_OPS_ENV_FILE="$KZ_OPS_ENV" kz_compose --profile ops run --rm -T "${run_opts[@]}" \
      ops npm run --silent "$command" -- "$@" &
    pid=$!
    status=0
    wait "$pid" || status=$?
    exit "$status"
  )
}

# Refuses to continue when a demo flag is named in .env.production or in the merged config.
# The merged configuration (with the values of .env.production) stays in memory, never in /tmp.
kz_assert_no_demo_flags() {
  local found merged flag
  found="$(kz_find_demo_flags "$KZ_ENV")"
  [ -z "$found" ] || kz_fail "zakazana flaga demo w .env.production: $(echo "$found" | tr '\n' ' ')"
  merged="$(kz_compose --profile ops config 2>/dev/null)" || kz_fail "docker compose config nie dziala"
  found=""
  for flag in "${KZ_DEMO_FLAGS[@]}"; do
    case "$merged" in *"$flag"*) found+="$flag " ;; esac
  done
  merged=""
  [ -z "$found" ] || kz_fail "zakazana flaga demo w konfiguracji Compose: $found"
}

# Checks out exactly one commit of the public repository (no credentials needed).
kz_checkout() {
  local commit="$1"
  [[ "$commit" =~ ^[0-9a-f]{40}$ ]] || kz_fail "nieprawidlowy commit"
  if [ ! -d "$KZ_SRC/.git" ]; then
    git clone --quiet "$KZ_REPO_URL" "$KZ_SRC" 9>&-
  fi
  # Without the lock (fd 9): git may leave its housekeeping working in the background.
  git -C "$KZ_SRC" fetch --quiet origin main 9>&-
  git -C "$KZ_SRC" merge-base --is-ancestor "$commit" origin/main ||
    kz_fail "commit nie jest na origin/main"
  git -C "$KZ_SRC" -c advice.detachedHead=false checkout --quiet --force "$commit"
}

kz_tag_of() { printf '%s' "${1:0:12}"; }

kz_state_get() { [ -f "$KZ_STATE/$1" ] && cat "$KZ_STATE/$1" || true; }
kz_state_set() {
  mkdir -p "$KZ_STATE"
  printf '%s\n' "$2" >"$KZ_STATE/$1"
}

# Waits until the application answers through Caddy (TLS on this host). Prints the code.
kz_http_code() {
  curl -s -o /dev/null -w '%{http_code}' --max-time 10 \
    --resolve "$KZ_SITE_HOST:443:127.0.0.1" "https://$KZ_SITE_HOST$1" || true
}

kz_wait_http() {
  local path="$1" want="$2" tries="${3:-30}" code=""
  for _ in $(seq 1 "$tries"); do
    code="$(kz_http_code "$path")"
    [ "$code" = "$want" ] && return 0
    sleep 5
  done
  kz_step "adres $path odpowiada kodem ${code:-brak} (oczekiwany $want)"
  return 1
}

# Caddy password gate (spec 5.4a): writes gate.caddy with a bcrypt hash of the password. Returns 1
# with a message when it cannot, and the gate from before stays. Every step is checked explicitly:
# -Zamknij calls this in a condition (set -e is off there) and then turns the whole site off.
kz_gate_write() {
  local password="$1" image hash
  image="$(sed -n 's/^[[:space:]]*image:[[:space:]]*\(caddy:[^[:space:]]*\)$/\1/p' "$KZ_SRC/deploy/compose.yaml" | head -n 1)"
  if [ -z "$image" ]; then
    kz_step "brak obrazu Caddy w compose.yaml"
    return 1
  fi
  # The password goes through standard input, never into argv (`ps`, `docker inspect`; review
  # F-K4, S5). Caddy reads one line from a non-terminal stdin and drops the new line (checked
  # with caddy:2: a hash made this way accepts the password in basic_auth).
  hash="$(printf '%s\n' "$password" |
    ${KZ_TIMEOUT:+timeout -k 10 "$KZ_TIMEOUT"} docker run --rm -i "$image" caddy hash-password)" || hash=""
  if ! [[ "$hash" =~ ^\$2[aby]\$ ]]; then
    kz_step "nie udalo sie przygotowac hasla Caddy"
    return 1
  fi
  # Through a temporary file (Caddy reads only *.caddy), flushed to the disk before the swap: a
  # write cut short by a full disk or a power cut must not leave an empty or broken gate. The
  # flush itself is best effort; a failed write is caught before it.
  if ! { mkdir -p "$KZ_GATE_DIR" && kz_gate_content "$hash" >"$KZ_GATE_DIR/gate.tmp" &&
    { sync "$KZ_GATE_DIR/gate.tmp" 2>/dev/null || true; } &&
    mv -f "$KZ_GATE_DIR/gate.tmp" "$KZ_GATE_DIR/gate.caddy"; }; then
    rm -f "$KZ_GATE_DIR/gate.tmp"
    kz_step "nie udalo sie zapisac bramki hasla"
    return 1
  fi
}

# The only thing without the password is the health check: reading (GET, HEAD) of exactly this
# address, as the client wrote it. `path` would compare a simplified address, not the one that
# Caddy passes on.
kz_gate_content() {
  printf '@krajozbior_gate not {\n\tmethod GET HEAD\n\tvars {http.request.orig_uri} /api/health\n}\n'
  printf 'basic_auth @krajozbior_gate {\n'
  printf '\tkrajozbior %s\n' "$1"
  printf '}\n'
}

# Signal to healthchecks.io (E11-Q6 A): kz_ping <URL variable> [fail [text]]. No URL = no signal.
# The text (counts and our own names only, never personal data) is shown next to the signal.
kz_ping() {
  local url
  url="$(kz_env_get "$KZ_ROOT/healthchecks.env" "$1")"
  [ -n "$url" ] || return 0
  [ "${2:-}" = "fail" ] && url="$url/fail"
  curl -fsS -m 10 --retry 3 -o /dev/null ${3:+--data-raw "$3"} "$url" || true
}

# Is there an address for this signal? The photo backup has its own (HC_PHOTOS_URL): healthchecks.io
# sends an e-mail only when the state changes, so in a common check a lasting failure of the photos
# would hide a failure of the database. Without the address the photos use the common checks.
kz_has_ping() { [ -n "$(kz_env_get "$KZ_ROOT/healthchecks.env" "$1")" ]; }

# Smallest encrypted dump accepted as a real backup. The schema alone (tables, policies,
# functions) gives a custom-format dump of tens of kilobytes; an age header of a failed dump
# is about 200 bytes.
: "${KZ_MIN_DUMP_BYTES:=2048}"

# Encrypted dump of the database (D-E11-6): pg_dump as the superuser over the local socket in
# the db container, straight into age with a public key. Returns 1 (and leaves no file) when any
# step fails. Every step is checked explicitly: callers use `if kz_backup ...`, and bash switches
# `set -e` off for the whole function in a condition (review F-K4, B4).
kz_dump_encrypted() {
  local recipient_file="$1" target="$2" size
  rm -f "$target.part"
  if ! (set -o pipefail && umask 077 && kz_compose exec -T -u postgres db pg_dump -Fc -d "$KZ_DB_NAME" |
    age -R "$recipient_file" -o "$target.part"); then
    rm -f "$target.part"
    kz_step "zrzut bazy nieudany"
    return 1
  fi
  size="$(wc -c <"$target.part" | tr -dc '0-9')"
  if [ "${size:-0}" -lt "$KZ_MIN_DUMP_BYTES" ]; then
    rm -f "$target.part"
    kz_step "zrzut bazy podejrzanie maly (${size:-0} B); kopii nie zapisano"
    return 1
  fi
  mv "$target.part" "$target" || { rm -f "$target.part"; return 1; }
}

# Age limit of both kinds of backups, in hours (28 days and 18 hours). No copy may be older than 30
# days (privacy policy pt 9), but the next cleaning may be a whole day away: it runs before and after
# every dump and every archive of photos, and only the nightly ones are certain. So it deletes what
# would pass 30 days before the next night: 720 hours - 24 (a day) - 6 (a late or long next backup).
# Nightly copies go at the age of 29 days; 4 weekly dumps or chains still fit. The only exception is
# the last good copy of each kind: the newest dump, and of the photo archives the newest chain and the
# last good one (kz_media_good_chain). It stays until the next good one.
: "${KZ_BACKUP_MAX_HOURS:=690}"

# Runs before every dump, so the age limit holds also when the dump then fails. Deletes unfinished
# dumps of killed scripts (a day is much longer than a dump of a backup that is still running) and
# dumps older than KZ_BACKUP_MAX_HOURS, but never the newest dump: it may be the last good one. Only a
# name given by kz_backup counts as the newest; files named by hand just get old.
# Archives of photos have other names and their own rotation (kz_media_rotate). An error gives only a
# message, because it must not stop the new backup.
kz_clean_old_dumps() {
  local newest status=0
  [ -d "$KZ_BACKUPS" ] || return 0
  find "$KZ_BACKUPS" -maxdepth 1 -type f -name "krajozbior-*.$KZ_DUMP_SUFFIX.part" -mmin +1440 -delete || status=1
  newest="$(kz_list_backups | sed -n 1p)" || { newest=""; status=1; }
  # Without the name of the newest dump nothing is deleted.
  if [ -n "$newest" ]; then
    find "$KZ_BACKUPS" -maxdepth 1 -type f -name "krajozbior-*.$KZ_DUMP_SUFFIX" \
      ! -samefile "$newest" -mmin +"$((KZ_BACKUP_MAX_HOURS * 60))" -delete || status=1
  fi
  [ "$status" = 0 ] || kz_step "UWAGA: nie udalo sie usunac starych kopii bazy"
}

# Real backup: kind = daily | weekly | predeploy. Rotation: 7 daily, 4 weekly, 5 predeploy,
# nothing older than KZ_BACKUP_MAX_HOURS (`-mmin`, because `-mtime` drops the part of a day). Returns
# 1 on failure (no exit: backup.sh must still send the failure signal), also when the dump was saved
# but old ones were not deleted; KZ_BACKUP_PROBLEM says which of the two. The numbers of copies are
# counted only after a good dump. The age is checked again then, because the dump that was the newest
# one before may go now.
KZ_BACKUP_PROBLEM=""
kz_backup() {
  local kind="$1" file old_left=0
  KZ_BACKUP_PROBLEM="nieudana"
  kz_clean_old_dumps
  if [ ! -s "$KZ_ROOT/backup.pub" ]; then
    kz_step "brak klucza publicznego kopii"
    return 1
  fi
  mkdir -p "$KZ_BACKUPS" || return 1
  file="$KZ_BACKUPS/krajozbior-$(date -u +%Y%m%d-%H%M%S)-$kind.$KZ_DUMP_SUFFIX"
  kz_dump_encrypted "$KZ_ROOT/backup.pub" "$file" || return 1
  kz_step "kopia zapisana: $(basename "$file") ($(du -h "$file" | cut -f1))"
  kz_rotate daily 7 || old_left=1
  kz_rotate weekly 4 || old_left=1
  kz_rotate predeploy 5 || old_left=1
  find "$KZ_BACKUPS" -maxdepth 1 -name "krajozbior-*.$KZ_DUMP_SUFFIX" \
    -mmin +"$((KZ_BACKUP_MAX_HOURS * 60))" -delete || old_left=1
  if [ "$old_left" = 1 ]; then
    KZ_BACKUP_PROBLEM="zapisana, ale nie udalo sie usunac starych kopii"
    kz_step "ALARM: kopia bazy $KZ_BACKUP_PROBLEM"
    return 1
  fi
  KZ_BACKUP_PROBLEM=""
}

# Backups of one kind (or of all kinds), newest first. The name carries the UTC time
# (YYYYMMDD-HHMMSS), so the name order is the time order; that is true only for names given by
# kz_backup, so a file named by hand is not on the list. No files = no output and status 0 (review
# F-K4, B3: `ls` on a missing glob ended the deployment under pipefail).
kz_list_backups() {
  [ -d "$KZ_BACKUPS" ] || return 0
  find "$KZ_BACKUPS" -maxdepth 1 -regextype posix-extended -type f \
    -regex ".*/krajozbior-[0-9]{8}-[0-9]{6}-(${1:-daily|weekly|predeploy})\.${KZ_DUMP_SUFFIX//./\\.}" \
    2>/dev/null | sort -r
}

kz_rotate() {
  local kind="$1" keep="$2" old
  kz_list_backups "$kind" | tail -n +"$((keep + 1))" |
    while IFS= read -r old; do rm -f "$old"; done
}

kz_postgres_image() {
  sed -n 's/^[[:space:]]*image:[[:space:]]*\(postgres:[^[:space:]]*\)$/\1/p' "$KZ_SRC/deploy/compose.yaml" | head -n 1
}

# Only the numbers of the check and the first line of an error, never the data: PostgreSQL quotes a
# row it refuses in DETAIL and CONTEXT (also over several lines) and a wrong value after a colon.
# Everything unknown is dropped. The output goes to the journal and to the owner's report.
kz_without_rows() {
  { grep -E '^((pg_restore|psql|age|docker|Error response from daemon|Error|ERROR|FATAL): |(tabele|migracje|kolekcje|miejsca|konta)=[0-9]+$)' |
    sed -E 's/: ".*$/: "..."/' | cut -c1-300; } || true
}

# One step of the check: its output without the data and, when it fails, its name.
kz_restore_step() {
  local step="$1" out status=0
  shift
  out="$("$@" 2>&1 </dev/null)" || status=$?
  [ -z "$out" ] || printf '%s\n' "$out" | kz_without_rows
  [ "$status" = "0" ] || kz_step "sprawdzenie kopii zatrzymalo sie na kroku: $step"
  return "$status"
}

# Own pipefail: a key that stops fitting half-way must never look like a success.
kz_restore_load() (
  set -o pipefail
  age -d -i "$2" "$3" | docker exec -i "$1" pg_restore --exit-on-error -U postgres -d "$KZ_DB_NAME"
)

# Restores an encrypted dump into a throw-away postgres container without network and prints
# only counts (tables, migrations, rows of the main tables); no personal data.
# The decrypted data stays in memory only: the data folder is a tmpfs (in place of the anonymous
# volume of the image, which `docker rm` would leave on the disk), the log of the container is off,
# and `timeout` ends the container also when this script is killed. The memory limit protects the
# working service, and no core file is written.
# Called in `if` conditions (set -e is off there), so every failure returns explicitly. The whole
# way runs on a real database in tests/integration/ops-restore-check.test.ts.
kz_restore_check() {
  local dump="$1" identity="$2" name="krajozbior-restore-check-$$" image status=0 ready=0
  image="$(kz_postgres_image)"
  if [ -z "$image" ]; then
    kz_step "brak obrazu postgres w compose.yaml"
    return 1
  fi
  # The folder is the one PostgreSQL 17 images declare as a volume (18 moved it).
  if ! docker run -d --rm --name "$name" --network none --log-driver none \
    --memory 3g --memory-swap 3g --ulimit core=0 \
    --tmpfs /var/lib/postgresql/data:rw,size=2g -e POSTGRES_PASSWORD="$(kz_secret)" \
    --entrypoint timeout "$image" -k 10 1800 docker-entrypoint.sh postgres >/dev/null </dev/null; then
    kz_step "nie udalo sie uruchomic kontenera do odtworzenia"
    return 1
  fi
  # Two answers in a row: the image answers once during initdb, right before its own restart.
  for _ in $(seq 1 45); do
    if docker exec "$name" pg_isready -q -U postgres </dev/null 2>/dev/null; then
      ready=$((ready + 1))
      [ "$ready" -ge 2 ] && break
    else
      ready=0
    fi
    sleep 2
  done
  # Two `-c`: statements of one `-c` share a transaction, and CREATE DATABASE refuses to run in one.
  # The last step refuses a backup without accounts: the service always has at least one.
  kz_restore_step "przygotowanie pustej bazy" \
    docker exec "$name" psql -q -v ON_ERROR_STOP=1 -U postgres \
    -c "create role krajozbior_owner; create role krajozbior_app; create role krajozbior_auth; create role krajozbior_ops;" \
    -c "create database $KZ_DB_NAME owner krajozbior_owner" &&
    kz_restore_step "odszyfrowanie i wczytanie kopii" kz_restore_load "$name" "$identity" "$dump" &&
    kz_restore_step "odczyt wczytanych danych" \
      docker exec "$name" psql -qAt -v ON_ERROR_STOP=1 -U postgres -d "$KZ_DB_NAME" -c \
      "select 'tabele=' || count(*) from information_schema.tables where table_schema in ('public','auth');
       select 'migracje=' || count(*) from mikro_orm_migrations;
       select 'kolekcje=' || count(*) from collections;
       select 'miejsca=' || count(*) from places;
       select 'konta=' || count(*) from auth.users;" \
      -c "do \$check\$ begin if not exists (select from mikro_orm_migrations) or not exists (select from auth.users) then raise exception 'kopia nie ma migracji albo kont'; end if; end \$check\$" ||
    status=$?
  docker rm -f -v "$name" >/dev/null 2>&1 || true
  return "$status"
}

kz_write_healthchecks_env() {
  local content=""
  [ -n "${KZ_HC_BACKUP:-}" ] && content+="HC_BACKUP_URL=$KZ_HC_BACKUP"$'\n'
  [ -n "${KZ_HC_RESTORE:-}" ] && content+="HC_RESTORE_URL=$KZ_HC_RESTORE"$'\n'
  [ -n "${KZ_HC_HEALTH:-}" ] && content+="HC_HEALTH_URL=$KZ_HC_HEALTH"$'\n'
  [ -n "${KZ_HC_ERRORS:-}" ] && content+="HC_ERRORS_URL=$KZ_HC_ERRORS"$'\n'
  [ -n "${KZ_HC_PHOTOS:-}" ] && content+="HC_PHOTOS_URL=$KZ_HC_PHOTOS"$'\n'
  [ -n "$content" ] || return 0
  (umask 077 && printf '%s' "$content" >"$KZ_ROOT/healthchecks.env")
}

# --- media archive (E4-0b2, spec 5.11.6) -----------------------------------------------------
# Nightly archive of the photo volume on the same disk: a chain is one full archive plus the
# incremental archives after it (tar --listed-incremental, encrypted with age like the dumps).
# Names: krajozbior-media-<UTC YYYYMMDD-HHMMSS>-full.tar.age and ...-incr.tar.age. The suffix
# .tar.age does not match the dump patterns, so the dump rotation and the "no backup for 26
# hours" alarm still count database dumps only.
# The one-off container of the app image (no network, user node) reads the media volume read-only
# and keeps the incremental state (media.snar) in its own volume. Volume names can be overridden
# (the rehearsal target uses its own). Paths inside the container are the ones of the image.
: "${KZ_MEDIA_VOLUME:=krajozbior-media}"
: "${KZ_MEDIA_STATE_VOLUME:=krajozbior-media-backup-state}"
: "${KZ_MEDIA_KEEP_CHAINS:=4}"
# Longest work of one container, in seconds.
: "${KZ_MEDIA_TIMEOUT:=7200}"
KZ_MEDIA_DIR="/var/lib/krajozbior/media"
KZ_MEDIA_STATE_DIR="/var/lib/krajozbior/backup-state"
KZ_MEDIA_RESTORED_DIR="/var/lib/krajozbior/media-restored"
KZ_MEDIA_SNAR="$KZ_MEDIA_STATE_DIR/media.snar"
# Smallest encrypted archive accepted: it only catches an empty stream (an age header alone is about
# 200 bytes). The archive of an empty volume has 10 KB; kz_media_archive counts the files instead.
: "${KZ_MIN_MEDIA_BYTES:=300}"
# How many photo files may be gone since the last good copy (the owner's decision, D-86 pt 5). A copy is
# not a good one when at least KZ_MEDIA_LOSS_PERCENT percent AND at least KZ_MEDIA_LOSS_FILES files are
# gone (a few of a small collection are no alarm), or at least KZ_MEDIA_LOSS_BIG_PERCENT percent,
# however few files that is. The owner's limit is 20 photos, but the script counts files: a photo of an
# explorer has 2 of them, a photo from Commons 3 (main, w400, og). So 20 photos are at least 40 files,
# and photos from Commons raise the alarm a little earlier, from 14 of them. The code has these numbers
# only here, and the message takes them from here.
: "${KZ_MEDIA_LOSS_PERCENT:=20}"
: "${KZ_MEDIA_LOSS_FILES:=40}"
: "${KZ_MEDIA_LOSS_BIG_PERCENT:=50}"
# Every one-off container: no network, no log, no privileges, only its volumes can be written, and
# never an image from a public registry.
KZ_MEDIA_LIMITS=(--rm --network none --log-driver none -u node --read-only --cap-drop ALL
  --security-opt no-new-privileges --memory 512m --pull never)

kz_media_image() { printf '%s:%s' "${KZ_IMAGE_REPOS%% *}" "$(kz_state_get current-tag)"; }

kz_media_volume_exists() {
  docker volume inspect "$KZ_MEDIA_VOLUME" >/dev/null 2>&1 </dev/null
}

# The volume was seen here before (kz_media_mark), so its absence is a loss, not a fresh server.
kz_media_volume_known() { [ -f "$KZ_STATE/media-volume-since" ]; }

# First deployment or backup that sees the volume writes the marker; the health report raises
# the "no archive" alarm only a day later. Never overwritten, never fails.
kz_media_mark() {
  if kz_media_volume_exists && [ ! -f "$KZ_STATE/media-volume-since" ]; then
    kz_state_set media-volume-since "$(date -u +%FT%TZ)" || true
  fi
  return 0
}

# One action in a one-off container of the current app image. MSYS2_ARG_CONV_EXCL keeps Git Bash
# on Windows from rewriting the container paths (lessons: docker -v and MSYS).
#   state   exit 0 when the incremental state file exists
#   reset   removes the state file (next archive is a full one)
#   full    deletes the state file and writes a full tar to stdout
#   incr    writes an incremental tar to stdout
#   stream  plain tar of the whole volume to stdout (restore test, no state)
#   count   number of files in the volume
#   size    size of the volume in bytes
# The log of the container is off: the default log driver would write the whole stream, not
# encrypted, to the Docker directory. `timeout` ends a stuck archive also when this script is
# killed; without it a stuck one would keep the timer busy and stop the next database backups.
# tar ends with 1 only when a file changed, shrank or disappeared while it was read (an upload at
# night). That archive is good: the file has a newer time than the saved state, so the next archive
# has it again. Everything above 1 is an error (kz_media_archive tries once more after 2). No file
# names in the journal for the cases with 1.
# The folder tmp/ (files of an upload in progress, not processed yet) is left out everywhere: in the
# archives, in the size and in the count.
kz_media_sh() {
  MSYS2_ARG_CONV_EXCL='*' docker run "${KZ_MEDIA_LIMITS[@]}" \
    -v "$KZ_MEDIA_VOLUME:$KZ_MEDIA_DIR:ro" -v "$KZ_MEDIA_STATE_VOLUME:$KZ_MEDIA_STATE_DIR" \
    --entrypoint timeout "$(kz_media_image)" -k 10 "$KZ_MEDIA_TIMEOUT" sh -c '
      pack() {
        status=0
        tar --warning=no-file-changed --warning=no-file-removed --warning=no-file-shrank \
          --anchored --exclude=./tmp "$@" -cf - . || status=$?
        [ "$status" = 1 ] || return "$status"
        echo "[krajozbior] plik zdjecia zmienil sie w trakcie odczytu (to nie blad)" >&2
      }
      case "$1" in
        state) [ -f "$2" ] ;;
        reset) rm -f "$2" ;;
        full) rm -f "$2"; pack --no-check-device --listed-incremental="$2" -C "$3" ;;
        incr) pack --no-check-device --listed-incremental="$2" -C "$3" ;;
        stream) pack -C "$3" ;;
        count) find "$3" -path "$3/tmp" -prune -o -type f -print | wc -l ;;
        size) cd "$3" && du -sb --exclude=./tmp . | cut -f1 ;;
        *) exit 2 ;;
      esac' sh "$1" "$KZ_MEDIA_SNAR" "$KZ_MEDIA_DIR" </dev/null
}

# Media archives, oldest first (the name carries the UTC time). Only names given by kz_media_archive:
# a file named by hand must not look like the newest chain or a part of it.
KZ_MEDIA_NAMES='.*/krajozbior-media-[0-9]{8}-[0-9]{6}-(full|incr)\.tar\.age'
kz_list_media_archives() {
  [ -d "$KZ_BACKUPS" ] || return 0
  find "$KZ_BACKUPS" -maxdepth 1 -regextype posix-extended -type f -regex "$KZ_MEDIA_NAMES" 2>/dev/null | sort
}

# Timestamp (YYYYMMDD-HHMMSS) of an archive file name.
kz_media_stamp() {
  local name
  name="$(basename "$1")"
  name="${name#krajozbior-media-}"
  printf '%s' "${name:0:15}"
}

# Newest chain: the newest full archive and the incremental ones after it, oldest first. With a
# file name: the chain that ends at this archive.
kz_media_latest_chain() {
  local file chain=""
  while IFS= read -r file; do
    case "$file" in
      *-full.tar.age) chain="$file" ;;
      *) [ -z "$chain" ] || chain+=$'\n'"$file" ;;
    esac
    [ "$(basename "$file")" != "${1:-}" ] || break
  done < <(kz_list_media_archives)
  [ -z "$chain" ] || printf '%s\n' "$chain"
}

# Is the archive (by the time in its name) older than KZ_BACKUP_MAX_HOURS?
kz_media_too_old() {
  local cutoff
  cutoff="$(date -u -d "-$KZ_BACKUP_MAX_HOURS hours" +%Y%m%d-%H%M%S)" || return 1
  [[ "$(kz_media_stamp "$1")" < "$cutoff" ]]
}

# One lock for the nightly backup and the confirmation of a loss (kz_mode_potwierdz_ubytek), which
# change the same files in state/. kz_media_lock <seconds to wait>: 0 = taken (also when this script
# has it already), 1 = somebody else has it, 2 = there is no way to lock. Released like
# kz_secrets_lock: when the script and the programs it started have ended.
KZ_MEDIA_LOCKED=""
kz_media_lock() {
  local status=0
  [ -z "$KZ_MEDIA_LOCKED" ] || return 0
  command -v flock >/dev/null || return 2
  mkdir -p "$KZ_RUN" || return 2
  { exec 8>>"$KZ_RUN/media.lock"; } 2>/dev/null || return 2
  flock -w "$1" 8 || status=$?
  case "$status" in
    0) KZ_MEDIA_LOCKED=1 ;;
    1) return 1 ;;
    *) return 2 ;;
  esac
}

# Through a second file, so a failed write leaves the old value: kz_media_state_set <name> <value>.
kz_media_state_set() {
  kz_state_set "$1.new" "$2" && mv -f "$KZ_STATE/$1.new" "$KZ_STATE/$1"
}

# Number of files that the next copy is compared with: the largest one since the last good full
# archive, that one included. Only a copy without a warning moves it (kz_media_archive), or the owner
# (kz_mode_potwierdz_ubytek), so a loss raises the alarm every night, and small losses between two
# full archives add up. One exception: after a loss during the archive it goes up to the number counted
# just before that archive. Empty when the file is missing or damaged.
kz_media_reference() {
  local count
  count="$(kz_state_get media-file-count)"
  [[ ! "$count" =~ ^(0|[1-9][0-9]{0,8})$ ]] || printf '%s' "$count"
}

# Is the fall from $1 to $2 files a loss (KZ_MEDIA_LOSS_*)? Prints the limit that it reached, in
# percent, for the message; returns 1 when it is no loss.
kz_media_loss() {
  local gone=$(($1 - $2))
  [ "$gone" -gt 0 ] || return 1
  if [ "$((gone * 100))" -ge "$(($1 * KZ_MEDIA_LOSS_BIG_PERCENT))" ]; then
    printf '%s' "$KZ_MEDIA_LOSS_BIG_PERCENT"
  elif [ "$gone" -ge "$KZ_MEDIA_LOSS_FILES" ] && [ "$((gone * 100))" -ge "$(($1 * KZ_MEDIA_LOSS_PERCENT))" ]; then
    printf '%s' "$KZ_MEDIA_LOSS_PERCENT"
  else
    return 1
  fi
}

# The last good chain: the name of its full archive, the last one saved without a warning (no photos,
# too many of them gone, not counted or not compared). Only the next such full archive takes the marker
# over. Empty when there is no marker or its file is gone.
kz_media_good_chain() {
  local good
  good="$(kz_state_get media-good-chain)"
  case "$good" in
    *-full.tar.age) [ ! -f "$KZ_BACKUPS/$good" ] || printf '%s' "$good" ;;
  esac
}

kz_media_set_good_chain() {
  ! kz_media_state_set media-good-chain "$1" || return 0
  kz_step "nie udalo sie zapisac, ktore archiwum zdjec jest ostatnia dobra kopia; starych nie usunieto"
  return 1
}

# Rotation removes whole chains: at most KZ_MEDIA_KEEP_CHAINS chains, and a chain whose full
# archive is older than KZ_BACKUP_MAX_HOURS disappears completely (privacy policy pt 9). Two chains
# always stay, however old and also over the number: the newest one and the last good one. Without a
# marker the newest chain gets it: the rotation runs before every archive, so a new archive with a
# warning cannot push out the chain that was there before it.
# A new chain exists only when its full archive is complete (until then it is a .part file), so the old
# one goes after that. A chain is deleted from its newest archive to the full one and stops at a file
# that cannot be deleted: what is left has no gap, and no incremental archive joins the older chain.
# Incremental archives without a full archive before them are useless and removed. A file that cannot
# be deleted does not stop the other chains, but the result is 1.
kz_media_rotate() {
  local file archives chain_file chain_count index good current="" status=0
  local -a chains=() fulls=()
  # Unfinished files of interrupted archives (a day is much longer than one archive can take) and
  # files named by hand, which are not on the list below, so their age is the time of the last write.
  if [ -d "$KZ_BACKUPS" ]; then
    find "$KZ_BACKUPS" -maxdepth 1 -type f -name 'krajozbior-media-*.tar.age.part' -mmin +1440 -delete || status=1
    find "$KZ_BACKUPS" -maxdepth 1 -regextype posix-extended -type f -name 'krajozbior-media-*.tar.age' \
      ! -regex "$KZ_MEDIA_NAMES" -mmin +"$((KZ_BACKUP_MAX_HOURS * 60))" -delete || status=1
  fi
  # From a list that is not complete a good chain could look like one without its full archive.
  if ! archives="$(kz_list_media_archives)"; then
    kz_step "nie udalo sie odczytac listy archiwow zdjec; zadnego nie usunieto"
    return 1
  fi
  while IFS= read -r file; do
    case "$file" in
      "") ;;
      *-full.tar.age)
        if [ -n "$current" ]; then chains+=("$current"); fi
        current="$file"
        fulls+=("$file")
        ;;
      *)
        if [ -n "$current" ]; then current+=$'\n'"$file"; else rm -f "$file" || status=1; fi
        ;;
    esac
  done <<<"$archives"
  if [ -n "$current" ]; then chains+=("$current"); fi
  chain_count="${#chains[@]}"
  good="$(kz_media_good_chain)"
  if [ -z "$good" ] && [ "$chain_count" -gt 0 ]; then
    good="$(basename "${fulls[$((chain_count - 1))]}")"
    kz_media_set_good_chain "$good" || return 1
  fi
  for index in "${!chains[@]}"; do
    [ "$index" -lt "$((chain_count - 1))" ] || break
    [ "$(basename "${fulls[$index]}")" != "$good" ] || continue
    if [ "$index" -lt "$((chain_count - KZ_MEDIA_KEEP_CHAINS))" ] || kz_media_too_old "${fulls[$index]}"; then
      while IFS= read -r chain_file; do
        rm -f "$chain_file" || { status=1; break; }
      done < <(tac <<<"${chains[$index]}")
    fi
  done
  [ "$status" = 0 ] || kz_step "nie udalo sie usunac starego archiwum zdjec"
  return "$status"
}

# Any archive failure: the incremental state and the chain marker go, so the next night starts a
# new chain. The marker is on the host and does not depend on Docker.
kz_media_fail() {
  rm -f "$KZ_STATE/media-chain-head"
  kz_media_sh reset || true
}

# Free bytes on the file system of a directory (overridable in tests); empty when unknown.
kz_free_bytes() {
  df -B1 --output=avail "$1" 2>/dev/null | tail -n 1 | tr -dc '0-9'
}

# The same for the size of the whole file system.
kz_disk_bytes() {
  df -B1 --output=size "$1" 2>/dev/null | tail -n 1 | tr -dc '0-9'
}

# Room for `size` more bytes (and a fifth more) with 15% of the disk left: the database lives on the
# same disk and stops without space. kz_media_space_ok <directory> <size>.
kz_media_space_ok() {
  local free total need
  free="$(kz_free_bytes "$1")"
  total="$(kz_disk_bytes "$1")"
  need=$(($2 + $2 / 5 + ${total:-0} / 100 * 15))
  if [ -z "$free" ] || [ -z "$total" ] || [ "$free" -lt "$need" ]; then
    kz_step "ALARM: za malo miejsca na pliki zdjec (wolne=${free:-?} B, potrzeba=$need B razem z rezerwa dla bazy)"
    return 1
  fi
}

# Archive of the media volume after a good database dump. kind = daily | weekly: weekly asks for
# a full archive (Sunday); a full one is also made when there is no state file, no full archive
# on disk, no matching media-chain-head marker or when the newest chain is over the age limit.
# Before every archive the free space is checked: an incremental one can be as big as a full one, and
# the limit is the same, so the alarm comes back every night until there is space. A volume that never
# was = skipped (status 0), one that is gone = an error. A failed archive removes the state file, so
# the next night starts a new chain (no gap in a chain). Returns 1 when something needs a look
# (backup.sh signals it with KZ_MEDIA_PROBLEM; the dump stays), also when the archive was saved but
# old ones were not deleted or files are missing.
KZ_MEDIA_PROBLEM=""
kz_media_archive() {
  local kind="${1:-daily}" mode=incr file head first size files after before most attempt code old_left=0
  local locked=0 marked=1 loss chain
  KZ_MEDIA_PROBLEM="nieudana"
  # Longer than the confirmation of a loss can take. Without any lock the backup goes on.
  kz_media_lock 600 || locked=$?
  case "$locked" in
    1)
      KZ_MEDIA_PROBLEM="nieudana, trwa inna kopia zdjec albo potwierdzenie ubytku"
      kz_step "ALARM: kopia zdjec $KZ_MEDIA_PROBLEM"
      return 1 ;;
    2) kz_step "blokada kopii zdjec niedostepna; kopia idzie dalej bez niej" ;;
  esac
  # Rotation first, also when the archive below fails or is skipped night after night: only the newest
  # and the last good chain may outlive the age limit (privacy policy pt 9). After a saved archive it
  # runs again, but not when the first one failed: without a marker it would then give it to the new
  # archive, also to one with a warning.
  kz_media_rotate || old_left=1
  if ! kz_media_volume_exists; then
    if kz_media_volume_known; then
      KZ_MEDIA_PROBLEM="nieudana, wolumen zdjec zniknal"
      kz_step "ALARM: wolumen zdjec zniknal; archiwum zdjec nieudane"
      return 1
    fi
    kz_step "brak wolumenu zdjec; archiwum zdjec pominiete"
    KZ_MEDIA_PROBLEM="nie udalo sie usunac starych archiwow"
    return "$old_left"
  fi
  kz_media_mark
  if [ ! -s "$KZ_ROOT/backup.pub" ]; then
    kz_step "brak klucza publicznego kopii; archiwum zdjec nieudane"
    return 1
  fi
  if [ -z "$(kz_state_get current-tag)" ]; then
    kz_step "brak zapisanej wersji obrazu; archiwum zdjec nieudane"
    return 1
  fi
  mkdir -p "$KZ_BACKUPS" || return 1
  [ "$kind" = "weekly" ] && mode=full
  # The state file is tied to the newest full archive by the host marker media-chain-head: no
  # marker, or one that names another file, means the state does not belong to the chain on disk.
  # Not `| head -n 1`: it can end before the chain is written out, and with pipefail the broken pipe
  # (141) would look like a failed archive.
  chain="$(kz_media_latest_chain)"
  first="${chain%%$'\n'*}"
  head="$(kz_state_get media-chain-head)"
  [ -n "$first" ] || mode=full
  [ -n "$head" ] && [ "$head" = "$(basename "${first:-none}")" ] || mode=full
  # The rotation leaves the newest chain also when it is too old. It must not grow then: only a new
  # full archive lets it go.
  if [ -n "$first" ] && kz_media_too_old "$first"; then mode=full; fi
  # The failed rotation may have left no marker, and the next night would give it to the archive made
  # below. The chain that was there before it is the good one.
  if [ "$old_left" = 1 ] && [ -n "$first" ] && [ -z "$(kz_media_good_chain)" ]; then
    kz_media_set_good_chain "$(basename "$first")" || true
  fi
  kz_media_sh state || mode=full
  size="$(kz_media_sh size | tr -dc '0-9')"
  # In both cases below a full archive that was due stays due: the next night does not go back to the
  # old chain.
  if [ -z "$size" ]; then
    kz_step "archiwum zdjec nieudane (nie da sie odczytac rozmiaru wolumenu)"
    [ "$mode" != "full" ] || rm -f "$KZ_STATE/media-chain-head"
    return 1
  fi
  if ! kz_media_space_ok "$KZ_BACKUPS" "$size"; then
    KZ_MEDIA_PROBLEM="pominieta, za malo miejsca na dysku"
    kz_step "archiwum zdjec pominiete, kopia bazy bez zmian"
    [ "$mode" != "full" ] || rm -f "$KZ_STATE/media-chain-head"
    return 1
  fi
  files="$(kz_media_sh count | tr -dc '0-9')"
  before="$(kz_media_reference)"
  # No archive yet, so there is nothing to compare with and nothing to lose: a new server starts from
  # zero, also when its volume is still empty. With archives on the disk a missing number is an alarm
  # (below).
  if [ -z "$before" ] && [ -z "$first" ] && [ "$old_left" = 0 ] && kz_media_state_set media-file-count 0; then
    before=0
  fi
  # No marker while the archive is being made: tar moves the state file on before the archive has
  # its final name, so an interrupted run (a restart of the server) must be followed by a full one.
  rm -f "$KZ_STATE/media-chain-head" || return 1
  for attempt in 1 2; do
    file="$KZ_BACKUPS/krajozbior-media-$(date -u +%Y%m%d-%H%M%S)-$mode.tar.age"
    rm -f "$file.part"
    code=0
    (set -o pipefail && umask 077 && kz_media_sh "$mode" | age -R "$KZ_ROOT/backup.pub" -o "$file.part") || code=$?
    [ "$code" = 2 ] && [ "$attempt" = 1 ] || break
    # tar ends with 2 also when a whole directory (a deleted photo) disappears at the start, so one
    # more attempt; a full one, because the first may have moved the state file on.
    rm -f "$file.part"
    mode=full
    kz_step "odczyt zdjec przerwany; jedna ponowna proba (pelne archiwum)"
  done
  if [ "$code" != 0 ]; then
    rm -f "$file.part"
    kz_media_fail
    kz_step "archiwum zdjec nieudane (nastepne bedzie pelne)"
    return 1
  fi
  if [ "$(wc -c <"$file.part" | tr -dc '0-9')" -lt "$KZ_MIN_MEDIA_BYTES" ]; then
    rm -f "$file.part"
    kz_media_fail
    kz_step "archiwum zdjec podejrzanie male; nie zapisano (nastepne bedzie pelne)"
    return 1
  fi
  # Counted again: files that disappeared while the archive was being made may be missing from it, so
  # the smaller number counts. A photo added in the meantime changes nothing. Without the second number
  # the archive is not a good one. Before the final name, so an interruption here is followed by a full
  # archive too.
  after="$(kz_media_sh count | tr -dc '0-9')"
  # Compared with the larger of two numbers, the last good one and the one from before the archive:
  # photos added since the last copy and lost during this one are a loss too.
  most="$before"
  if [ -n "$before" ] && [ -n "$files" ] && [ "$files" -gt "$before" ]; then most="$files"; fi
  if [ -z "$after" ] || { [ -n "$files" ] && [ "$after" -lt "$files" ]; }; then files="$after"; fi
  if ! mv "$file.part" "$file"; then
    rm -f "$file.part"
    kz_media_fail
    return 1
  fi
  [ "$mode" != "full" ] || head="$(basename "$file")"
  kz_state_set media-chain-head "$head" || { kz_media_fail; return 1; }
  kz_step "archiwum zdjec zapisane: $(basename "$file") ($(du -h "$file" | cut -f1))"
  # Fewer photos than expected do not stop the archive, they only raise the alarm, and the last good
  # chain stays: this archive does not count as the next good one, and the number to compare with does
  # not go down, so the alarm comes back every night. No numbers of photos in the message.
  # The marker goes before the rotation, which may delete the previous good chain only when this one
  # has it. When the marker or the number cannot be saved, the next archive is a full one and tries
  # again.
  # After a loss (or no second number) the larger number stays for the next nights. When it cannot be
  # saved, no number is better than the old one, which would end the alarm.
  if [ "${most:-0}" -gt "${before:-0}" ] && { [ -z "$files" ] || kz_media_loss "$most" "$files" >/dev/null; }; then
    kz_media_state_set media-file-count "$most" || rm -f "$KZ_STATE/media-file-count" || true
  fi
  KZ_MEDIA_PROBLEM=""
  if [ -z "$files" ]; then
    KZ_MEDIA_PROBLEM="zapisana, ale nie udalo sie policzyc plikow"
  elif [ "$files" = 0 ]; then
    KZ_MEDIA_PROBLEM="zapisana, ale nie ma w niej zadnego pliku"
  elif [ -z "$before" ]; then
    KZ_MEDIA_PROBLEM="zapisana, ale nie wiadomo, ile plikow miala ostatnia dobra kopia"
  elif loss="$(kz_media_loss "$most" "$files")"; then
    KZ_MEDIA_PROBLEM="zapisana, ale od ostatniej dobrej kopii ubylo co najmniej $loss% plikow"
  elif [ "$mode" = "full" ] && ! kz_media_set_good_chain "$head"; then
    marked=0
    KZ_MEDIA_PROBLEM="zapisana, ale nie udalo sie zapisac jej jako ostatniej dobrej"
    rm -f "$KZ_STATE/media-chain-head" || true
  elif [ "$mode" = "full" ] || [ "$files" -gt "$before" ]; then
    if ! kz_media_state_set media-file-count "$files"; then
      KZ_MEDIA_PROBLEM="zapisana, ale nie udalo sie zapisac liczby plikow do porownania"
      rm -f "$KZ_STATE/media-chain-head" || true
    fi
  fi
  # Newest archive saved without a warning, full or incremental: the copy on the owner's computer
  # counts as a good one only when its last archive has this name.
  if [ -z "$KZ_MEDIA_PROBLEM" ]; then
    kz_media_state_set media-last-good "$(basename "$file")" ||
      kz_step "nie udalo sie zapisac, ze to archiwum zdjec jest dobre"
  fi
  if [ "$marked" = 1 ] && [ "$old_left" = 0 ]; then kz_media_rotate || old_left=1; fi
  if [ "$old_left" = 1 ]; then
    KZ_MEDIA_PROBLEM="${KZ_MEDIA_PROBLEM:-zapisana}; nie udalo sie usunac starych archiwow"
  fi
  [ -n "$KZ_MEDIA_PROBLEM" ] || return 0
  kz_step "ALARM: kopia zdjec $KZ_MEDIA_PROBLEM"
  return 1
}

# Number of regular files in a tar stream on standard input (directories end with a slash).
kz_tar_file_count() {
  # Under the callers' pipefail a failing tar or age makes the whole pipeline fail.
  tar -tf - | { grep -v '/$' || true; } | wc -l | tr -dc '0-9'
}

# Weekly test (restore-test.sh): a fresh stream of the volume through age with the test key and
# back, files counted in the volume and in the archive. Prints only the numbers; returns 1 on a
# difference or any error. A volume that never was = skipped, one that is gone = an error. No file on
# disk.
kz_media_restore_check() {
  local recipient="$1" identity="$2" expected after found low high
  if ! kz_media_volume_exists; then
    ! kz_media_volume_known || { kz_step "ALARM: wolumen zdjec zniknal; test archiwum zdjec nieudany"; return 1; }
    kz_step "brak wolumenu zdjec; test archiwum zdjec pominiety"
    return 0
  fi
  [ -n "$(kz_state_get current-tag)" ] || { kz_step "brak zapisanej wersji obrazu; test archiwum zdjec nieudany"; return 1; }
  # The volume is counted before and after the stream: a write in between (an upload) moves the
  # count, so the archive may hold any number between the two, not only an exact match.
  expected="$(kz_media_sh count | tr -dc '0-9')" || return 1
  found="$(set -o pipefail && kz_media_sh stream | age -R "$recipient" | age -d -i "$identity" | kz_tar_file_count)" || return 1
  after="$(kz_media_sh count | tr -dc '0-9')" || return 1
  if [ "$expected" = "$after" ]; then
    kz_step "test archiwum zdjec: plikow w wolumenie=${expected:-?}, w archiwum=${found:-?}"
  else
    kz_step "test archiwum zdjec: wolumen zmienil sie w trakcie testu (przed=${expected:-?}, po=${after:-?}), w archiwum=${found:-?}"
  fi
  [ -n "$expected" ] && [ -n "$after" ] && [ -n "$found" ] || return 1
  low="$expected"; high="$after"
  if [ "$low" -gt "$high" ]; then low="$after"; high="$expected"; fi
  [ "$found" -ge "$low" ] && [ "$found" -le "$high" ] || return 1
}

# -OdtworzKopie: decrypts the newest chain with the owner's key and prints the file count of
# every archive. Nothing is unpacked onto the volume. No archive = an information, not an error.
kz_media_chain_report() {
  local identity="$1" chain file count status=0
  chain="$(kz_media_latest_chain)"
  if [ -z "$chain" ]; then
    kz_step "Brak archiwum zdjec: nocna kopia plikow jeszcze sie nie wykonala albo wolumen jest pusty"
    return 0
  fi
  while IFS= read -r file; do
    if count="$(set -o pipefail && age -d -i "$identity" "$file" | kz_tar_file_count)"; then
      kz_step "archiwum zdjec $(basename "$file"): plikow=$count"
    else
      kz_step "archiwum zdjec $(basename "$file"): nie da sie odczytac"
      status=1
    fi
  done <<<"$chain"
  return "$status"
}

# Decrypts one archive to standard output. The owner's private key goes only to standard input of
# age, so it is never a file on the server and never an argument of a program.
kz_media_decrypt() { printf '%s\n' "$KZ_RESTORE_KEY" | age -d -i - "$1"; }

# Unpacks one archive of a chain from standard input into the volume of the restore. In this mode
# tar also deletes everything that the archive does not know, so the target is never the volume of
# the service.
kz_media_unpack() {
  MSYS2_ARG_CONV_EXCL='*' docker run -i "${KZ_MEDIA_LIMITS[@]}" -v "$1:$KZ_MEDIA_DIR" \
    --entrypoint timeout "$(kz_media_image)" -k 10 "$KZ_MEDIA_TIMEOUT" \
    tar -x --listed-incremental=/dev/null -C "$KZ_MEDIA_DIR"
}

# Copies from the volume of the restore only the files that the service does not have; prints one
# line for each. Nothing is overwritten or deleted. Every file goes through tmp/ and a rename, so an
# interrupted copy never leaves half a file that the next attempt would take for a good one.
kz_media_copy_missing() {
  MSYS2_ARG_CONV_EXCL='*' docker run "${KZ_MEDIA_LIMITS[@]}" \
    -v "$1:$KZ_MEDIA_RESTORED_DIR:ro" -v "$KZ_MEDIA_VOLUME:$KZ_MEDIA_DIR" \
    --entrypoint timeout "$(kz_media_image)" -k 10 "$KZ_MEDIA_TIMEOUT" sh -c '
      umask 077
      mkdir -p "$2/tmp" && cd "$1" &&
        find . -path ./tmp -prune -o -type f -exec sh -c "$3" sh "$2" {} +' \
    sh "$KZ_MEDIA_RESTORED_DIR" "$KZ_MEDIA_DIR" '
      to="$1"; part="$1/tmp/restore.part"; shift
      for file do
        [ ! -e "$to/$file" ] || continue
        mkdir -p "$to/${file%/*}" && cp -p "$file" "$part" && mv -n "$part" "$to/$file" ||
          { rm -f "$part"; exit 1; }
        echo restored
      done' </dev/null
}

# Brings lost photos back (restore-media.sh): kz_media_restore [archive name]. The chain is unpacked
# into a new, empty volume and only the files missing in the service are copied from there. The new
# volume disappears at the end, also after an error or a signal. With a name the chain ends at that
# archive (the last good one before a damaged one or before the loss). Without a name, and when
# nothing was missing, it prints the names of the older archives. Without a name it takes the newest
# chain also when that one was saved with a warning, and then names the last good one: it cannot choose
# by itself, because the good chain may also end with archives made after the loss. Needs
# KZ_RESTORE_KEY.
kz_media_restore() (
  chain="$(kz_media_latest_chain "${1:-}")"
  last="$(basename "$(tail -n 1 <<<"$chain")")"
  if [ -z "$chain" ] || [ "$last" != "${1:-$last}" ]; then
    kz_step "nie ma takiego archiwum zdjec albo pelnego archiwum przed nim; nic nie zmieniono"
    return 1
  fi
  [ -n "$(kz_state_get current-tag)" ] || { kz_step "brak zapisanej wersji obrazu; nic nie zmieniono"; return 1; }
  good="$(kz_media_good_chain)"
  if [ -z "${1:-}" ] && [ -n "$good" ] && [ "$good" != "$(basename "$(head -n 1 <<<"$chain")")" ]; then
    kz_step "UWAGA: najnowsze pelne archiwum zapisano z ostrzezeniem, moze w nim brakowac zdjec"
    kz_step "ostatnia dobra kopia: $good (nowsze zdjecia moga byc w archiwach -incr po niej, sprzed alarmu)"
  fi
  size=0
  while IFS= read -r file; do size=$((size + $(wc -c <"$file"))); done <<<"$chain"
  # Twice: the new volume and, when everything is missing, the copies in the volume of the service.
  dir="${KZ_DOCKER_DIR:-/var/lib/docker}"
  [ -d "$dir" ] || dir="$KZ_BACKUPS"
  kz_media_space_ok "$dir" "$((size * 2))" || { kz_step "przywracanie nie ruszylo; nic nie zmieniono"; return 1; }
  volume="$KZ_MEDIA_VOLUME-restore-$(date -u +%Y%m%d%H%M%S)"
  # `docker volume create` accepts a volume that is already there, and this one must be empty.
  if docker volume inspect "$volume" >/dev/null 2>&1 </dev/null; then
    kz_step "wolumen $volume juz istnieje; nic nie zmieniono"
    return 1
  fi
  docker volume create "$volume" >/dev/null </dev/null || { kz_step "nie udalo sie utworzyc wolumenu"; return 1; }
  trap 'docker volume rm "$volume" >/dev/null 2>&1 </dev/null || kz_step "UWAGA: usun recznie: docker volume rm $volume"' EXIT
  trap 'exit 143' HUP INT TERM PIPE
  while IFS= read -r file; do
    if ! (set -o pipefail && kz_media_decrypt "$file" | kz_media_unpack "$volume"); then
      kz_step "nie da sie odtworzyc $(basename "$file") (zly klucz albo uszkodzone archiwum); zdjec serwisu nie zmieniono"
      return 1
    fi
    kz_step "odtworzono $(basename "$file")"
  done <<<"$chain"
  if ! restored="$(set -o pipefail && kz_media_copy_missing "$volume" | wc -l | tr -dc '0-9')"; then
    kz_step "kopiowanie brakujacych plikow przerwane; powtorz polecenie (gotowe pliki zostana pominiete)"
    return 1
  fi
  if [ "$restored" != 0 ]; then
    kz_step "GOTOWE: przywrocono brakujacych plikow: $restored; istniejacych nie zmieniono"
    [ -z "${1:-}" ] || return 0
  else
    kz_step "nic nie brakowalo wzgledem archiwum $last; nic nie zmieniono"
  fi
  # The archive of the night of the alarm is made after the loss, so it does not have the lost photos.
  # A photo deleted after that night can come back from it and hide this, so a run without a name always
  # gives the hint.
  older=""
  while IFS= read -r file; do
    [ "$(basename "$file")" != "$last" ] || break
    older+="  $(basename "$file")"$'\n'
  done < <(kz_list_media_archives)
  if [ -z "$older" ]; then
    kz_step "starszych archiwow nie ma"
    return 0
  fi
  kz_step "jesli zdjecia zniknely wczesniej, podaj ostatnie archiwum sprzed alarmu: bash $0 <nazwa archiwum>"
  kz_step "starsze archiwa (data i godzina UTC w nazwie):"
  printf '%s' "$older"
)
