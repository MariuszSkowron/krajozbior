# shellcheck shell=bash
# Deployment modes run as `deploy` on the server (E11 spec 5.4, 5.4a, 5.7, D-E11-7, D-E11-11).
# Sent by scripts/ops/deploy.ps1 after lib.sh; KZ_MODE selects the mode:
#   initial   first deployment: database with the one-time superuser password, roles,
#             PASSWORD NULL, migrations, app + Caddy behind the password gate
#   commit    next deployments: pre-deploy backup, build, migrations, swap app, health check,
#             back to the previous image on failure (migrations are not rolled back)
#   admin     administrator account + membership in the editorial organisation
#   diagnoza  read-only state for the agent (no secrets, IP and e-mail addresses masked)
#   otworz    removes the password gate, only after `npm run legal:final` passes
#   zamknij   puts the password gate back in an emergency (new password in the payload) and takes
#             off the mark of the opening, so a fix can be deployed behind the gate; -Otworz opens
#             the service again. When the site does not ask for the password, Caddy is stopped (exit 4)
#   wyloguj   ends all sessions and waiting sign-in codes of all accounts (after a leak)
#   klucz-brevo  new key for sending e-mails (KZ_BREVO_KEY in the payload): checked at Brevo, written
#             to .env.production, only the application is recreated; own exit codes 5, 6 and 7
#   wymien-hasla  new passwords of the four database roles and a new session secret (KZ_OWNER_PW and
#             KZ_OPS_PW in the payload, the rest is made here); everybody is signed out, only the
#             application is recreated; own exit codes 5 (nothing changed), 8 and 9
#   odtworz   restores the newest real backup with the owner's key into a throw-away container
#             and counts the files in the newest photo archives
#   aktualnosci  news file of the editorial team (spec E7-R, E7-R2b): KZ_IMPORT_PHASE=preview
#             runs news:import --dry-run, apply writes the whole file (all or nothing); the
#             file comes in the payload like an import file (same helpers, one-time folder)
#   import    collection file (spec 5.6, F-K6): KZ_IMPORT_PHASE=preview runs catalog:import
#             --dry-run, apply loads drafts; the file comes in the payload and lives in a
#             one-time folder under imports/ only for that one command; KZ_IMPORT_PUBLISH=1
#             adds --publish to both phases (D-68: list in the preview, publication in apply)
#   zdjecia   photos from Wikimedia Commons (spec 5.11.5, E4-2z): `photos:fetch` in the `ops`
#             container (only the ops role password in the payload), repeatable
#   potwierdz-ubytek  the owner says that photos were deleted on purpose: the next nightly archive is
#             a full one and is compared with the present number of files; deletes no copy, no secrets.
#             KZ_IMPORT_PHASE=preview shows the numbers, apply confirms the one shown (KZ_LOSS_FILES)
#   jury      demo access to the curator panel: KZ_JURY_ACTION grant|revoke|suspend|approve (per
#             address, own organisation pokaz-jury-<hash> computed here), report (read-only list of
#             the demo organisations) or suspend-all; only the ops role password in the payload
#   cofnij-karty  legendary cards of one event taken back (ops:revoke-cards): KZ_IMPORT_PHASE=preview
#             runs it with --dry-run (the number of cards), apply deletes; event, window and reason
#             come as payload secrets, only the ops role password reaches ops.env
# Keep this file ASCII-only.

kz_require_deploy() {
  [ "$(id -un)" = "deploy" ] || kz_fail "ten tryb dziala jako deploy (najpierw -Bootstrap)"
  [ -f "$KZ_ENV" ] || kz_fail "brak $KZ_ENV (najpierw -Bootstrap)"
}

kz_require_initialized() {
  [ -f "$KZ_STATE/initialized" ] || kz_fail "pierwsze wdrozenie jeszcze sie nie odbylo (-Initial)"
  IMAGE_TAG="$(kz_state_get current-tag)"
  export IMAGE_TAG
  [ -n "$IMAGE_TAG" ] || kz_fail "brak zapisanej wersji obrazu"
}

KZ_RESTORE_COMMIT=""
KZ_IMPORT_DIR=""

kz_cleanup() {
  rm -f "$KZ_OPS_ENV" "$KZ_RUN/pg-bootstrap" "$KZ_RUN/restore.key"
  # Files of kz_ops left after SIGKILL; only old ones, a timer may be running right now.
  find "$KZ_RUN" -maxdepth 1 -name 'ops.??????' -mmin +60 -delete 2>/dev/null || true
  # Copies of .env.production, also of a killed run; only with the lock, or they may be in use.
  [ -z "$KZ_SECRETS_HELD" ] || rm -f "$KZ_ENV.part" "$KZ_ENV.stary"
  kz_import_clear
  if [ -n "$KZ_RESTORE_COMMIT" ]; then
    (kz_checkout "$KZ_RESTORE_COMMIT") >/dev/null 2>&1 &&
      kz_step "kod na serwerze wrocil do dzialajacej wersji" || true
  fi
}

kz_compose_init() {
  docker compose -p "$KZ_PROJECT" -f "$KZ_SRC/deploy/compose.yaml" \
    -f "$KZ_SRC/deploy/compose.init.yaml" "$@" </dev/null
}

# Open only with the mark of the opening and without a sign that -Zamknij closed the service. The
# mark alone is not enough: on a disk in the read-only mode -Zamknij cannot remove it. The sign is
# the gate or, when the gate could not be written either, a note in memory (KZ_RUN is a tmpfs, so
# it lasts until a restart of the server).
KZ_CLOSED_NOTE="$KZ_RUN/closed"
kz_is_opened() {
  [ -f "$KZ_STATE/opened" ] && [ ! -s "$KZ_GATE_DIR/gate.caddy" ] && [ ! -e "$KZ_CLOSED_NOTE" ]
}

# Site checks through Caddy: health must be 200; the home page 401 (password gate) until
# -Otworz has succeeded and again after -Zamknij, 200 while the service is open. A 200 without
# the mark of the opening means the gate is missing, which breaks the legal condition of spec
# 5.4a (review F-K4, S3).
kz_site_ok() {
  kz_wait_http /api/health 200 "${1:-24}" || return 1
  local code
  code="$(kz_http_code /)"
  if kz_is_opened; then
    [ "$code" = "200" ] && { kz_step "strona glowna: 200 (serwis otwarty)"; return 0; }
  else
    [ "$code" = "401" ] && { kz_step "strona glowna: 401 (serwis za haslem)"; return 0; }
    [ "$code" = "200" ] && { kz_step "strona glowna: 200 BEZ HASLA przed otwarciem (bramka nie dziala)"; return 1; }
  fi
  kz_step "strona glowna odpowiada kodem ${code:-brak}"
  return 1
}

# The proxy may start only behind the password gate, unless the service was opened (5.4a).
kz_require_gate() {
  [ -s "$KZ_GATE_DIR/gate.caddy" ] || kz_is_opened ||
    kz_fail "brak bramki hasla ($KZ_GATE_DIR/gate.caddy), a serwis nie jest otwarty; nic nie uruchamiam. Zaloz haslo: -Zamknij"
}

# Runs a command and passes its output on in one message. Its output never goes straight to the
# connection: when the owner closes the window, a write there would end the command half-way.
kz_quiet() {
  local out status=0
  out="$("$@" 2>&1)" || status=$?
  [ -z "$out" ] || kz_step "$out"
  return "$status"
}

# Makes Caddy read the gate folder again. A proxy that does not run (stopped by -Zamknij) or does
# not take the reload is recreated alone, without the application.
kz_apply_gate() {
  KZ_TIMEOUT=30 kz_quiet kz_compose exec -T proxy caddy reload --config /etc/caddy/Caddyfile ||
    KZ_TIMEOUT=60 kz_quiet kz_compose up -d --no-deps --force-recreate proxy
}

kz_stop_proxy() {
  KZ_TIMEOUT=40 kz_quiet kz_compose stop proxy || KZ_TIMEOUT=20 kz_quiet kz_compose kill proxy
}

# True when the site asks for the password. The second address checks that the exception for the
# health check is as narrow as it should be (kz_gate_content).
kz_gate_asks() {
  kz_wait_http / 401 "${1:-6}" && kz_wait_http /API/health 401 1
}

# A service that is not open may only ask for the password. When it does not (a gate that Caddy
# does not see), no site is better than an open one: Caddy is stopped. Returns 1 when there was
# nothing to stop (the service is open, or the gate works) and 2 when Caddy could not be stopped.
KZ_MAYBE_OPEN="nie udalo sie zatrzymac Caddy: strona moze byc nadal otwarta; wylacz serwer w panelu dostawcy"
kz_stop_open_site() {
  ! kz_is_opened || return 1
  ! kz_gate_asks "${1:-1}" || return 1
  kz_step "serwis ma byc zamkniety, a strona nie pyta o haslo: zatrzymuje Caddy"
  kz_stop_proxy || return 2
  kz_step "strona jest calkiem wylaczona (Caddy zatrzymany)"
}

# The `ops` service must read its own operator file (/run/krajozbior/ops.env), not
# .env.production: otherwise db:roles and db:migrate get no owner/ops passwords and the first
# deployment stops halfway (review F-K4, S7). The file arrives with PR #60.
kz_require_ops_env_file() {
  grep -q 'KRAJOZBIOR_OPS_ENV_FILE' "$KZ_SRC/deploy/compose.yaml" 2>/dev/null ||
    kz_fail "deploy/compose.yaml tego commita nie ma osobnego pliku operatora (KRAJOZBIOR_OPS_ENV_FILE). Najpierw scal PR #60 i wdrazaj commit po scaleniu; nic nie uruchamiam"
}

# Starts the application and Caddy. The proxy is always recreated: the Caddyfile is a
# single-file bind mount, and after `git checkout` the running container still sees the old
# inode, so neither `up -d` (definition unchanged) nor `caddy reload` would apply a new file.
# The cost is a few seconds without the site; the certificate lives in a volume (review F-K4, N1).
kz_up_app_proxy() {
  kz_compose up -d --wait app &&
    kz_compose up -d --wait --force-recreate proxy
}

# Name of the database volume (deploy/compose.yaml, volumes.pgdata.name). The rehearsal of the
# volume guard on the local showcase (docs/deployment.md) points it at the rehearsal volume.
: "${KZ_PGDATA_VOLUME:=krajozbior-pgdata}"

# True when the server has ever held real data: any backup or a recorded running version.
kz_has_real_data() {
  [ -f "$KZ_STATE/current-tag" ] && return 0
  [ -d "$KZ_BACKUPS" ] && [ -n "$(find "$KZ_BACKUPS" -type f 2>/dev/null | head -n 1)" ]
}

# First start of the database with the one-time superuser password, roles, PASSWORD NULL.
# Runs only while the volume holds no data yet (no `db-ready` marker): a volume left by an
# interrupted attempt was initialised with a superuser password that is gone now, so it is
# removed and the database starts from scratch (review F-K4, B5).
kz_initial_database() {
  if docker volume inspect "$KZ_PGDATA_VOLUME" >/dev/null 2>&1 </dev/null; then
    ! kz_has_real_data ||
      kz_fail "wolumen bazy istnieje, a serwer ma kopie zapasowe albo zapisana wersje (state/current-tag): odmawiam usuniecia wolumenu. Sprawdz recznie (-Diagnoza), ewentualnie odtworz z kopii"
    kz_step "baza z przerwanego podejscia (bez danych, bez znacznika db-ready): zaczynam ja od nowa"
    kz_compose down
    docker volume rm "$KZ_PGDATA_VOLUME" >/dev/null </dev/null
  fi

  kz_step "pierwszy start bazy z jednorazowym haslem superuzytkownika (D-E11-11)"
  KZ_PG_BOOTSTRAP_PW="$(kz_secret)"
  # 644 inside the 700 directory: the postgres entrypoint reads the file as uid 999.
  (umask 022 && printf '%s' "$KZ_PG_BOOTSTRAP_PW" >"$KZ_RUN/pg-bootstrap")
  kz_compose_init up -d --wait db

  kz_step "role bazy (db:roles)"
  kz_ops db:roles

  kz_step "superuzytkownik bez hasla, tylko przez gniazdo w kontenerze"
  kz_compose exec -T -u postgres db psql -q -v ON_ERROR_STOP=1 -d "$KZ_DB_NAME" \
    -c "alter role postgres password null"
  rm -f "$KZ_RUN/pg-bootstrap"
  unset KZ_PG_BOOTSTRAP_PW
  kz_compose up -d --wait --force-recreate db
}

kz_mode_initial() {
  [ ! -f "$KZ_STATE/initialized" ] || kz_fail "pierwsze wdrozenie juz bylo; kolejne: -Commit <sha>"
  kz_checkout "$KZ_COMMIT"
  kz_write_healthchecks_env
  IMAGE_TAG="$(kz_tag_of "$KZ_COMMIT")"
  export IMAGE_TAG
  kz_require_ops_env_file
  kz_require_gate
  kz_assert_no_demo_flags

  kz_step "budowa obrazow $IMAGE_TAG (kilka minut)"
  kz_compose --profile ops build app ops

  if [ -f "$KZ_STATE/db-ready" ]; then
    kz_step "baza przygotowana w poprzednim podejsciu (role, PASSWORD NULL); wznawiam"
    kz_compose up -d --wait db
  else
    kz_initial_database
  fi

  # Idempotent: a repeated attempt (maybe from a newer commit) runs only the missing migrations.
  kz_step "migracje (rola owner)"
  kz_ops db:migrate
  kz_state_set db-ready "$(date -u +%FT%TZ)"

  kz_step "aplikacja i Caddy (certyfikat TLS moze potrwac do 2-3 minut)"
  kz_up_app_proxy
  kz_site_ok 36 || kz_fail "serwis nie odpowiada poprawnie po pierwszym wdrozeniu"

  kz_state_set current-tag "$IMAGE_TAG"
  kz_state_set current-commit "$KZ_COMMIT"
  kz_state_set initialized "$(date -u +%FT%TZ)"
  kz_media_mark
  kz_check_secrets_absent
  kz_step "GOTOWE: pierwsze wdrozenie $IMAGE_TAG"
}

# K-7: no superuser password in the containers' environment, PASSWORD NULL in pg_authid.
kz_check_secrets_absent() {
  local leaked
  leaked="$(docker inspect --format '{{range .Config.Env}}{{println .}}{{end}}' \
    "$KZ_PROJECT-db-1" "$KZ_PROJECT-proxy-1" | grep -c -E '^(POSTGRES_PASSWORD|KRAJOZBIOR_(OWNER|OPS)_DB_PASSWORD)=' || true)"
  [ "$leaked" = "0" ] || kz_fail "w zmiennych kontenera db/proxy jest haslo (K-7)"
  local null
  null="$(kz_compose exec -T -u postgres db psql -At -d "$KZ_DB_NAME" \
    -c "select rolpassword is null from pg_authid where rolname = 'postgres'")"
  [ "$null" = "t" ] || kz_fail "superuzytkownik ma haslo (K-7)"
  kz_step "K-7: brak hasel w zmiennych kontenerow, superuzytkownik bez hasla"
}

# Removes app/ops images other than the two given tags (current and previous) and old build
# cache, so repeated deployments do not fill the disk (review F-K4, S2 d). Never fails.
# The tag `local` is never removed: it is the image of the local showcase (showcase-up.ps1).
kz_prune_images() {
  local repo tag
  for repo in $KZ_IMAGE_REPOS; do
    for tag in $(docker image ls "$repo" --format '{{.Tag}}' </dev/null 2>/dev/null || true); do
      [ "$tag" = "$1" ] || [ "$tag" = "$2" ] || [ "$tag" = "local" ] ||
        docker image rm "$repo:$tag" >/dev/null 2>&1 </dev/null || true
    done
  done
  docker builder prune -f --filter until=168h >/dev/null 2>&1 </dev/null || true
}

kz_mode_commit() {
  kz_require_initialized
  local previous="$IMAGE_TAG" previous_commit failed
  previous_commit="$(kz_state_get current-commit)"

  # Before anything changes, with the code of the running version.
  kz_step "kopia przed wdrozeniem"
  kz_backup predeploy || kz_fail "kopia przed wdrozeniem ${KZ_BACKUP_PROBLEM:-nieudana}; nic nie zmieniono (dziala $previous)"

  kz_checkout "$KZ_COMMIT"
  # Until the swap succeeds, any exit puts the code folder (compose.yaml, Caddyfile, timer
  # scripts) back on the running version (kz_cleanup).
  KZ_RESTORE_COMMIT="$previous_commit"
  kz_write_healthchecks_env
  kz_require_ops_env_file
  kz_require_gate
  kz_assert_no_demo_flags

  IMAGE_TAG="$(kz_tag_of "$KZ_COMMIT")"
  export IMAGE_TAG
  kz_step "budowa obrazow $IMAGE_TAG (kilka minut)"
  kz_compose --profile ops build app ops

  kz_step "migracje (rola owner)"
  kz_ops db:migrate

  kz_step "podmiana aplikacji"
  if kz_up_app_proxy && kz_site_ok; then
    KZ_RESTORE_COMMIT=""
    kz_state_set previous-tag "$previous"
    kz_state_set previous-commit "$previous_commit"
    kz_state_set current-tag "$IMAGE_TAG"
    kz_state_set current-commit "$KZ_COMMIT"
    kz_media_mark
    kz_prune_images "$IMAGE_TAG" "$previous"
    kz_step "GOTOWE: wdrozono $IMAGE_TAG (poprzednio $previous)"
    return 0
  fi

  # Back to the previous version as a whole: code (compose.yaml, Caddyfile), app image and
  # proxy, then the same site check. Migrations are not rolled back (D-E11-7).
  failed="$IMAGE_TAG"
  # A closed service must not stay open while the previous version is being put back.
  kz_stop_open_site || true
  KZ_RESTORE_COMMIT=""
  IMAGE_TAG="$previous"
  export IMAGE_TAG
  kz_step "powrot do poprzedniej wersji $previous: kod, aplikacja i Caddy (migracji nie cofam)"
  if [ -n "$previous_commit" ] && (kz_checkout "$previous_commit") &&
    kz_up_app_proxy && kz_site_ok; then
    kz_fail "wdrozenie $failed nieudane; przywrocono $previous i strona odpowiada. Baza jest juz po migracjach $failed (poprzedni kod dziala na nowym schemacie). Cofniecie migracji = odtworzenie kopii przed wdrozeniem (decyzja czlowieka)"
  fi
  local stopped=0
  kz_stop_open_site || stopped=$?
  case "$stopped" in
    0) kz_fail "wdrozenie $failed nieudane i powrot do $previous tez nieudany: strona jest wylaczona, bo nie pytala o haslo. Uruchom -Diagnoza i napisz agentowi" ;;
    2) kz_fail "wdrozenie $failed nieudane i powrot do $previous tez nieudany; $KZ_MAYBE_OPEN" ;;
  esac
  kz_fail "wdrozenie $failed nieudane i powrot do $previous tez nieudany: serwis moze nie dzialac. Uruchom -Diagnoza i napisz agentowi"
}

kz_mode_admin() {
  kz_require_initialized
  [ -n "${KZ_ADMIN_EMAIL:-}" ] && [ -n "${KZ_ADMIN_PW:-}" ] && [ -n "${KZ_REASON:-}" ] ||
    kz_fail "brak adresu, hasla albo powodu"
  kz_step "konto administratora (auth:create-admin, wpis w dzienniku operacji)"
  ADMIN_PASSWORD="$KZ_ADMIN_PW" kz_ops auth:create-admin -e ADMIN_PASSWORD -- \
    --email "$KZ_ADMIN_EMAIL" --reason "$KZ_REASON" --operator wlasciciel
  kz_step "czlonkostwo w organizacji redakcji (ops:curator)"
  kz_ops ops:curator -- grant --org-slug "$KZ_ORG_SLUG" --email "$KZ_ADMIN_EMAIL" \
    --name "$KZ_ORG_NAME" --kind other --reason "$KZ_REASON" --operator wlasciciel
  kz_step "GOTOWE: administrator i redakcja"
}

# Masks IPv4/IPv6 and e-mail addresses (the PowerShell side masks the report again).
kz_mask() {
  sed -E -e 's/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/<e-mail>/g' \
    -e 's/([0-9]{1,3}\.){3}[0-9]{1,3}/<ip>/g' \
    -e 's/([0-9a-fA-F]{1,4}:)+:[0-9a-fA-F:]*/<ip>/g' \
    -e 's/([0-9a-fA-F]{1,4}:){3,7}[0-9a-fA-F]{1,4}/<ip>/g'
}

# --- diagnosis: events with a special card (read-only, no personal data) ---------------------
# Queries A-D of the survey of sensitive places (the verified versions of the K4 analysis). They run
# through kz_jury_psql: one fixed query, read-only transaction, the superuser over the socket in the
# db container (the roles of the application and of the operator do not see collections through
# RLS, so no weaker role is enough). Nothing from the input is part of any query; the organisation
# slug of the kind 'person' is masked (it comes from a name); the output has counts, public titles
# and place names, never an address, a name or an account id. The file stays ASCII-only: a Polish
# letter in the word list is written as a dot (any one character), so "ko.ci" matches both
# "kosci" and the Polish spelling; a few more false hits are cheaper than one missed place.

KZ_DIAG_SQL_A="$(
  cat <<'SQL'
select
  case when o.kind = 'person' then 'osoba-' || left(md5(o.id::text), 8) else o.slug end,
  o.kind,
  o.status,
  (select count(*) from public.organization_members m where m.organization_id = o.id),
  count(c.id) filter (where c.status = 'published'),
  count(c.id) filter (where c.status = 'draft'),
  (select count(*) from public.places p where p.organization_id = o.id)
from public.organizations o
left join public.collections c on c.organization_id = o.id
group by o.id
order by (o.slug = 'krajozbior-redakcja') desc, o.slug
limit 201
SQL
)"

KZ_DIAG_SQL_B="select status, count(*) from public.curator_applications group by status order by status"

KZ_DIAG_SQL_C="$(
  cat <<'SQL'
with slowa as (
  select '\m(ko.ci|kaplic|klasztor|opactw|sanktuari|cerkiew|cerkw|synagog|meczet|zb.r|dzwonnic|bazylik|katedr|kalwari|krzy.|cmentarz|kirkut|mizar|mogi.|gr.b|mauzole|nekropoli|kurhan|kopiec|pomnik|pami.ci|martyrolog|ofiar|egzekucj|ob.z|zag.ady|bitw|okop|fort\M|fortu|fortyfik|koszar|cytadel|twierdz|schron|bunkier|poligon|jednostk[ai] wojskow|lotnisk[oa] wojskow|.wi.tyni|parafi|pami.tkow|upami.tn|stra.e.|obelisk|kwater|garnizon|strzelnic)'::text as re
)
select
  case when o.kind = 'person' then 'osoba-' || left(md5(o.id::text), 8) else o.slug end,
  c.slug,
  left(translate(regexp_replace(p.name, '[\x01-\x1f\x7f-\x9f]', ' ', 'g'), '|', '/'), 80),
  p.event_exclusion,
  case when p.name ~* s.re then 'nazwa' else 'opis' end
from public.organizations o
join public.collections c on c.organization_id = o.id and c.status = 'published'
join public.collection_places cp on cp.collection_id = c.id
join public.places p on p.id = cp.place_id
cross join slowa s
where o.slug <> 'krajozbior-redakcja'
  and o.status = 'approved'
  and exists (select 1 from public.organization_members m where m.organization_id = o.id)
  and p.event_exclusion = 'none'
  and (p.name ~* s.re or p.description ~* s.re)
order by 1, c.slug, cp.position
limit 201
SQL
)"

KZ_DIAG_SQL_D="$(
  cat <<'SQL'
with zewn as (
  select o.id
  from public.organizations o
  where o.slug <> 'krajozbior-redakcja'
    and o.status = 'approved'
    and exists (select 1 from public.organization_members m where m.organization_id = o.id)
)
select
  (select count(*) from zewn),
  (select count(*) from public.collections c
    where c.status = 'published' and c.organization_id in (select id from zewn))
SQL
)"

# Every change of the text of the queries A-D needs a review of level A (they run as the
# superuser; the test only forbids a list of write keywords).
# One read-only query with a title and the names of the columns; a failure is only noted, so the
# rest of the diagnosis still runs. The session has a time limit (the superuser has none). The
# optional fourth argument is the limit of rows: the query asks for one more row, and when it
# comes back the list is cut and the report says that there may be more.
kz_diag_query() {
  local out max="${4:-}" rows
  echo "--- $1"
  echo "kolumny: $2"
  if ! out="$(KZ_JURY_PGEXTRA=' -c statement_timeout=30s' kz_jury_psql "$3" 2>&1)"; then
    printf '%s\n' "$out" | head -n 1 | kz_mask
    echo "(odczyt nieudany)"
    return 0
  fi
  if [ -n "$max" ]; then
    rows="$(printf '%s\n' "$out" | awk 'NF' | wc -l)"
    if [ "$rows" -gt "$max" ]; then
      printf '%s\n' "$out" | head -n "$max" | kz_mask
      echo "(pokazano $max, moze byc wiecej)"
      return 0
    fi
  fi
  printf '%s\n' "$out" | kz_mask
}

# Announcements of large events (the log line has no person, only the event and its range): the
# count per day of the last 7 days from the application log.
kz_diag_events() {
  local days raw
  echo '--- wydarzenia: zgloszenia duzych wydarzen w logu aplikacji (7 dni, bez danych osob)'
  if raw="$(journalctl CONTAINER_NAME="$KZ_PROJECT-app-1" --since '-7 days' -o short-iso --no-pager 2>/dev/null)"; then
    days="$(printf '%s\n' "$raw" | grep -F '"event":"events.announced_large"' | cut -c1-10 | sort | uniq -c || true)"
    printf '%s\n' "$days" | awk 'NF { n += $1; print "dzien " $2 ": " $1 } END { print "razem: " n + 0 }'
  else
    echo '(odczyt dziennika nieudany: nie wiadomo, ile bylo zgloszen)'
  fi
  kz_diag_query 'spis A: organizacje i ich kolekcje' \
    'slug | rodzaj | status | czlonkow | kolekcji opublikowanych | szkicow | miejsc razem' "$KZ_DIAG_SQL_A" 200
  kz_diag_query 'spis B: wnioski o role kuratora (tylko liczby)' 'status | liczba' "$KZ_DIAG_SQL_B"
  kz_diag_query 'spis C: miejsca bez oznaczenia, wygladajace na wrazliwe (organizacje spoza redakcji)' \
    'organizacja | kolekcja | miejsce | oznaczenie | dopasowanie' "$KZ_DIAG_SQL_C" 200
  kz_diag_query 'spis D: podsumowanie' \
    'organizacji spoza redakcji z kuratorem | ich kolekcji opublikowanych' "$KZ_DIAG_SQL_D"
}

# The gate as it should be (file, mark of the opening) and as the site really answers.
kz_diag_gate() {
  local code opened="nie" gate="wylaczona"
  [ ! -s "$KZ_GATE_DIR/gate.caddy" ] || gate="wlaczona"
  ! kz_is_opened || opened="tak"
  code="$(kz_http_code /)"
  printf 'bramka hasla: %s (serwis otwarty: %s, strona glowna odpowiada kodem %s)\n' "$gate" "$opened" "${code:-brak}"
  if [ "$opened" = "nie" ] && [ "$code" != "401" ] && [ "${code:-000}" != "000" ]; then
    echo 'UWAGA: serwis ma byc zamkniety, a strona nie pyta o haslo. Uruchom -Zamknij'
  fi
}

kz_mode_diagnoza() {
  kz_step "diagnoza (tylko odczyt)"
  printf 'wersja: %s (commit %s)\n' "$(kz_state_get current-tag)" "$(kz_state_get current-commit)"
  kz_diag_gate
  echo '--- kontenery'
  kz_compose ps --format 'table {{.Service}}\t{{.State}}\t{{.Status}}' 2>&1 || true
  echo '--- dysk i pamiec'
  df -h / "$KZ_ROOT" 2>&1 | kz_mask
  free -m
  echo '--- timery'
  systemctl list-timers 'krajozbior-*' --no-pager 2>&1 | cut -c1-120 || true
  echo '--- kopie (najnowsze)'
  # Two files a night: the database and the photos.
  # shellcheck disable=SC2012
  ls -1t "$KZ_BACKUPS" 2>/dev/null | head -n 10 || true
  # Only whether it is there, never the address.
  if kz_has_ping HC_PHOTOS_URL; then
    echo 'osobny adres alarmu kopii zdjec: ustawiony'
  else
    echo 'BRAK osobnego adresu alarmu kopii zdjec (HealthcheckPhotosUrl): awaria kopii zdjec moze zaslonic awarie kopii bazy'
  fi
  local service
  # How the timers ended: a file in the folder does not say that the backup can be restored.
  for service in backup restore-test; do
    echo "--- ostatni przebieg: $service"
    # With the time: the lines usually come from several runs.
    journalctl -u "krajozbior-$service.service" -n 15 -o short-iso --no-hostname --no-pager 2>&1 |
      kz_mask || true
  done
  kz_diag_events
  for service in app proxy db; do
    echo "--- log $service (200 linii)"
    journalctl CONTAINER_NAME="$KZ_PROJECT-$service-1" -n 200 -o cat --no-pager 2>&1 | kz_mask || true
  done
  kz_step "GOTOWE: diagnoza"
}

# Signs everybody out (after a leak or a stolen session): all sessions and all sign-in codes that
# wait, in one statement, so both or none. Straight in the db container, so it works with every
# deployed version. Only numbers are printed. The operations log has no such operation; the trace is
# the owner's report.
# As krajozbior_auth, the role that the application uses for the same tables, never as the superuser:
# code attached to a table runs with the rights of whoever changes its rows, and after a leak the
# database may hold code that is not ours.
KZ_SIGN_OUT_SQL="with s as (delete from auth.sessions returning 1), v as (delete from auth.verifications returning 1) select (select count(*) from s), (select count(*) from v)"

# kz_sign_out <password of krajozbior_auth>: prints "sessions|codes". The password goes through the
# environment, only the name of the variable is an argument.
kz_sign_out() {
  PGPASSWORD="$1" timeout -k 10 60 docker exec -e PGPASSWORD \
    -e 'PGOPTIONS=-c statement_timeout=30s -c search_path=pg_catalog' "$KZ_PROJECT-db-1" \
    psql -X -w -At -v ON_ERROR_STOP=1 -c "$KZ_SIGN_OUT_SQL" \
    "host=db user=krajozbior_auth dbname=$KZ_DB_NAME connect_timeout=10" 2>/dev/null </dev/null
}

# Twice: a sign-in that is just under way uses up its code first and writes its session a moment
# later, so the first pass can miss it.
kz_mode_wyloguj() {
  kz_require_initialized
  local pass out status password sessions=0 codes=0
  password="$(kz_env_get "$KZ_ENV" KRAJOZBIOR_AUTH_DB_PASSWORD)"
  [ -n "$password" ] || kz_fail "w pliku srodowiska nie ma hasla roli krajozbior_auth; nikt nie zostal wylogowany"
  for pass in 1 2; do
    [ "$pass" = "1" ] || sleep 10
    status=0
    out="$(kz_sign_out "$password")" || status=$?
    [ "$status" = "0" ] && [[ "$out" =~ ^([0-9]+)\|([0-9]+)$ ]] ||
      kz_fail "baza nie potwierdzila wylogowania (przebieg $pass z 2, kod $status); powtorz polecenie"
    sessions=$((sessions + BASH_REMATCH[1]))
    codes=$((codes + BASH_REMATCH[2]))
  done
  kz_step "zakonczone sesje: $sessions, uniewaznione kody logowania: $codes"
  kz_step "GOTOWE: wszyscy wylogowani"
}

# --- klucz-brevo (spec 2026-12-27, 5.2) -----------------------------------------------------------

# The timers run the code of the deployed version. An older one does not know the lock, and refusing
# because of that would block the change of a leaked key exactly after a rollback. So only an `ops`
# container that works right now stops the command.
kz_timers_quiet() {
  local script running
  for script in cleanup-abandoned.sh report-digest.sh; do
    grep -q '^kz_secrets_lock ' "$KZ_SRC/scripts/ops/server/$script" 2>/dev/null && continue
    running="$(docker ps -q --filter "label=com.docker.compose.project=$KZ_PROJECT" \
      --filter "label=com.docker.compose.service=ops" </dev/null 2>/dev/null)" ||
      { kz_step "docker nie odpowiada"; return 1; }
    [ -z "$running" ] || { kz_step "$KZ_BUSY"; return 1; }
    kz_step "UWAGA: dzialajaca wersja serwisu nie zna blokady zadan nocnych; ide dalej, bo zadne teraz nie dziala"
    return 0
  done
}

# Asks Brevo about the account with the new key, from the server: Brevo can limit a key to IP
# addresses. The key goes through standard input; the answer has data of the account, so only its
# status is read. `-q` first: no .curlrc.
kz_brevo_accepts_key() {
  local code status=0
  code="$(printf 'api-key: %s\n' "$KZ_BREVO_KEY" |
    curl -q -s -o /dev/null -w '%{http_code}' --max-time 20 -H @- https://api.brevo.com/v3/account 2>/dev/null)" || status=$?
  case "$status:$code" in
    0:200) return 0 ;;
    0:401) kz_step "Brevo odrzucilo klucz (kod 401): zly klucz albo adres serwera spoza listy dozwolonych w Brevo (Security, Authorised IPs)" ;;
    0:*) kz_step "Brevo odpowiedzialo bledem (kod ${code:-brak}); sprobuj za kilka minut" ;;
    28:*) kz_step "Brevo nie odpowiedzialo w 20 sekund; sprobuj za kilka minut" ;;
    *) kz_step "brak polaczenia z Brevo (curl, kod $status)" ;;
  esac
  return 1
}

# Only the application, without Caddy: the gate and the mark of the opening stay as they are, also
# when the service is closed or Caddy is stopped. `--wait` follows the health check of the image.
kz_recreate_app() {
  KZ_TIMEOUT=240 kz_quiet kz_compose up -d --wait --wait-timeout 180 --no-deps --force-recreate app
}

# Returns 0 done, 5 nothing changed, 6 the application did not start and the old key is back,
# 7 it does not start with the old file either. Called in a condition (set -e is off), so every
# step is checked here.
kz_brevo_swap() {
  local old="$KZ_ENV.stary"
  [[ "${KZ_BREVO_KEY:-}" =~ ^[A-Za-z0-9._-]{20,200}$ ]] || { kz_step "to nie wyglada na klucz Brevo"; return 5; }
  kz_timers_quiet || return 5
  kz_brevo_accepts_key || return 5
  # A file that was broken before: Compose would refuse later and quote it in its message.
  if ! KZ_TIMEOUT=60 kz_compose config -q >/dev/null 2>&1; then
    kz_step "plik srodowiska na serwerze ma blad albo Docker nie odpowiada; napisz agentowi: plik srodowiska"
    return 5
  fi
  # deploy.ps1 looks for this text. Not a refusal: after an interrupted run the key is the same.
  [ "$(kz_env_get "$KZ_ENV" BREVO_API_KEY)" != "$KZ_BREVO_KEY" ] ||
    kz_step "UWAGA: to ten sam klucz, ktory juz byl zapisany"
  # From here on the mode ends also without the owner's window (lost connection, Ctrl+C).
  trap '' HUP PIPE INT
  kz_env_prepare BREVO_API_KEY "$KZ_BREVO_KEY" || return 5
  # The old file only gets a second name, so the way back needs no space on the disk.
  if ! { rm -f "$old" && ln "$KZ_ENV" "$old" && mv -f "$KZ_ENV.part" "$KZ_ENV"; }; then
    kz_step "nie udalo sie podmienic pliku srodowiska"
    return 5
  fi
  kz_step "nowy klucz zapisany; uruchamiam aplikacje od nowa (do 3 minut)"
  if kz_recreate_app; then return 0; fi
  kz_step "aplikacja nie wstala z nowym kluczem; wracam do poprzedniego pliku"
  if mv -f "$old" "$KZ_ENV" && kz_recreate_app; then return 6; fi
  return 7
}

kz_mode_klucz_brevo() {
  kz_require_initialized
  local status=0
  kz_brevo_swap || status=$?
  case "$status" in
    0) kz_step "GOTOWE: klucz Brevo wymieniony" ;;
    5) kz_step "nic sie nie zmienilo (kod 5)" ;;
    6) kz_step "nowy klucz NIE zostal zapisany; aplikacja dziala z poprzednim (kod 6)" ;;
    7) kz_step "aplikacja nie dziala ani z nowym, ani z poprzednim plikiem (kod 7)" ;;
  esac
  [ "$status" = "0" ] || exit "$status"
}

# --- wymien-hasla (spec 2026-12-27, 5.3) ----------------------------------------------------------

KZ_DB_ROLES=(krajozbior_owner krajozbior_app krajozbior_auth krajozbior_ops)
# Printed by psql only after the commit: with its input cut half-way psql changes nothing, but it
# still ends with status 0.
KZ_PASSWORDS_SET="KZ_PASSWORDS_SET"
# deploy.ps1 looks for this text.
KZ_WRONG_ACCEPTED="baza przyjmuje zle haslo"
# How long to wait for the database after its restart, in seconds.
: "${KZ_DB_WAIT:=90}"

# SQL from standard input as the superuser over the socket in the db container; no password needed.
# Only for statements that run no code stored in the database (it may not be ours after a leak): no
# tables, no functions. Error messages are dropped: they may quote a part of the input.
kz_db_admin() {
  timeout -k 10 90 docker compose -p "$KZ_PROJECT" -f "$KZ_SRC/deploy/compose.yaml" exec -T -u postgres \
    -e 'PGOPTIONS=-c transaction_timeout=60s -c search_path=pg_catalog' \
    db psql -X -q -At -v ON_ERROR_STOP=1 -d "$KZ_DB_NAME" 2>/dev/null
}

# \password makes psql compute the SCRAM hash itself: the plain password never reaches the database
# or its log. It is read from the same input, twice. All four or none.
kz_passwords_sql() {
  printf 'begin;\n'
  printf '\\password %s\n%s\n%s\n' \
    krajozbior_owner "$KZ_OWNER_PW" "$KZ_OWNER_PW" \
    krajozbior_app "$1" "$1" \
    krajozbior_auth "$2" "$2" \
    krajozbior_ops "$KZ_OPS_PW" "$KZ_OPS_PW"
  printf 'commit;\n\\echo %s\n' "$KZ_PASSWORDS_SET"
}

# Signs in like the application: over the network, with a password. Returns 0 when the database takes
# the password, 1 when it refuses it, 2 when there is no clear answer.
kz_db_login() {
  local out
  if out="$(PGPASSWORD="$2" timeout -k 5 30 docker exec -e PGPASSWORD "$KZ_PROJECT-db-1" \
    psql -X -w -At -c 'select 1' "host=db user=$1 dbname=$KZ_DB_NAME connect_timeout=10" 2>&1 </dev/null)"; then
    return 0
  fi
  case "$out" in *"password authentication failed"*) return 1 ;; esac
  return 2
}

# Signs in with a random password. Returns 0 when the database refuses it, 1 when it takes it (then
# no other sign-in proves anything), 2 when there is no clear answer.
kz_db_refuses_wrong() {
  local login=0
  kz_db_login krajozbior_app "$(kz_secret)" || login=$?
  case "$login" in
    0) kz_step "$KZ_WRONG_ACCEPTED"; return 1 ;;
    1) return 0 ;;
  esac
  kz_step "nie udalo sie sprawdzic, czy baza odrzuca zle haslo"
  return 2
}

# Restarts the database and waits until it answers. The restart ends every connection, also one that
# was opened with an old password or has not finished signing in yet (the list of connections does
# not show those), and it runs nothing stored in the database.
kz_db_restart() {
  local login end
  KZ_TIMEOUT=120 kz_quiet kz_compose restart -t 60 db || return 1
  end=$((SECONDS + KZ_DB_WAIT))
  while :; do
    login=0
    kz_db_login krajozbior_app "$1" || login=$?
    [ "$login" = "2" ] || return 0
    [ "$SECONDS" -lt "$end" ] || return 1
    sleep 1
  done
}

# Returns 0 done, 5 nothing changed, 8 the passwords are changed but the service does not work, 9 not
# known whether they are changed. There is no way back to the old passwords: they may have leaked.
# The same command again repairs every state, because the superuser over the socket needs none of
# them. Called in a condition (set -e is off), so every step is checked here.
kz_passwords_swap() {
  local app auth session out role confirmed=0 status=0 login=0 password_re='^[A-Za-z0-9]{16,128}$'
  [[ "${KZ_OWNER_PW:-}" =~ $password_re ]] && [[ "${KZ_OPS_PW:-}" =~ $password_re ]] ||
    { kz_step "brak nowych hasel z komputera"; return 5; }
  kz_timers_quiet || return 5
  if ! KZ_TIMEOUT=60 kz_compose config -q >/dev/null 2>&1; then
    kz_step "plik srodowiska na serwerze ma blad albo Docker nie odpowiada; napisz agentowi: plik srodowiska"
    return 5
  fi
  [ "$(printf 'select 1;\n' | kz_db_admin)" = "1" ] || { kz_step "baza nie odpowiada"; return 5; }
  app="$(kz_secret)"
  auth="$(kz_secret)"
  session="$(kz_secret 32)"
  [[ "$app$auth$session" =~ ^[0-9a-f]{160}$ ]] || { kz_step "nie udalo sie wylosowac hasel"; return 5; }

  # From here on the mode ends also without the owner's window (lost connection, Ctrl+C).
  trap '' HUP PIPE INT
  # The whole new file first: a full disk must stop the change before the database, not after it.
  kz_env_prepare \
    KRAJOZBIOR_APP_DB_PASSWORD "$app" \
    KRAJOZBIOR_AUTH_DB_PASSWORD "$auth" \
    DATABASE_URL "postgres://krajozbior_app:$app@$KZ_DB_HOST/$KZ_DB_NAME" \
    DATABASE_AUTH_URL "postgres://krajozbior_auth:$auth@$KZ_DB_HOST/$KZ_DB_NAME" \
    BETTER_AUTH_SECRET "$session" || return 5

  out="$(kz_passwords_sql "$app" "$auth" 2>/dev/null | kz_db_admin)" || true
  [[ "$out" != *"$KZ_PASSWORDS_SET"* ]] || confirmed=1
  kz_step "uruchamiam baze od nowa, zeby zerwac wszystkie dawne polaczenia"
  if ! kz_db_restart "$app"; then
    kz_step "baza nie wstala po restarcie albo nie udalo sie jej zrestartowac"
    status=8
  fi
  if [ "$confirmed" = "0" ]; then
    # Nothing of this change works in the database after the restart, so the new password tells what
    # happened, provided that the database checks passwords at all.
    [ "$status" = "0" ] || return 9
    kz_db_refuses_wrong || return 9
    kz_db_login krajozbior_app "$app" || login=$?
    case "$login" in
      0) ;;
      1) kz_step "baza nie przyjela nowych hasel"; return 5 ;;
      *) return 9 ;;
    esac
  fi
  kz_step "hasla w bazie zmienione; wylogowuje wszystkich i uruchamiam aplikacje od nowa (do 3 minut)"

  # The old cookies stop working with the new session secret anyway; this also ends the waiting codes.
  out="$(kz_sign_out "$auth")" || out=""
  if [[ "$out" =~ ^([0-9]+)\|([0-9]+)$ ]]; then
    kz_step "zakonczone sesje: ${BASH_REMATCH[1]}, uniewaznione kody logowania: ${BASH_REMATCH[2]}"
  else
    kz_step "nie udalo sie skasowac dawnych sesji i kodow logowania"
    status=8
  fi
  mv -f "$KZ_ENV.part" "$KZ_ENV" || { kz_step "nie udalo sie podmienic pliku srodowiska"; return 8; }
  kz_recreate_app || { kz_step "aplikacja nie wstala z nowymi haslami"; status=8; }

  # The health check of the application uses one role only, so all four are checked here.
  for role in "${KZ_DB_ROLES[@]}"; do
    case "$role" in
      krajozbior_owner) out="$KZ_OWNER_PW" ;;
      krajozbior_app) out="$app" ;;
      krajozbior_auth) out="$auth" ;;
      krajozbior_ops) out="$KZ_OPS_PW" ;;
    esac
    kz_db_login "$role" "$out" || { kz_step "rola $role nie loguje sie nowym haslem"; status=8; }
  done
  # Without this the check above would prove nothing on a database that takes every password.
  kz_db_refuses_wrong || status=8
  return "$status"
}

kz_mode_wymien_hasla() {
  kz_require_initialized
  local status=0
  kz_passwords_swap || status=$?
  case "$status" in
    0) kz_step "GOTOWE: hasla wymienione, wszyscy wylogowani" ;;
    5) kz_step "nic sie nie zmienilo (kod 5)" ;;
    8) kz_step "hasla sa zmienione, ale nie wszystko dziala (kod 8)" ;;
    *) kz_step "nie wiadomo, czy hasla sie zmienily (kod $status)" ;;
  esac
  [ "$status" = "0" ] || exit "$status"
}

# Without the mark -Commit starts Caddy only behind the gate. A mark that cannot be removed (a disk
# in the read-only mode) must not stop the closing; it no longer counts then (kz_is_opened).
kz_unmark_opened() {
  rm -f "$KZ_STATE/opened" || kz_step "nie udalo sie usunac znacznika otwarcia ($KZ_STATE/opened)"
}

# Emergency closing. The service no longer counts as open in every case (kz_is_opened), so from now
# on -Commit starts Caddy only with the gate and expects 401, whatever happens next. The site must
# really ask for the password; when the gate cannot be written or does not work, Caddy is stopped
# (exit 4).
kz_mode_zamknij() {
  kz_require_initialized
  [ -n "${KZ_GATE_PW:-}" ] || kz_fail "brak hasla bramki Caddy; nic nie zmieniono, serwis nadal otwarty, jesli byl otwarty"
  # Once started, the closing ends also without the owner's window (lost connection, Ctrl+C).
  trap '' HUP PIPE
  if KZ_TIMEOUT=60 kz_gate_write "$KZ_GATE_PW"; then
    kz_unmark_opened
    rm -f "$KZ_CLOSED_NOTE" || true
    # deploy.ps1 shows the password to the owner after this line.
    kz_step "bramka hasla Caddy wlaczona"
    if kz_apply_gate && kz_gate_asks; then
      kz_step "GOTOWE: serwis zamkniety haslem"
      return 0
    fi
    kz_step "strona nie pyta o haslo, wiec zatrzymuje Caddy"
  else
    kz_unmark_opened
    { mkdir -p "$KZ_RUN" && : >"$KZ_CLOSED_NOTE"; } 2>/dev/null || true
    kz_step "hasla nie zalozono, wiec zatrzymuje Caddy; po usunieciu przyczyny uruchom -Zamknij jeszcze raz"
  fi
  kz_stop_proxy || kz_fail "$KZ_MAYBE_OPEN"
  kz_step "strona jest calkiem wylaczona (Caddy zatrzymany)"
  exit 4
}

# Puts the gate back after a failed or interrupted opening. When the site still does not ask for the
# password, it is turned off. Uses `gate` and `kept` of kz_mode_otworz.
kz_close_again() {
  # Also a mark that was just written, or half-written on a full disk.
  kz_unmark_opened
  if [ -s "$gate" ]; then
    # -Zamknij wrote a new one in the meantime: its password is the one the owner has.
    rm -f "$kept" || true
  else
    # When the gate cannot come back, go on: kz_stop_open_site then turns the site off.
    [ ! -f "$kept" ] || mv -f "$kept" "$gate" || kz_step "nie udalo sie przywrocic bramki hasla"
  fi
  kz_apply_gate || true
  local stopped=0
  kz_stop_open_site 6 || stopped=$?
  [ "$stopped" != "2" ] || kz_fail "$KZ_MAYBE_OPEN"
}

# TERM or INT while the gate is put aside. A service that was open before stays open.
kz_otworz_interrupted() {
  trap '' INT TERM
  if [ "$was_opened" = "0" ]; then
    kz_step "otwieranie przerwane; przywracam haslo"
    kz_close_again
  fi
  exit 143
}

# The gate is only put aside until the site answers without it. When it does not, the gate comes
# back, so the service stays closed and a fix can still be deployed with -Commit.
kz_mode_otworz() {
  kz_require_initialized
  kz_step "bramka tekstow prawnych (npm run legal:final)"
  if ! kz_ops legal:final; then
    kz_fail "teksty prawne maja znaczniki robocze; serwis zostaje za haslem"
  fi
  # As in -Zamknij: from here on the mode ends also without the owner's window.
  trap '' HUP PIPE
  local gate="$KZ_GATE_DIR/gate.caddy" kept="$KZ_GATE_DIR/gate.kept" was_opened=0
  # Before the gate is put aside: a mark that -Zamknij could not remove must not count.
  ! kz_is_opened || was_opened=1
  # And it must be gone: with it a run killed after the next step would leave a service that counts
  # as open (docs#124).
  if [ "$was_opened" = "0" ] && ! rm -f "$KZ_STATE/opened"; then
    kz_fail "nie udalo sie usunac starego znacznika otwarcia ($KZ_STATE/opened); serwis zostaje zamkniety"
  fi
  trap kz_otworz_interrupted INT TERM
  [ ! -f "$gate" ] || mv -f "$gate" "$kept"
  # Always: when an earlier attempt removed the file but the reload failed, a repeat must
  # still reload (review F-K4, S3).
  # Without the mark the service would stay open and count as closed, so it belongs to the condition.
  if kz_apply_gate && kz_wait_http / 200 12 && kz_state_set opened "$(date -u +%FT%TZ)"; then
    trap - INT TERM
    rm -f "$kept" "$KZ_CLOSED_NOTE"
    kz_step "GOTOWE: serwis otwarty"
    return 0
  fi
  if [ "$was_opened" = "1" ]; then
    rm -f "$kept"
    kz_fail "serwis byl juz otwarty, ale strona glowna nie odpowiada 200 albo nie udalo sie zapisac znacznika otwarcia. Uruchom -Diagnoza i napisz agentowi"
  fi
  kz_step "strona glowna nie odpowiada 200 po zdjeciu hasla albo nie udalo sie zapisac znacznika otwarcia; przywracam haslo"
  kz_close_again
  kz_fail "serwis zostaje zamkniety. Popraw przyczyne (-Commit), potem powtorz -Otworz"
}

kz_mode_odtworz() {
  kz_require_initialized
  [ -n "${KZ_RESTORE_KEY:-}" ] || kz_fail "brak klucza kopii"
  local dump
  dump="$(kz_list_backups | sed -n 1p)"
  [ -n "$dump" ] || kz_fail "brak kopii do odtworzenia"
  (umask 077 && printf '%s\n' "$KZ_RESTORE_KEY" >"$KZ_RUN/restore.key")
  unset KZ_RESTORE_KEY
  kz_step "odtwarzam $(basename "$dump") do jednorazowego kontenera bez sieci"
  if kz_restore_check "$dump" "$KZ_RUN/restore.key"; then
    # Photo archives (E4-0b2): file counts only, nothing is unpacked. No archive is not an error.
    kz_media_chain_report "$KZ_RUN/restore.key" || {
      rm -f "$KZ_RUN/restore.key"
      kz_fail "odczyt archiwum zdjec nieudany (zly klucz albo uszkodzone archiwum)"
    }
    rm -f "$KZ_RUN/restore.key"
    kz_step "GOTOWE: kopia odtworzona kluczem wlasciciela (K-8, K-19)"
  else
    rm -f "$KZ_RUN/restore.key"
    kz_fail "odtworzenie nieudane; krok i powod sa wyzej (przy odszyfrowaniu: zly klucz, uszkodzona kopia albo za malo pamieci lub czasu: limit 2 GB i 30 minut)"
  fi
}

# --- import (spec 5.6, F-K6) ---------------------------------------------------------------

# Removes the one-time folder of this run (only a folder under imports/run-*).
kz_import_clear() {
  case "$KZ_IMPORT_DIR" in
    "$KZ_IMPORTS"/run-*) rm -rf -- "$KZ_IMPORT_DIR" ;;
  esac
  KZ_IMPORT_DIR=""
}

# The code on the server must know the server mode of catalog:import (F-K6). It is the code of
# the running version (no checkout here), so an older deployment refuses before anything runs.
kz_require_import_support() {
  grep -q -- '--confirm-host' "$KZ_SRC/scripts/catalog-import.ts" 2>/dev/null ||
    kz_fail "dzialajaca wersja nie umie wgrywac na serwer (F-K6). Najpierw wdroz commit z F-K6 (-Commit <sha>); nic nie wgrano"
  # The publication on the server (D-68) needs a running version that allows it; an older one
  # would refuse it only after the file is on the server.
  if [ "${KZ_IMPORT_PUBLISH:-}" = "1" ]; then
    grep -q -- 'server-publish' "$KZ_SRC/scripts/catalog-import.ts" 2>/dev/null ||
      kz_fail "dzialajaca wersja nie umie publikowac z pliku na serwerze (D-68). Najpierw wdroz nowszy commit (-Commit <sha>); nic nie wgrano"
  fi
}

kz_import_check_inputs() {
  local name_re='^[A-Za-z0-9][A-Za-z0-9._-]{0,100}-public\.ndjson$'
  local slug_re='^[a-z0-9]+(-[a-z0-9]+)*$'
  case "${KZ_IMPORT_PHASE:-}" in preview | apply) ;; *) kz_fail "nieznana faza wgrywania" ;; esac
  case "${KZ_IMPORT_PUBLISH:-}" in "" | 1) ;; *) kz_fail "nieznana wartosc przelacznika publikacji; nic nie wgrano" ;; esac
  [[ "${KZ_IMPORT_NAME:-}" =~ $name_re ]] || kz_fail "zla nazwa pliku (oczekiwane <nazwa>-public.ndjson); nic nie wgrano"
  [[ "${KZ_IMPORT_SHA256:-}" =~ ^[0-9a-f]{64}$ ]] || kz_fail "brak skrotu SHA-256 pliku; nic nie wgrano"
  [ -n "${KZ_IMPORT_B64:-}" ] || kz_fail "brak tresci pliku; nic nie wgrano"
  [[ "${KZ_ORG_SLUG:-}" =~ $slug_re ]] || kz_fail "nieprawidlowy slug organizacji; nic nie wgrano"
  [ -n "${KZ_CURATOR_EMAIL:-}" ] && [ -n "${KZ_REASON:-}" ] && [ -n "${KZ_SITE_HOST:-}" ] ||
    kz_fail "brak adresu kuratora, powodu albo nazwy hosta; nic nie wgrano"
}

# Writes the file into a one-time folder and checks its SHA-256 against the owner's computer.
# imports/ stays 700 (deploy); the run folder 755 and the file 644, because the `ops` container
# runs as `node` and sees only the mounted run folder (read-only).
kz_import_prepare() {
  local file sum
  mkdir -p "$KZ_IMPORTS"
  chmod 700 "$KZ_IMPORTS"
  # Leftovers of an earlier run killed in the middle (KILL signal, server restart): there is one
  # operator, so no other run can be using them.
  find "$KZ_IMPORTS" -mindepth 1 -maxdepth 1 -type d -name 'run-*' -exec rm -rf -- {} + 2>/dev/null || true
  KZ_IMPORT_DIR="$KZ_IMPORTS/run-$(date -u +%Y%m%d-%H%M%S)-$$"
  mkdir -m 755 "$KZ_IMPORT_DIR"
  file="$KZ_IMPORT_DIR/$KZ_IMPORT_NAME"
  if ! (umask 022 && printf '%s' "$KZ_IMPORT_B64" | base64 -d >"$file"); then
    kz_import_clear
    kz_fail "nie udalo sie zapisac pliku na serwerze; nic nie wgrano"
  fi
  sum="$(sha256sum "$file" | cut -d' ' -f1)"
  if [ "$sum" != "$KZ_IMPORT_SHA256" ]; then
    kz_import_clear
    kz_fail "plik na serwerze rozni sie od pliku z komputera (SHA-256); nic nie wgrano"
  fi
  chmod 644 "$file"
}

kz_import_run() {
  local -a args=(--target server --confirm-host "$KZ_SITE_HOST" --profile public
    --file "/imports/$KZ_IMPORT_NAME" --org-slug "$KZ_ORG_SLUG" --curator-email "$KZ_CURATOR_EMAIL")
  if [ "$KZ_IMPORT_PHASE" = "preview" ]; then
    args+=(--dry-run)
  else
    args+=(--operator wlasciciel --reason "$KZ_REASON")
  fi
  # D-68: the preview lists the collections to publish, the load publishes them (same rules as
  # locally; the command keeps the audit and requires the operator and reason for the write).
  if [ "${KZ_IMPORT_PUBLISH:-}" = "1" ]; then
    args+=(--publish)
  fi
  kz_ops catalog:import -v "$KZ_IMPORT_DIR:/imports:ro" -- "${args[@]}"
}

kz_mode_import() {
  kz_require_initialized
  kz_require_import_support
  kz_import_check_inputs
  kz_import_prepare
  local publish="${KZ_IMPORT_PUBLISH:-}"
  if [ "$KZ_IMPORT_PHASE" = "preview" ] && [ "$publish" = "1" ]; then
    kz_step "podglad wgrania i publikacji $KZ_IMPORT_NAME do organizacji $KZ_ORG_SLUG (nic nie zapisuje)"
  elif [ "$KZ_IMPORT_PHASE" = "preview" ]; then
    kz_step "podglad wgrania $KZ_IMPORT_NAME do organizacji $KZ_ORG_SLUG (nic nie zapisuje)"
  elif [ "$publish" = "1" ]; then
    kz_step "wgranie szkicow i publikacja kolekcji z $KZ_IMPORT_NAME do organizacji $KZ_ORG_SLUG (wpisy w dzienniku operacji)"
  else
    kz_step "wgranie szkicow z $KZ_IMPORT_NAME do organizacji $KZ_ORG_SLUG (wpisy w dzienniku operacji)"
  fi
  local status=0
  kz_import_run || status=$?
  kz_import_clear
  kz_step "plik usuniety z serwera"
  case "$status" in
    0)
      if [ "$KZ_IMPORT_PHASE" = "preview" ]; then
        kz_step "GOTOWE: podglad (nic nie zapisano)"
      elif [ "$publish" = "1" ]; then
        kz_step "GOTOWE: szkice wgrane, kolekcje z publish: true opublikowane"
      else
        kz_step "GOTOWE: szkice wgrane"
      fi ;;
    2) kz_fail "plik odrzucony (kod 2): bledy w pliku albo miejsca spoza pliku, ktorych nie ma w bazie; nic nie wgrano" ;;
    3) kz_fail "odmowa (kod 3): organizacja, konto kuratora, nazwa hosta albo czesc kolekcji odrzucona; gdy wyzej jest 'Wgrane czesciowo', czesc szkicow juz jest na serwerze (to samo wgranie mozna powtorzyc po usunieciu przyczyny)" ;;
    *) kz_fail "wgrywanie nieudane (kod $status); dane zapisane wczesniej zostaja, to samo wgranie mozna powtorzyc" ;;
  esac
}

# --- aktualnosci (spec E7-R, 14.4, E7-R2b) -----------------------------------------------------
# Same transport as import (kz_import_prepare: base64 + SHA-256 in the payload, one-time folder
# under imports/ mounted read-only into `ops`, removed by kz_import_clear and the EXIT trap).
# Differences: no organisation or curator (the command takes only the editorial organisations),
# only the ops role password, one transaction for the whole file, so exit code 2 and 3 mean
# "nothing changed" and are passed on as they are (wdroz.ps1 shows them in yellow).

# The running version must have the command (it is the code of the running version, no checkout
# here), so an older deployment refuses before anything runs and this mode can be merged before
# the command itself exists.
kz_require_news_support() {
  grep -q '"news:import"' "$KZ_SRC/package.json" 2>/dev/null ||
    kz_fail "dzialajaca wersja nie ma polecenia news:import. Najpierw wdroz commit z poleceniem news:import (-Commit <sha>); nic nie wgrano"
  # The first version of the command may lack the server mode (as -Import checks for catalog-import).
  grep -q -- '--confirm-host' "$KZ_SRC/scripts/news-import.ts" 2>/dev/null ||
    kz_fail "polecenie news:import dzialajacej wersji nie obsluguje trybu serwera (--confirm-host). Najpierw wdroz nowszy commit (-Commit <sha>); nic nie wgrano"
}

# Arguments that name the target of news:import. On the server the command needs the explicit
# server mode with the confirmed host; prints nothing and fails when the host name is not valid.
# showcase.sh replaces this function (the showcase database is local, the container is not
# production, so the command runs without them).
kz_news_target_args() {
  local host_re='^([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$'
  [[ "${KZ_SITE_HOST:-}" =~ $host_re ]] || return 1
  printf '%s\n' "--target server --confirm-host $KZ_SITE_HOST"
}

kz_news_check_inputs() {
  local name_re='^aktualnosci-[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.ndjson$'
  case "${KZ_IMPORT_PHASE:-}" in preview | apply) ;; *) kz_fail "nieznana faza wgrywania" ;; esac
  [[ "${KZ_IMPORT_NAME:-}" =~ $name_re ]] || kz_fail "zla nazwa pliku (oczekiwane aktualnosci-<nazwa>.ndjson); nic nie wgrano"
  [[ "${KZ_IMPORT_SHA256:-}" =~ ^[0-9a-f]{64}$ ]] || kz_fail "brak skrotu SHA-256 pliku; nic nie wgrano"
  [ -n "${KZ_IMPORT_B64:-}" ] || kz_fail "brak tresci pliku; nic nie wgrano"
  [ -n "${KZ_REASON:-}" ] || kz_fail "brak powodu do dziennika operacji; nic nie wgrano"
  kz_news_target_args >/dev/null || kz_fail "brak nazwy hosta serwisu; nic nie wgrano"
}

kz_news_run() {
  local target
  local -a target_args=() args=()
  target="$(kz_news_target_args)"
  read -r -a target_args <<<"$target"
  args=(--file "/imports/$KZ_IMPORT_NAME" ${target_args[@]+"${target_args[@]}"})
  if [ "$KZ_IMPORT_PHASE" = "preview" ]; then
    args+=(--dry-run)
  else
    args+=(--operator wlasciciel --reason "$KZ_REASON")
  fi
  kz_ops news:import -v "$KZ_IMPORT_DIR:/imports:ro" -- "${args[@]}"
}

kz_mode_aktualnosci() {
  kz_require_initialized
  kz_require_news_support
  kz_news_check_inputs
  kz_import_prepare
  if [ "$KZ_IMPORT_PHASE" = "preview" ]; then
    kz_step "podglad aktualnosci z $KZ_IMPORT_NAME (nic nie zapisuje)"
  else
    kz_step "wgranie aktualnosci z $KZ_IMPORT_NAME (caly plik albo nic; wpisy w dzienniku operacji)"
  fi
  local status=0
  kz_news_run || status=$?
  kz_import_clear
  kz_step "plik usuniety z serwera"
  case "$status" in
    0)
      if [ "$KZ_IMPORT_PHASE" = "preview" ]; then kz_step "GOTOWE: podglad (nic nie zapisano)"; else kz_step "GOTOWE: aktualnosci wgrane"; fi ;;
    # Not failures of the script: their own exit statuses (the EXIT trap still cleans up), so
    # wdroz.ps1 says what happened and that nothing changed.
    2)
      kz_step "plik odrzucony (kod 2): bledy w pliku; nic sie nie zmienilo"
      exit 2 ;;
    3)
      kz_step "odmowa (kod 3): niedozwolona zmiana stanu, zle powiazanie, za duzo aktualnosci albo ustawienia serwera (nazwa hosta); nic sie nie zmienilo"
      exit 3 ;;
    *) kz_fail "wgrywanie aktualnosci nieudane (kod $status); plik jest zapisywany w calosci albo wcale, to samo wgranie mozna powtorzyc" ;;
  esac
}

# --- zdjecia (spec 5.11.5, E4-2z) ---------------------------------------------------------

# The running version must have the command and the photo volume of the `ops` service (it is the
# code of the running version, no checkout here), so an older deployment refuses before anything runs.
kz_require_photos_support() {
  grep -q '"photos:fetch"' "$KZ_SRC/package.json" 2>/dev/null ||
    kz_fail "dzialajaca wersja nie ma polecenia photos:fetch. Najpierw wdroz commit z E4-2a (-Commit <sha>); nic nie pobrano"
  grep -q 'MEDIA_ROOT' "$KZ_SRC/deploy/compose.yaml" 2>/dev/null ||
    kz_fail "dzialajaca wersja nie ma wolumenu zdjec (E4-0b1). Najpierw wdroz commit z wolumenem (-Commit <sha>); nic nie pobrano"
}

kz_photos_check_inputs() {
  [ -n "${KZ_REASON:-}" ] || kz_fail "brak powodu do dziennika operacji; nic nie pobrano"
  if [ -n "${KZ_PHOTO_LIMIT:-}" ]; then
    [[ "$KZ_PHOTO_LIMIT" =~ ^[0-9]{1,4}$ ]] && [ "$KZ_PHOTO_LIMIT" -ge 1 ] && [ "$KZ_PHOTO_LIMIT" -le 5000 ] ||
      kz_fail "nieprawidlowy limit zdjec (1-5000); nic nie pobrano"
  fi
}

kz_mode_zdjecia() {
  kz_require_initialized
  kz_require_photos_support
  kz_photos_check_inputs
  local -a args=(--operator wlasciciel --reason "$KZ_REASON")
  [ -z "${KZ_PHOTO_LIMIT:-}" ] || args+=(--limit "$KZ_PHOTO_LIMIT")
  [ "${KZ_PHOTO_RETRY_FAILED:-}" != "1" ] || args+=(--retry-failed)
  [ "${KZ_PHOTO_REFETCH_MISSING:-}" != "1" ] || args+=(--refetch-missing)
  [ "${KZ_PHOTO_REGEN_OG:-}" != "1" ] || args+=(--regen-og)
  kz_step "pobieranie zdjec z Wikimedia Commons (wpis w dzienniku operacji; moze potrwac kilka minut)"
  local status=0
  kz_ops photos:fetch -- "${args[@]}" || status=$?
  case "$status" in
    0) kz_step "GOTOWE: pobieranie zakonczone (liczby w podsumowaniu)" ;;
    2) kz_fail "bledne argumenty polecenia (kod 2); nic nie pobrano" ;;
    # Not a failure: its own exit status (the EXIT trap still cleans up), so wdroz.ps1 says "ZAJETE".
    3)
      kz_step "poprzednie pobieranie jeszcze trwa (kod 3); poczekaj 10 minut i uruchom ponownie"
      exit 3 ;;
    *) kz_fail "pobieranie nieudane (kod $status); pobrane wczesniej zdjecia zostaja, to samo polecenie mozna powtorzyc" ;;
  esac
}

# --- potwierdz-ubytek (D-86 pt 5) -----------------------------------------------------------

# Exit 3: refused, nothing changed.
kz_loss_refused() {
  kz_step "odmowa (kod 3): $1; nic sie nie zmienilo"
  exit 3
}

# After a loss of photos the nightly backup raises the alarm every night (kz_media_archive). When they
# were deleted on purpose, this mode makes the present number of files the one to compare with, and the
# next archive a full one, so that one becomes the last good copy and the older copies go by the usual
# rules. No copy is deleted here. The same way out when the number was lost. Never at the same time as
# the nightly backup.
# Two connections: KZ_IMPORT_PHASE=preview prints the numbers and changes nothing, apply confirms only
# the number that the owner saw (KZ_LOSS_FILES). Exit 4: it is another one now, nothing changed.
kz_mode_potwierdz_ubytek() {
  kz_require_initialized
  case "${KZ_IMPORT_PHASE:-}" in
    preview) ;;
    apply)
      [[ "${KZ_LOSS_FILES:-}" =~ ^[1-9][0-9]{0,8}$ ]] ||
        kz_fail "brak liczby plikow z podgladu; nic sie nie zmienilo" ;;
    *) kz_fail "nieznana faza potwierdzania ubytku; nic sie nie zmienilo" ;;
  esac
  # The nightly backup waits for the lock longer than this one container can work.
  local KZ_MEDIA_TIMEOUT=300 files before locked=0
  kz_media_lock 0 || locked=$?
  case "$locked" in
    1)
      kz_step "$KZ_BUSY: nocna kopia"
      kz_step "nic sie nie zmienilo (kod 5)"
      exit 5 ;;
    2) kz_fail "nie da sie sprawdzic, czy trwa nocna kopia; nic sie nie zmienilo" ;;
  esac
  kz_media_volume_exists || kz_loss_refused "nie ma wolumenu zdjec"
  files="$(set -o pipefail && kz_media_sh count | tr -dc '0-9')" || files=""
  [ -n "$files" ] || kz_fail "nie udalo sie policzyc plikow zdjec; nic sie nie zmienilo"
  [ "$files" != 0 ] || kz_loss_refused "nie ma ani jednego pliku zdjecia, a pustego wolumenu nie da sie potwierdzic"
  before="$(kz_media_reference)"
  if [ -n "$before" ]; then
    if ! kz_media_loss "$before" "$files" >/dev/null; then
      kz_step "nie ma ubytku do potwierdzenia (plikow teraz: $files, do porownania: $before); nic sie nie zmienilo"
      return 0
    fi
  elif [ -z "$(kz_media_latest_chain)" ]; then
    kz_step "nie ma jeszcze zadnej kopii zdjec, wiec nie ma czego potwierdzac; nic sie nie zmienilo"
    return 0
  fi
  if [ "$KZ_IMPORT_PHASE" = "preview" ]; then
    # deploy.ps1 reads this line (Get-LossPreview).
    if [ -n "$before" ]; then
      kz_step "plikow zdjec w ostatniej dobrej kopii: $before, teraz: $files, brakuje: $((before - files))"
    else
      kz_step "plikow zdjec w ostatniej dobrej kopii: nie wiadomo ile, teraz: $files"
    fi
    kz_step "GOTOWE: podglad (nic nie zapisano)"
    return 0
  fi
  if [ "$files" != "$KZ_LOSS_FILES" ]; then
    kz_step "liczba plikow zdjec zmienila sie od podgladu (w podgladzie: $KZ_LOSS_FILES, teraz: $files); nic sie nie zmienilo (kod 4)"
    exit 4
  fi
  # First the marker: when the second step fails, the next archive is only a full one with an alarm.
  rm -f "$KZ_STATE/media-chain-head" || kz_fail "nie udalo sie zapisac zmiany; ubytek nie jest potwierdzony"
  kz_media_state_set media-file-count "$files" ||
    kz_fail "nie udalo sie zapisac liczby plikow; ubytek nie jest potwierdzony"
  kz_step "plikow do porownania: bylo ${before:-nie wiadomo ile}, jest $files"
  # deploy.ps1 looks for this text.
  kz_step "GOTOWE: ubytek zdjec potwierdzony, zadnej kopii nie usunieto"
}

# --- jury (demo access to the curator panel: one organisation per person) -------------------
# Every person of the jury gets the curator role on their own address in an organisation of
# their own. The slug is computed HERE from a salt kept on the server and the address; it is never
# read from the connection text, and every slug is checked against the one fixed pattern before it
# reaches ops:curator, so this mode cannot name any other organisation (the editorial one included).
# The report reads the database with one fixed query, read-only, as the superuser over the socket
# inside the db container (the ops role has no access to collections): nothing from the input is
# part of the query.

KZ_JURY_EMAIL_RE='^[A-Za-z0-9._%+][A-Za-z0-9._%+-]*@([A-Za-z0-9-]+\.)+[A-Za-z]{2,63}$'
KZ_JURY_SLUG_RE='^pokaz-jury-[0-9a-f]{12}$'

KZ_JURY_REPORT_SQL="$(
  cat <<'SQL'
select line from (
  select 0 as part, o.slug as org, null::timestamptz as at,
    'organizacja | ' || o.slug || ' | ' || o.status || ' | utworzona '
      || to_char(o.created_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI') || ' UTC' as line
  from public.organizations o
  where o.slug like 'pokaz-jury-%'
  union all
  select 1, o.slug, null,
    'czlonek | ' || o.slug || ' | organizacja ' || o.status || ' | '
      || left(split_part(u.email, '@', 1), 1) || '***@' || left(split_part(u.email, '@', 2), 1) || '***'
      || ' | od ' || to_char(m.created_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI') || ' UTC'
  from public.organizations o
  join public.organization_members m on m.organization_id = o.id
  join auth.users u on u.id = m.user_id
  where o.slug like 'pokaz-jury-%'
  union all
  select 2, o.slug, c.updated_at,
    'kolekcja | ' || o.slug || ' | "' || left(translate(regexp_replace(c.title,
      '[\x01-\x1f\x7f-\x9f\x200b-\x200f\x202a-\x202e\x2066-\x2069\xfeff]', ' ', 'g'), '|"', '/'''), 80)
      || '" | ' || c.status
      || ' | pierwsza publikacja ' || coalesce(to_char(c.first_published_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI') || ' UTC', 'brak')
      || ' | ostatnia ' || coalesce(to_char(c.published_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI') || ' UTC', 'brak')
      || ' | zmiana ' || to_char(c.updated_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI') || ' UTC'
  from public.organizations o
  join public.collections c on c.organization_id = o.id
  where o.slug like 'pokaz-jury-%'
  union all
  select 9, 'zzz', null,
    'razem | organizacji ' || (select count(*) from public.organizations where slug like 'pokaz-jury-%')
      || ' | czlonkow ' || (select count(*) from public.organization_members m
          join public.organizations o on o.id = m.organization_id where o.slug like 'pokaz-jury-%')
      || ' | kolekcji ' || (select count(*) from public.collections c
          join public.organizations o on o.id = c.organization_id where o.slug like 'pokaz-jury-%')
      || ' | opublikowanych ' || (select count(*) from public.collections c
          join public.organizations o on o.id = c.organization_id
          where o.slug like 'pokaz-jury-%' and c.status = 'published')
) rows
order by (part = 9), org, part, at desc nulls last
SQL
)"

KZ_JURY_SLUGS_SQL="select slug from public.organizations where slug like 'pokaz-jury-%' order by slug"

# One read-only query in the db container. Prints the rows; the caller masks and filters them.
kz_jury_psql() {
  kz_compose exec -T -u postgres -e "PGOPTIONS=-c default_transaction_read_only=on${KZ_JURY_PGEXTRA:-}" \
    db psql -X -At -v ON_ERROR_STOP=1 -d "$KZ_DB_NAME" -c "$1"
}

kz_jury_check_inputs() {
  case "${KZ_JURY_ACTION:-}" in
    grant | revoke | suspend | approve | report | suspend-all) ;;
    *) kz_fail "nieznana akcja trybu jury; nic nie zrobiono" ;;
  esac
  case "$KZ_JURY_ACTION" in
    grant | revoke | suspend | approve)
      [[ "${KZ_CURATOR_EMAIL:-}" =~ $KZ_JURY_EMAIL_RE ]] || kz_fail "nieprawidlowy adres e-mail; nic nie zrobiono"
      ;;
  esac
  if [ "$KZ_JURY_ACTION" != "report" ]; then
    [ -n "${KZ_REASON:-}" ] || kz_fail "brak powodu do dziennika operacji; nic nie zrobiono"
    case "$KZ_REASON" in
      *@*) kz_fail "powod do dziennika operacji nie moze zawierac znaku @; nic nie zrobiono" ;;
    esac
  fi
}

# Slug of the organisation of one address: pokaz-jury- + 12 hex of sha256(salt:address). The salt
# is drawn once on the server, so the slug does not reveal the address and the same address always
# gives the same slug (a repeated grant is harmless; revoke and suspend need no lookup).
kz_jury_slug() {
  # Only "grant" (second argument "create") draws the salt; the other actions refuse without it,
  # so a rebuilt server cannot silently get a new salt and slugs that match no organisation.
  local file="$KZ_STATE/jury-salt" salt hash
  if [ ! -s "$file" ]; then
    [ "${2:-}" = "create" ] || kz_fail "brak soli trybu jury ($file): na tym serwerze nikt jeszcze nie dostal dostepu pokazowego albo serwer odtworzono; nic sie nie zmienilo. Do zawieszenia wszystkich sol nie jest potrzebna." >&2
    mkdir -p "$KZ_STATE"
    (umask 077 && kz_secret 32 >"$file")
  fi
  salt="$(cat "$file")"
  # Called inside $( ): the message goes to stderr (the payload merges it into the output), because
  # standard output is the slug.
  [[ "$salt" =~ ^[0-9a-f]{64}$ ]] || kz_fail "zepsuty plik soli trybu jury ($file)" >&2
  hash="$(printf '%s:%s' "$salt" "${1,,}" | sha256sum | cut -c1-12)"
  [[ "pokaz-jury-$hash" =~ $KZ_JURY_SLUG_RE ]] || kz_fail "nie udalo sie wyliczyc sluga organizacji" >&2
  printf 'pokaz-jury-%s' "$hash"
}

# Runs ops:curator with the given arguments (arguments as separate words, never joined into one string) and says what the exit code means.
kz_jury_curator() {
  local done_text="$1" status=0
  shift
  kz_ops ops:curator -- "$@" || status=$?
  case "$status" in
    0) kz_step "GOTOWE: $done_text" ;;
    3)
      kz_step "odmowa (kod 3): np. konto z tym adresem nie istnieje (osoba najpierw loguje sie sama kodem z e-maila) albo organizacja nie istnieje; nic sie nie zmienilo"
      exit 3 ;;
    2) kz_fail "bledne argumenty polecenia (kod 2); nic sie nie zmienilo" ;;
    *) kz_fail "polecenie nieudane (kod $status); mozna je powtorzyc" ;;
  esac
}

kz_jury_report() {
  local out total
  local max=300
  kz_step "raport organizacji pokazowych (tylko odczyt, adresy zakryte)"
  out="$(kz_jury_psql "$KZ_JURY_REPORT_SQL")" || kz_fail "odczyt raportu nieudany"
  # The query has no row limit, so the "razem" line is always the true total; the list is cut here.
  total="$(printf '%s\n' "$out" | awk '!/^razem \| / && NF { n++ } END { print n + 0 }')"
  printf '%s\n' "$out" | awk -v max="$max" '/^razem \| / { r = r $0 "\n"; next } n < max { print } { n++ } END { printf "%s", r }' | kz_mask
  if [ "$total" -gt "$max" ]; then
    kz_step "pokazano $max z $total wierszy (reszta pominieta); liczby w wierszu razem sa pelne"
  fi
  kz_step "Cofniecie: -Jury -> 2 (zawies te osobe) albo 6 (zawies wszystkich). Odebranie dostepu (4) nie ukrywa kolekcji."
  kz_step "GOTOWE: raport"
}

kz_jury_suspend_all() {
  local out slug failed=0 count=0
  out="$(kz_jury_psql "$KZ_JURY_SLUGS_SQL")" || kz_fail "odczyt listy organizacji nieudany"
  while IFS= read -r slug; do
    [ -n "$slug" ] || continue
    if ! [[ "$slug" =~ $KZ_JURY_SLUG_RE ]]; then
      kz_step "pominieto organizacje o nieoczekiwanym slugu"
      continue
    fi
    count=$((count + 1))
    if kz_ops ops:curator -- suspend --org-slug "$slug" --reason "$KZ_REASON" --operator wlasciciel; then
      kz_step "zawieszona: $slug"
    else
      failed=$((failed + 1))
      kz_step "nie udalo sie zawiesic: $slug"
    fi
  done <<<"$out"
  [ "$failed" -eq 0 ] || kz_fail "nie zawieszono $failed z $count organizacji; mozna powtorzyc"
  kz_step "GOTOWE: zawieszono organizacji pokazowych: $count"
}

kz_mode_jury() {
  kz_require_initialized
  kz_jury_check_inputs
  local slug
  case "$KZ_JURY_ACTION" in
    grant)
      slug="$(kz_jury_slug "$KZ_CURATOR_EMAIL" create)"
      kz_step "nadanie dostepu pokazowego (organizacja $slug, wpis w dzienniku operacji)"
      kz_jury_curator "dostep nadany" grant --org-slug "$slug" --email="${KZ_CURATOR_EMAIL,,}" \
        --name "Pokaz jury ${slug: -6}" --kind other --reason "$KZ_REASON" --operator wlasciciel
      ;;
    revoke)
      slug="$(kz_jury_slug "$KZ_CURATOR_EMAIL")"
      kz_step "odebranie dostepu (organizacja $slug); kolekcje zostaja na stronie, do ukrycia sluzy zawieszenie"
      kz_jury_curator "dostep odebrany" revoke --org-slug "$slug" --email="${KZ_CURATOR_EMAIL,,}" \
        --reason "$KZ_REASON" --operator wlasciciel
      ;;
    suspend)
      slug="$(kz_jury_slug "$KZ_CURATOR_EMAIL")"
      kz_step "zawieszenie organizacji $slug (kolekcje znikaja ze strony)"
      kz_jury_curator "organizacja zawieszona" suspend --org-slug "$slug" --reason "$KZ_REASON" --operator wlasciciel
      ;;
    approve)
      slug="$(kz_jury_slug "$KZ_CURATOR_EMAIL")"
      kz_step "wznowienie organizacji $slug"
      kz_jury_curator "organizacja wznowiona" approve --org-slug "$slug" --reason "$KZ_REASON" --operator wlasciciel
      ;;
    report) kz_jury_report ;;
    suspend-all) kz_jury_suspend_all ;;
  esac
}

# --- cofnij-karty (legendary cards taken back after a reported mistake; E6-3c, W-2) ---------------
# `ops:revoke-cards` of the running version, in two connections: KZ_IMPORT_PHASE=preview runs it
# with --dry-run (the number of cards, nothing is written, no audit entry), apply runs it without.
# The event, the window and the reason come in the payload as secrets (base64, never in arguments
# of the owner's computer); only the ops role password reaches ops.env (kz_ops_env_vars). The
# command's exit codes are passed on: 2 input error, 3 refusal (unknown event or a draft), both
# "nothing changed".

KZ_CARDS_UUID_RE='^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$'
KZ_CARDS_MOMENT_RE='^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2}([.][0-9]+)?)?(Z|[+-][0-9]{2}:[0-9]{2})$'

# The running version must have the command AND its preview (--dry-run): without the preview the
# owner could not see the number before the deletion, so the mode refuses before anything runs.
kz_require_revoke_support() {
  grep -q '"ops:revoke-cards"' "$KZ_SRC/package.json" 2>/dev/null ||
    kz_fail "dzialajaca wersja nie ma polecenia ops:revoke-cards. Najpierw wdroz commit z poleceniem (-Commit <sha>); nic nie cofnieto"
  grep -q -- '--dry-run' "$KZ_SRC/src/features/events/application/ops-revoke-cards-command.ts" 2>/dev/null ||
    kz_fail "polecenie ops:revoke-cards dzialajacej wersji nie ma podgladu (--dry-run). Najpierw wdroz nowszy commit (-Commit <sha>); nic nie cofnieto"
}

kz_cards_check_inputs() {
  case "${KZ_IMPORT_PHASE:-}" in preview | apply) ;; *) kz_fail "nieznana faza cofania kart; nic nie cofnieto" ;; esac
  [[ "${KZ_CARDS_EVENT:-}" =~ $KZ_CARDS_UUID_RE ]] || kz_fail "zly identyfikator wydarzenia; nic nie cofnieto"
  [[ "${KZ_CARDS_FROM:-}" =~ $KZ_CARDS_MOMENT_RE ]] || kz_fail "zly poczatek przedzialu (data i godzina ze strefa); nic nie cofnieto"
  [[ "${KZ_CARDS_TO:-}" =~ $KZ_CARDS_MOMENT_RE ]] || kz_fail "zly koniec przedzialu (data i godzina ze strefa); nic nie cofnieto"
  [ -n "${KZ_CARDS_REASON:-}" ] || kz_fail "brak powodu do dziennika operacji; nic nie cofnieto"
  case "$KZ_CARDS_REASON" in
    *@*) kz_fail "powod do dziennika operacji nie moze zawierac znaku @; nic nie cofnieto" ;;
    *$'\n'* | *$'\r'*) kz_fail "powod do dziennika operacji nie moze miec kilku linii; nic nie cofnieto" ;;
  esac
}

kz_mode_cofnij_karty() {
  kz_require_initialized
  kz_require_revoke_support
  kz_cards_check_inputs
  local -a args=(--event-id "$KZ_CARDS_EVENT" --from "$KZ_CARDS_FROM" --to "$KZ_CARDS_TO"
    --reason "$KZ_CARDS_REASON" --operator wlasciciel)
  local status=0
  if [ "$KZ_IMPORT_PHASE" = "preview" ]; then
    kz_step "podglad cofniecia kart (liczy karty, niczego nie zapisuje)"
    args+=(--dry-run)
  else
    kz_step "cofniecie kart (jedna transakcja, wpis w dzienniku operacji bez osoby)"
  fi
  kz_ops ops:revoke-cards -- "${args[@]}" || status=$?
  case "$status" in
    0)
      if [ "$KZ_IMPORT_PHASE" = "preview" ]; then kz_step "GOTOWE: podglad (nic nie zapisano)"; else kz_step "GOTOWE: cofniecie wykonane"; fi ;;
    2)
      kz_step "bledne dane (kod 2): zly przedzial, identyfikator albo powod; nic sie nie zmienilo"
      exit 2 ;;
    3)
      kz_step "odmowa (kod 3): nie ma wydarzenia o tym identyfikatorze albo to szkic; nic sie nie zmienilo"
      exit 3 ;;
    *) kz_fail "cofanie kart nieudane (kod $status); nic nie zapisano albo liczba kart zmienila sie w trakcie, mozna powtorzyc polecenie" ;;
  esac
}

kz_main() {
  trap kz_cleanup EXIT
  kz_require_deploy
  # Modes that use or change the passwords and keys: one at a time, no waiting (kz_secrets_lock).
  # potwierdz-ubytek uses none of them, but must not count the files while `zdjecia` adds them.
  case "$KZ_MODE" in
    klucz-brevo | wymien-hasla | initial | commit | admin | import | aktualnosci | zdjecia | jury | cofnij-karty | potwierdz-ubytek)
      kz_secrets_lock 0 || { kz_step "nic sie nie zmienilo (kod 5)"; exit 5; } ;;
  esac
  case "$KZ_MODE" in
    klucz-brevo) kz_mode_klucz_brevo ;;
    wymien-hasla) kz_mode_wymien_hasla ;;
    aktualnosci) kz_mode_aktualnosci ;;
    initial) kz_mode_initial ;;
    commit) kz_mode_commit ;;
    admin) kz_mode_admin ;;
    diagnoza) kz_mode_diagnoza ;;
    otworz) kz_mode_otworz ;;
    zamknij) kz_mode_zamknij ;;
    wyloguj) kz_mode_wyloguj ;;
    odtworz) kz_mode_odtworz ;;
    import) kz_mode_import ;;
    zdjecia) kz_mode_zdjecia ;;
    jury) kz_mode_jury ;;
    cofnij-karty) kz_mode_cofnij_karty ;;
    potwierdz-ubytek) kz_mode_potwierdz_ubytek ;;
    *) kz_fail "nieznany tryb: $KZ_MODE" ;;
  esac
}
