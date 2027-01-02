# Deployment of Krajozbior to the server (E11 spec, F-K4; D-E11-4, D-E11-7, D-E11-10).
#
# Started ONLY by wdroz.ps1 in the owner's own PowerShell window, from the owner's copy of the
# repository checked out at a commit that is on origin/main. The agent never runs it: it cannot
# connect to the server and does not know the deployment passphrase.
#
#   -Mode bootstrap   first preparation of the server (as root): deploy account, firewall, Docker,
#                     .env.production, Brevo key, Caddy password gate, timers
#   -Mode initial     first deployment (database, roles, migrations, app behind the gate)
#   -Mode commit      next deployment of -Sha
#   -Mode admin       administrator account and editorial organisation
#   -Mode diagnoza    read-only report for the agent
#   -Mode otworz      removes the Caddy password gate (only after npm run legal:final passes)
#   -Mode zamknij     puts the Caddy password gate back in an emergency, with a new password shown
#                     only in the owner's window. No vault: the passphrase of the key is enough.
#   -Mode wyloguj     signs everybody out: all sessions and waiting sign-in codes (after a leak).
#                     No vault, like zamknij.
#   -Mode klucz-brevo new key for sending e-mails, pasted by the owner. The server asks Brevo
#                     whether the key works and only then writes it. No vault, nobody signed out.
#   -Mode wymien-hasla  new passwords of all database roles and a new session secret (everybody signs
#                     in again). Makes a new vault; the old one is not needed, so it also works on a
#                     new computer. The new vault replaces the old one after the server's answer.
#   -Mode odtworz     restores the newest backup with the owner's backup key (exercise, K-8)
#   -Mode aktualnosci news file of the editorial team (spec E7-R, 14.4, E7-R2b): -NewsFile <full
#                     path of aktualnosci-<name>.ndjson in ImportDir of serwer.conf>. Same flow as
#                     import (preview = news:import --dry-run, the owner answers tak/nie, then the
#                     load) but all or nothing for the whole file and only the `ops` role password
#                     in the payload. Refuses on a running version without news:import.
#   -Mode import      collection file to the server (spec 5.6, F-K6): -ImportFile <full path in
#                     ImportDir of serwer.conf>, optional -OrgSlug. Two connections: preview
#                     (catalog:import --dry-run), the owner answers tak/nie, then the load of
#                     drafts. The file travels in the payload (base64 + SHA-256), lives on the
#                     server only for one command and is mounted read-only into `ops`.
#                     -ImportPublish (D-68): the preview is `--publish --dry-run` with the list of
#                     collections to publish, and after "tak" the load also publishes them.
#   -Mode zdjecia     photos from Wikimedia Commons (spec 5.11.5, E4-2z): `photos:fetch` in the
#                     `ops` container (volume krajozbior-media), optional -PhotoLimit,
#                     -PhotoRetryFailed, -PhotoRefetchMissing, -PhotoRegenOg (recount of the
#                     preview images `og.jpg` to 1200x630, SEO PR-D). One connection, only the `ops`
#                     role password in the payload, no question (the command only adds files for
#                     rows already in the database and can be repeated).
#   -Mode jury        demo access to the curator panel for the jury of the competition: a menu
#                     (grant, suspend, resume, revoke, report, suspend all). Every person gets
#                     the curator role on their own address in an organisation of their own
#                     (the server computes its slug); only the `ops` role password in the payload;
#                     the address travels only as a secret and is masked in the report.
#   -Mode cofnij-karty  legendary cards of one event taken back after a reported mistake
#                     (ops:revoke-cards, E6-3c, W-2). The owner types the event id, the window and
#                     the reason; they travel only as secrets in the payload (never in arguments).
#                     Two connections: preview (--dry-run: the number of cards, nothing written),
#                     the owner answers tak/nie, then the deletion. Only the `ops` role password in
#                     the payload. Refuses on a running version without ops:revoke-cards (or without
#                     its --dry-run), before anything is asked of the database.
#   -Mode potwierdz-ubytek  after an alarm about missing photos: the owner confirms that they were
#                     deleted on purpose, so the next nightly copy of the photos is compared with their
#                     present number. Deletes no copy. No vault, like zamknij. Two connections:
#                     preview (how many files there were, are and are gone), the owner answers tak/nie,
#                     then the confirmation of exactly the number shown.
#
# -Target showcase (default: server) is the agent's rehearsal on the local showcase: modes
# initial, commit and aktualnosci only, without -SecretsDir and -RepoUrl. It hands over to
# deploy-showcase.ps1 before anything below runs, so it never reads the secrets folder and never
# starts the remote-shell client (docs/deployment.md, "Proba generalna na pokazie").
#
# One connection per mode. The passphrase of the key and of magazyn.age is typed by the owner
# (the remote-shell client and age ask for it themselves). Secrets travel in the standard input
# of the connection, never in arguments. The report (no secrets, no IP or e-mail addresses) goes
# to ReportDir from serwer.conf (the code folder's .data/deploy/, which the agent reads).
# Keep this file ASCII-only (Windows PowerShell 5.1 reads BOM-less files as ANSI).
# [CmdletBinding()] states explicitly what the mandatory parameters already enforced: an unknown
# parameter (a newer wdroz.ps1 against an older commit) is an error.
[CmdletBinding()]
param(
  [string]$SecretsDir = '',
  [Parameter(Mandatory = $true)]
  [ValidateSet('bootstrap', 'initial', 'commit', 'admin', 'diagnoza', 'otworz', 'zamknij', 'wyloguj', 'klucz-brevo', 'wymien-hasla', 'odtworz', 'import', 'zdjecia', 'aktualnosci', 'jury', 'cofnij-karty', 'potwierdz-ubytek')]
  [string]$Mode,
  [Parameter(Mandatory = $true)][string]$Sha,
  [string]$RepoUrl = '',
  [ValidateSet('server', 'showcase')][string]$Target = 'server',
  [string]$ShowcaseProject = 'krajozbior-showcase',
  [int]$ShowcasePort = 3300,
  [string]$NewsFile = '',
  [string]$ImportFile = '',
  [string]$OrgSlug = '',
  [switch]$ImportPublish,
  [int]$PhotoLimit = 0,
  [switch]$PhotoRetryFailed,
  [switch]$PhotoRefetchMissing,
  [switch]$PhotoRegenOg
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'deploy-lib.ps1')

Assert-DeployTarget $Target $Mode $SecretsDir $RepoUrl
if ($Target -eq 'showcase') {
  & (Join-Path $PSScriptRoot 'deploy-showcase.ps1') -Mode $Mode -Sha $Sha -Project $ShowcaseProject -Port $ShowcasePort -NewsFile $NewsFile
  exit $LASTEXITCODE
}

function Write-Say([string]$text, [string]$color = 'Gray') { Write-Host $text -ForegroundColor $color }

function Read-YesNo([string]$question) {
  $answer = Read-Host "$question (tak/nie)"
  return ($answer.Trim().ToLowerInvariant() -eq 'tak')
}

function Read-Secret([string]$prompt) {
  $secure = Read-Host $prompt -AsSecureString
  $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
}

function Get-Tool([string]$name) {
  $cmd = Get-Command $name -ErrorAction SilentlyContinue
  if (-not $cmd) { throw "Brak programu $name. Instrukcja: krok 8.0b (winget)." }
  return $cmd.Source
}

if ($Mode -eq 'import' -and -not $ImportFile) {
  throw ('Brak pliku do wgrania. Jesli wpisales wdroz.ps1 -Import <plik>, Twoja kopia wdroz.ps1 jest starsza niz ten tryb: ' +
    'odswiez ja (new-deploy-secrets.ps1 -OdswiezWdroz, docs/deployment.md "Wgrywanie kolekcji"). Nic nie zrobiono.')
}
if ($Mode -ne 'import' -and ($ImportFile -or $OrgSlug)) { throw '-ImportFile i -OrgSlug dzialaja tylko w trybie import.' }
if ($Mode -ne 'import' -and $ImportPublish) { throw '-ImportPublish dziala tylko w trybie import.' }
if ($Mode -eq 'aktualnosci' -and -not $NewsFile) {
  throw ('Brak pliku z aktualnosciami. Jesli wpisales wdroz.ps1 -Aktualnosci <plik>, Twoja kopia wdroz.ps1 jest starsza niz ten tryb: ' +
    'odswiez ja (new-deploy-secrets.ps1 -OdswiezWdroz, docs/deployment.md "Publikowanie aktualnosci"). Nic nie zrobiono.')
}
if ($Mode -ne 'aktualnosci' -and $NewsFile) { throw '-NewsFile dziala tylko w trybie aktualnosci.' }
if ($Mode -ne 'zdjecia' -and ($PhotoLimit -ne 0 -or $PhotoRetryFailed -or $PhotoRefetchMissing -or $PhotoRegenOg)) {
  throw '-PhotoLimit, -PhotoRetryFailed, -PhotoRefetchMissing i -PhotoRegenOg dzialaja tylko w trybie zdjecia.'
}
if ($PhotoLimit -ne 0 -and -not (Test-PhotoLimit $PhotoLimit)) { throw '-PhotoLimit musi byc liczba od 1 do 5000.' }
if (-not (Test-CommitSha $Sha)) { throw 'Nieprawidlowy commit (oczekiwane 40 znakow 0-9a-f).' }
if ($RepoUrl -notmatch '^https://github\.com/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+?(\.git)?$') {
  throw 'Adres repozytorium musi byc publicznym adresem https://github.com/...'
}

$configFile = Join-Path $SecretsDir 'serwer.conf'
$keyFile = Join-Path $SecretsDir 'ssh\id_ed25519'
$knownHosts = Join-Path $SecretsDir 'ssh\known_hosts'
$vaultFile = Join-Path $SecretsDir 'magazyn.age'
foreach ($f in @($configFile, $keyFile)) { if (-not (Test-Path -LiteralPath $f)) { throw "Brak pliku $f" } }
$config = Read-DeployConfig ([IO.File]::ReadAllText($configFile))
$reportDir = if ($config.ContainsKey('ReportDir')) { $config.ReportDir } else { Join-Path $SecretsDir 'raporty' }
New-Item -ItemType Directory -Force -Path $reportDir | Out-Null
$reportFile = Join-Path $reportDir (Get-ReportFileName (Get-Date) $Mode)
$secrets = New-Object System.Collections.Generic.List[string]

# Mode import: the file is checked before any question, password or connection.
if ($Mode -eq 'import') {
  $importDir = if ($config.ContainsKey('ImportDir')) { $config.ImportDir } else { '' }
  $problem = Get-ImportFileProblem $ImportFile $importDir $SecretsDir
  if (-not $problem) {
    # From here on only the resolved path is used (checks, Get-Item, ReadAllBytes).
    $ImportFile = Resolve-WinPath $ImportFile
    $problem = Get-ImportFileProblem $ImportFile $importDir $SecretsDir
  }
  if (-not $problem) { $problem = Get-ImportFileDiskProblem $ImportFile $importDir }
  if ($problem) { throw "$problem Nic nie zrobiono." }
  if ($OrgSlug -and -not (Test-OrgSlug $OrgSlug)) { throw 'Nieprawidlowy slug organizacji (male litery, cyfry i -). Nic nie zrobiono.' }
}

# Mode aktualnosci: the same order as import, the file is checked before any question, password
# or connection (name, place, plain file without shortcuts).
if ($Mode -eq 'aktualnosci') {
  $importDir = if ($config.ContainsKey('ImportDir')) { $config.ImportDir } else { '' }
  $problem = Get-NewsFileProblem $NewsFile $importDir $SecretsDir
  if (-not $problem) {
    # From here on only the resolved path is used (checks, Get-Item, ReadAllBytes).
    $NewsFile = Resolve-WinPath $NewsFile
    $problem = Get-NewsFileProblem $NewsFile $importDir $SecretsDir
  }
  if (-not $problem) { $problem = Get-ImportFileDiskProblem $NewsFile $importDir }
  if ($problem) { throw "$problem Nic nie zrobiono." }
}

function Write-Report([string]$line) {
  $safe = Protect-ReportLine $line $secrets.ToArray() $config.Address
  [IO.File]::AppendAllText($reportFile, $safe + "`n", (New-Object Text.UTF8Encoding($false)))
  return $safe
}

$remoteShell = Get-Tool 'ssh.exe'

# 1. Server host key: pinned once, compared by the owner with the console screenshot (D-E11-10).
if (-not (Test-Path -LiteralPath $knownHosts)) {
  $scanTool = Get-Tool 'ssh-keyscan.exe'
  Write-Say 'Pierwsze polaczenie: pobieram odcisk klucza serwera.'
  $hostKey = Get-ServerHostKey $scanTool $remoteShell $config.Port $config.Address "$knownHosts.tmp"
  $fingerprint = Get-HostKeyFingerprint $hostKey.Key
  Write-Say ''
  Write-Say "  Odcisk klucza serwera:  ED25519 $fingerprint" 'Yellow'
  Write-Say '  Porownaj go ze zrzutem z konsoli netcup (linia ED25519 pod SSH HOST KEY FINGERPRINTS).'
  if (-not (Read-YesNo 'Czy odcisk jest identyczny')) { throw 'Odcisk sie nie zgadza albo brak potwierdzenia. Nic nie zrobiono.' }
  [IO.File]::WriteAllText($knownHosts, (New-KnownHostsLine $config.Address $config.Port $hostKey.Type $hostKey.Key) + "`n")
  Write-Report "klucz serwera przypiety: ED25519 $fingerprint" | Out-Null
}

# 2. Mode inputs, asked locally before connecting.
$plain = @{ KZ_MODE = $Mode; KZ_COMMIT = $Sha; KZ_REPO_URL = $RepoUrl; KZ_SITE_HOST = $config.SiteHost; KZ_SSH_PORT = [string]$config.Port }
$secretVars = @{}

function Add-Secret([string]$name, [string]$value) {
  $secretVars[$name] = $value
  $secrets.Add($value)
}

function Open-Vault {
  if (-not (Test-Path -LiteralPath $vaultFile)) { throw 'Brak magazyn.age (uruchom new-deploy-secrets.ps1).' }
  $ageTool = Get-Tool 'age.exe'
  Write-Say 'Magazyn hasel: wpisz haslo wdrozeniowe.'
  $text = (& $ageTool -d $vaultFile) -join "`n"
  if ($LASTEXITCODE -ne 0) { throw 'Nie udalo sie otworzyc magazynu (zle haslo?).' }
  return (ConvertFrom-VaultText $text)
}

switch ($Mode) {
  'bootstrap' {
    if (-not $config.ContainsKey('BackupPublicKey')) { throw 'serwer.conf: brak BackupPublicKey (klucz publiczny kopii age1...).' }
    $plain.KZ_EMAIL_FROM = $config.EmailFrom
    $plain.KZ_BACKUP_PUBKEY = $config.BackupPublicKey
    $brevo = Read-Secret 'Klucz API Brevo (wklej, znakow nie widac)'
    if ($brevo.Length -lt 20) { throw 'Klucz Brevo wyglada na niepelny.' }
    Add-Secret 'KZ_BREVO_KEY' $brevo
    # Not shown here: a repeated -Bootstrap keeps the gate (and password) of the first attempt on
    # the server, so a new one would be wrong. It is shown below only when the server reports
    # that it wrote this one (review F-K4, A2).
    $gate = New-RandomHex 12
    Add-Secret 'KZ_GATE_PW' $gate
  }
  'initial' {
    $vault = Open-Vault
    Add-Secret 'KZ_OWNER_PW' $vault.Owner
    Add-Secret 'KZ_OPS_PW' $vault.Ops
  }
  'commit' {
    $vault = Open-Vault
    Add-Secret 'KZ_OWNER_PW' $vault.Owner
  }
  'admin' {
    $vault = Open-Vault
    Add-Secret 'KZ_OPS_PW' $vault.Ops
    $email = (Read-Host 'Adres e-mail konta administratora (na niego logowales sie kodem)').Trim().ToLowerInvariant()
    if (-not (Test-EmailAddress $email)) { throw 'Nieprawidlowy adres e-mail.' }
    $adminPw = Read-Secret 'Haslo administratora (min. 16 znakow, z menedzera hasel)'
    if ($adminPw.Length -lt 16) { throw 'Haslo administratora musi miec co najmniej 16 znakow.' }
    if ((Read-Secret 'Powtorz haslo administratora') -ne $adminPw) { throw 'Hasla sie roznia.' }
    Add-Secret 'KZ_ADMIN_EMAIL' $email
    Add-Secret 'KZ_ADMIN_PW' $adminPw
    $plain.KZ_REASON = 'Pierwszy administrator serwisu'
    $plain.KZ_ORG_SLUG = 'krajozbior-redakcja'
    # Not a secret: base64 only to carry the Polish letters through the payload.
    $secretVars.KZ_ORG_NAME = 'Krajozbi' + [char]0x00F3 + 'r ' + [char]0x2014 + ' redakcja'
  }
  'otworz' {
    Write-Say 'Otwarcie serwisu dla wszystkich (spec 5.4a). Potwierdz, ze:' 'Yellow'
    Write-Say '  1. strony prawne sa wdrozone, 2. przeczytales rejestr czynnosci i procedure naruszenia,'
    Write-Say '  3. umowy powierzenia z netcup i Brevo sa zawarte, 4. podwykonawcy Brevo sa sprawdzeni (K-15),'
    Write-Say '  5. agent sprawdzil logi po probnych wizytach (K-4).'
    Write-Say '  6. po zamknieciu awaryjnym (-Zamknij): przyczyna jest usunieta, a poprawka sprawdzona za haslem.'
    if (-not (Read-YesNo 'Wszystkie warunki spelnione')) { throw 'Serwis zostaje za haslem. Nic nie zrobiono.' }
  }
  'zamknij' {
    Write-Say 'Zamkniecie serwisu: od tej chwili kazda strona zapyta o haslo i nikt poza Toba nie wejdzie.' 'Yellow'
    Write-Say '  Dane zostaja bez zmian, kopie i kontrole dzialaja dalej. Z powrotem otwiera -Otworz.'
    if (-not (Read-YesNo 'Zamknac serwis')) { throw 'Serwis zostaje otwarty. Nic nie zrobiono.' }
    # A new password each time (-Otworz removes the old one with the gate). Shown below, only when
    # the server reports that it wrote this one.
    $gate = New-RandomHex 12
    Add-Secret 'KZ_GATE_PW' $gate
  }
  'wyloguj' {
    Write-Say 'Wylogowanie wszystkich: kazda osoba, Ty tez, zaloguje sie od nowa. Czekajace kody logowania przestaja dzialac.' 'Yellow'
    Write-Say '  Konta, wizyty i kolekcje zostaja bez zmian. Serwis zostaje otwarty albo zamkniety, jak jest teraz. Trwa to okolo 15 sekund.'
    if (-not (Read-YesNo 'Wylogowac wszystkich')) { throw 'Nikt nie zostal wylogowany. Nic nie zrobiono.' }
  }
  'klucz-brevo' {
    Write-Say 'Wymiana klucza do wysylki e-maili (kody logowania). Nikt nie zostanie wylogowany, strona milknie na chwile.' 'Yellow'
    Write-Say '  1. Otworz https://app.brevo.com -> SMTP & API -> API keys.'
    Write-Say '  2. Stary klucz wyciekl? Usun go tam teraz, a po wymianie uruchom -WylogujWszystkich. To zwykla wymiana? Usun go dopiero na koncu, gdy kod przyjdzie.'
    Write-Say '  3. Utworz nowy klucz (Generate a new API key, nazwa: krajozbior-server) i skopiuj go.'
    $brevo = (Read-Secret 'Nowy klucz API Brevo (wklej, znakow nie widac)').Trim()
    if (-not (Test-BrevoKey $brevo)) { throw 'To nie wyglada na klucz Brevo (20-200 liter, cyfr, kropek i kresek, bez spacji). Nic nie zrobiono.' }
    Add-Secret 'KZ_BREVO_KEY' $brevo
  }
  'wymien-hasla' {
    Write-Say 'Wymiana hasel bazy: stare przestana dzialac, a kazda osoba, Ty tez, zaloguje sie od nowa. Strona milknie na kilkadziesiat sekund.' 'Yellow'
    Write-Say '  Konta, wizyty i kolekcje zostaja bez zmian. Serwis zostaje otwarty albo zamkniety, jak jest teraz.'
    Write-Say '  Ktos obcy moze byc na serwerze? Odpowiedz nie: zobaczylby nowe hasla. Najpierw instrukcja awaryjna, "Wyciek danych albo wlamanie".' 'Yellow'
    if (-not (Read-YesNo 'Wymienic hasla')) { throw 'Hasla zostaja bez zmian. Nic nie zrobiono.' }
    $ageTool = Get-Tool 'age.exe'
    Write-Say 'Powstaje nowy magazyn hasel. Haslo wdrozeniowe wpiszesz trzy razy: dwa razy do zapisu i raz na probe. Nie zostawiaj pustego.' 'Yellow'
    Write-Say '  Zwykla wymiana: wpisz DOTYCHCZASOWE haslo wdrozeniowe.'
    Write-Say '  Po kradziezy laptopa: wpisz NOWE, to samo, ktore ma juz nowy klucz do serwera.'
    $pendingVault = New-PendingVault $vaultFile (Get-Date) {
      param($text, $file)
      $text | & $ageTool -p -o $file
      if ($LASTEXITCODE -ne 0) { throw 'Nie udalo sie zapisac nowego magazynu hasel (rozne hasla?). Nic sie nie zmienilo; uruchom polecenie jeszcze raz.' }
    } {
      param($file)
      Write-Host 'Proba: wpisz to samo haslo jeszcze raz.' -ForegroundColor Yellow
      & $ageTool -d $file
    }
    Add-Secret 'KZ_OWNER_PW' $pendingVault.Owner
    Add-Secret 'KZ_OPS_PW' $pendingVault.Ops
  }
  'aktualnosci' {
    # Checked again right before reading: time passed since the first check, enough to swap the
    # file or its folder for a shortcut (same as import, review S2).
    $problem = Get-ImportFileDiskProblem $NewsFile $importDir
    if ($problem) { throw "$problem Nic nie zrobiono." }
    $bytes = [IO.File]::ReadAllBytes($NewsFile)
    $problem = Get-NewsContentProblem $bytes
    if ($problem) { throw "$problem Nic nie zrobiono." }
    $newsName = Get-WinPathLeaf $NewsFile
    # The file travels like a collection file (the server side reuses the import helpers).
    $plain.KZ_IMPORT_NAME = $newsName
    $plain.KZ_IMPORT_SHA256 = Get-Sha256Hex $bytes
    # Public editorial text, not a secret; base64 has no quote or new line, as the preamble
    # requires, and carries the Polish letters of the titles untouched.
    $plain.KZ_IMPORT_B64 = [Convert]::ToBase64String($bytes)
    $plain.KZ_REASON = New-NewsReason $newsName
    $bytes = $null
    # The ops password only (news:import writes as krajozbior_ops): no owner password.
    $vault = Open-Vault
    Add-Secret 'KZ_OPS_PW' $vault.Ops
  }
  'import' {
    $slug = $OrgSlug
    if (-not $slug) {
      $slug = (Read-Host 'Slug organizacji (Enter = krajozbior-redakcja)').Trim()
      if (-not $slug) { $slug = 'krajozbior-redakcja' }
    }
    if (-not (Test-OrgSlug $slug)) { throw 'Nieprawidlowy slug organizacji (male litery, cyfry i -). Nic nie zrobiono.' }
    $curator = (Read-Host 'Adres e-mail kuratora (konto, na ktore logujesz sie do panelu kuratora)').Trim().ToLowerInvariant()
    if (-not (Test-EmailAddress $curator)) { throw 'Nieprawidlowy adres e-mail. Nic nie zrobiono.' }
    # Checked again right before reading: the owner answered two questions since the first check,
    # time enough to swap the file or its folder for a shortcut (review S2).
    $problem = Get-ImportFileDiskProblem $ImportFile $importDir
    if ($problem) { throw "$problem Nic nie zrobiono." }
    $bytes = [IO.File]::ReadAllBytes($ImportFile)
    if ($bytes.Length -lt 1 -or $bytes.Length -gt $ImportMaxBytes) { throw 'Plik jest pusty albo wiekszy niz 8 MiB. Nic nie zrobiono.' }
    $problem = Get-ImportContentProblem $bytes
    if ($problem) { throw "$problem Nic nie zrobiono." }
    $importName = Get-WinPathLeaf $ImportFile
    $plain.KZ_IMPORT_NAME = $importName
    $plain.KZ_IMPORT_SHA256 = Get-Sha256Hex $bytes
    # Not a secret (public profile); base64 has no quote or new line, as the preamble requires.
    $plain.KZ_IMPORT_B64 = [Convert]::ToBase64String($bytes)
    $plain.KZ_ORG_SLUG = $slug
    $plain.KZ_REASON = New-ImportReason $importName ([bool]$ImportPublish)
    # D-68: both phases get --publish on the server (the list in the preview, then the publication).
    if ($ImportPublish) { $plain.KZ_IMPORT_PUBLISH = '1' }
    $bytes = $null
    $vault = Open-Vault
    Add-Secret 'KZ_OPS_PW' $vault.Ops
    # In the payload only (base64), masked in the report; never written to the report.
    Add-Secret 'KZ_CURATOR_EMAIL' $curator
  }
  'jury' {
    Write-Say 'Dostep pokazowy do panelu kuratora dla jury (kazda osoba ma wlasna organizacje pokazowa):'
    Write-Say '  1  nadaj dostep (adres e-mail osoby; konto musi juz istniec: osoba logowala sie kodem)'
    Write-Say '  2  zawies osobe (jej kolekcje znikaja ze strony, panel przestaje dzialac)'
    Write-Say '  3  wznow osobe (cofa zawieszenie)'
    Write-Say '  4  odbierz dostep (osoba traci panel, ale jej opublikowane kolekcje ZOSTAJA na stronie; do ukrycia uzyj 2)'
    Write-Say '  5  raport: kto, co, kiedy (organizacje pokazowe, kolekcje, daty; adresy zakryte)'
    Write-Say '  6  zawies wszystkich (koniec konkursu)'
    $action = ConvertTo-JuryAction (Read-Host 'Wybierz 1-6')
    if ($action -in @('grant', 'suspend', 'approve', 'revoke')) {
      $juror = (Read-Host 'Adres e-mail osoby z jury').Trim().ToLowerInvariant()
      if (-not (Test-EmailAddress $juror)) { throw 'Nieprawidlowy adres e-mail. Nic nie zrobiono.' }
      if ($action -eq 'suspend' -and -not (Read-YesNo 'Kolekcje tej osoby znikna ze strony, a ona straci panel. Zawiesic')) {
        throw 'Nic nie zrobiono.'
      }
      if ($action -eq 'revoke' -and -not (Read-YesNo 'Osoba straci panel, ale jej opublikowane kolekcje ZOSTANA na stronie (do ukrycia sluzy opcja 2). Odebrac dostep')) {
        throw 'Nic nie zrobiono.'
      }
      # In the payload only (base64), masked in the report; never in the reason or the report.
      Add-Secret 'KZ_CURATOR_EMAIL' $juror
    }
    if ($action -eq 'suspend-all' -and -not (Read-YesNo 'Wszystkie kolekcje wszystkich organizacji pokazowych znikna ze strony, a jurorzy straca panel. Zawiesic wszystkich')) {
      throw 'Nic nie zrobiono.'
    }
    $plain.KZ_JURY_ACTION = $action
    if ($action -ne 'report') { $plain.KZ_REASON = New-JuryReason $action }
    # The ops password only (ops:curator writes as krajozbior_ops): no owner password.
    $vault = Open-Vault
    Add-Secret 'KZ_OPS_PW' $vault.Ops
  }
  'cofnij-karty' {
    Write-Say 'Cofniecie kart legendarnych jednego wydarzenia (tylko po zgloszonym bledzie; wpis w dzienniku operacji zostaje na stale).' 'Yellow'
    Write-Say '  Najpierw odwolaj trwajace wydarzenie w panelu kuratora, inaczej w trakcie moga powstac nowe karty.'
    Write-Say '  Polecenie pokazuje tylko liczbe kart, nigdy osoby.'
    $eventId = (Read-Host 'Identyfikator wydarzenia (UUID)').Trim()
    if (-not (Test-CardsEventId $eventId)) { throw 'Nieprawidlowy identyfikator wydarzenia (oczekiwany UUID). Nic nie zrobiono.' }
    $from = (Read-Host 'Poczatek przedzialu (data i godzina ze strefa, np. 2026-05-16T17:00:00.000Z albo 2026-05-16T19:00:00+02:00)').Trim()
    if (-not (Test-CardsMoment $from)) { throw 'Nieprawidlowy poczatek przedzialu (data i godzina ze strefa). Nic nie zrobiono.' }
    $to = (Read-Host 'Koniec przedzialu (ten sam zapis; przedzial to [poczatek, koniec), koniec nie moze byc w przyszlosci)').Trim()
    if (-not (Test-CardsMoment $to)) { throw 'Nieprawidlowy koniec przedzialu (data i godzina ze strefa). Nic nie zrobiono.' }
    $cardsReason = (Read-Host 'Powod do dziennika (rodzaj sprawy, bez nazwisk, adresow e-mail i numerow telefonow; zostaje na stale)').Trim()
    if (-not (Test-AuditReason $cardsReason)) { throw 'Powod ma miec 3-200 znakow, bez znaku @ i apostrofu. Nic nie zrobiono.' }
    # Typed here, never in an argument of wdroz.ps1: all four travel as secrets in the payload
    # (base64) and are masked in the report; the ops password is the only one sent.
    Add-Secret 'KZ_CARDS_EVENT' $eventId
    Add-Secret 'KZ_CARDS_FROM' $from
    Add-Secret 'KZ_CARDS_TO' $to
    Add-Secret 'KZ_CARDS_REASON' $cardsReason
    $vault = Open-Vault
    Add-Secret 'KZ_OPS_PW' $vault.Ops
  }
  'potwierdz-ubytek' {
    Write-Say 'Potwierdzenie ubytku zdjec: nastepna nocna kopia uzna obecna liczbe zdjec za prawidlowa.' 'Yellow'
    Write-Say '  To polecenie nie usuwa zadnej kopii. Po nastepnej dobrej kopii starsze, ze skasowanymi zdjeciami, znikna w zwyklym terminie.'
    Write-Say '  Najpierw zobaczysz, ile plikow brakuje, a potem odpowiesz tak albo nie. Haslo wdrozeniowe wpiszesz drugi raz dopiero po odpowiedzi tak.'
  }
  'zdjecia' {
    # The command's own limits stay in force (default --limit, space check); nothing from the
    # owner's computer reaches the server except these three numbers and switches.
    if ($PhotoLimit -ne 0) { $plain.KZ_PHOTO_LIMIT = [string]$PhotoLimit }
    if ($PhotoRetryFailed) { $plain.KZ_PHOTO_RETRY_FAILED = '1' }
    if ($PhotoRefetchMissing) { $plain.KZ_PHOTO_REFETCH_MISSING = '1' }
    if ($PhotoRegenOg) { $plain.KZ_PHOTO_REGEN_OG = '1' }
    $plain.KZ_REASON = New-PhotosReason
    # The ops password only (photos:fetch writes as krajozbior_ops): no owner password.
    $vault = Open-Vault
    Add-Secret 'KZ_OPS_PW' $vault.Ops
  }
  'odtworz' {
    $key = (Read-Secret 'Klucz kopii (AGE-SECRET-KEY-1..., z menedzera hasel albo wydruku)').Trim()
    if (-not (Test-AgeSecretKey $key)) { throw 'To nie wyglada na klucz kopii (AGE-SECRET-KEY-1 + 58 znakow).' }
    Add-Secret 'KZ_RESTORE_KEY' $key
  }
}
foreach ($pair in @(@('HealthcheckBackupUrl', 'KZ_HC_BACKUP'), @('HealthcheckRestoreUrl', 'KZ_HC_RESTORE'), @('HealthcheckHealthUrl', 'KZ_HC_HEALTH'), @('HealthcheckErrorsUrl', 'KZ_HC_ERRORS'), @('HealthcheckPhotosUrl', 'KZ_HC_PHOTOS'))) {
  if ($config.ContainsKey($pair[0])) { $plain[$pair[1]] = $config[$pair[0]] }
}

# 3. Payload: lib.sh + preamble + mode script, read from this checked-out commit.
$serverDir = Join-Path $PSScriptRoot 'server'
$modeScript = if ($Mode -eq 'bootstrap') { 'bootstrap.sh' } else { 'remote.sh' }
$user = Get-RemoteUser $Mode

# 4. One connection per call (mode import: one for the preview, one for the load). stdout is
# read line by line, masked, shown and written to the report; stderr stays on the console
# (prompts of the client). Returns the exit code.
function Invoke-RemoteConnection {
  $script:newsOutcome = ''
  $payload = New-RemotePayload ([IO.File]::ReadAllText((Join-Path $serverDir 'lib.sh'))) `
    (New-RemotePreamble $plain $secretVars) ([IO.File]::ReadAllText((Join-Path $serverDir $modeScript)))
  $phase = if ($plain.ContainsKey('KZ_IMPORT_PHASE')) { ", faza $($plain.KZ_IMPORT_PHASE)" } else { '' }
  if ($plain.ContainsKey('KZ_IMPORT_NAME')) { $phase += ", plik $($plain.KZ_IMPORT_NAME)" }
  if ($plain.ContainsKey('KZ_IMPORT_PUBLISH')) { $phase += ', z publikacja (D-68)' }
  Write-Report ("wdrozenie: tryb {0}{4}, commit {1}, konto {2}, start {3:yyyy-MM-dd HH:mm:ss}" -f $Mode, $Sha, $user, (Get-Date), $phase) | Out-Null
  Write-Say "Lacze z serwerem jako $user (tryb $Mode). Gdy klient zapyta o haslo klucza, wpisz haslo wdrozeniowe."

  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $remoteShell
  $psi.Arguments = Join-NativeArgs (Get-RemoteShellArgs $keyFile $knownHosts $user $config.Address $config.Port)
  $psi.UseShellExecute = $false
  $psi.RedirectStandardInput = $true
  $psi.RedirectStandardOutput = $true
  $psi.StandardOutputEncoding = New-Object Text.UTF8Encoding($false)
  $process = Start-PayloadProcess $psi $payload
  $payload = $null
  while ($null -ne ($line = $process.StandardOutput.ReadLine())) {
    $safe = Write-Report $line
    Write-Say $safe
    if ($Mode -eq 'bootstrap' -and $line -match 'bramka hasla Caddy wlaczona') {
      Write-Say ''
      Write-Say '  Haslo do serwisu przed otwarciem (Caddy):' 'Yellow'
      Write-Say "    uzytkownik: krajozbior    haslo: $gate" 'Yellow'
      Write-Say '  Zapisz je teraz w menedzerze hasel ("Krajozbior - haslo strony testowej"). Nie trafia do raportu.'
      Read-Host 'Gdy zapiszesz, nacisnij Enter (serwer czeka)' | Out-Null
    }
    if ($Mode -eq 'zamknij' -and $line -match 'bramka hasla Caddy wlaczona') { $script:gateWritten = $true }
    # KZ_BUSY in lib.sh: another command or a timer holds the lock.
    if ($line -match 'inne polecenie jeszcze trwa') { $script:serverBusy = $true }
    if ($line -match 'inne polecenie jeszcze trwa: nocna kopia') { $script:backupBusy = $true }
    if ($Mode -eq 'klucz-brevo' -and $line -match 'to ten sam klucz') { $script:sameKey = $true }
    if ($Mode -eq 'potwierdz-ubytek' -and $line -match 'GOTOWE: ubytek zdjec potwierdzony') { $script:lossConfirmed = $true }
    if ($Mode -eq 'potwierdz-ubytek') {
      $preview = Get-LossPreview $safe
      if ($preview) { $script:lossPreview = $preview }
    }
    # KZ_WRONG_ACCEPTED in remote.sh.
    if ($Mode -eq 'wymien-hasla' -and $line -match 'baza przyjmuje zle haslo') { $script:wrongAccepted = $true }
    if ($Mode -eq 'aktualnosci') {
      $summary = Format-NewsSummary $safe
      if ($summary) {
        $script:newsOutcome = Get-NewsOutcome $safe
        Write-Say (Write-Report "podsumowanie: $summary") 'Cyan'
      }
    }
    if ($Mode -eq 'import') {
      $summary = Format-ImportSummary $safe
      if ($summary) {
        Write-Say (Write-Report "podsumowanie: $summary") 'Cyan'
        if ($summary.StartsWith('Wgrane czesciowo')) { $script:importPartial = $true }
      }
      # D-68: the preview of -Publikuj lists every collection the load would publish.
      $count = Get-ImportPublishableCount $safe
      if ($count -ge 0) {
        $script:importPublishable = $count
        Write-Say (Write-Report "do publikacji: $count kolekcji (linia w pliku: tytul (klucz))") 'Cyan'
        foreach ($entry in @(Get-ImportPublishableLines $safe)) { Write-Say (Write-Report $entry) }
      }
    }
    if ($Mode -eq 'cofnij-karty') {
      $summary = Format-CardsSummary $safe
      if ($summary) {
        Write-Say (Write-Report "podsumowanie: $summary") 'Cyan'
        $count = Get-CardsPreviewCount $safe
        if ($count -ge 0) { $script:cardsCount = $count }
      }
    }
    if ($Mode -eq 'zdjecia') {
      $summary = Format-PhotosSummary $safe
      if ($summary) {
        Write-Say (Write-Report "podsumowanie: $summary") 'Cyan'
        if ($summary -match 'Pobieranie wstrzymane') { $script:photosStopped = $true }
        elseif ($summary -match 'Zostalo do pobrania: [1-9]') { $script:photosRemaining = $true }
      }
    }
  }
  $process.WaitForExit()
  return $process.ExitCode
}

$importResult = ''
$importPartial = $false
$importPublishable = -1
$photosRemaining = $false
$photosStopped = $false
$cardsCount = -1
$gateWritten = $false
$serverBusy = $false
$sameKey = $false
$wrongAccepted = $false
$backupBusy = $false
$lossConfirmed = $false
$lossPreview = $null
if ($Mode -eq 'import' -or $Mode -eq 'aktualnosci' -or $Mode -eq 'cofnij-karty' -or $Mode -eq 'potwierdz-ubytek') {
  $flow = Invoke-ImportFlow {
    param($phase)
    $plain.KZ_IMPORT_PHASE = $phase
    Invoke-RemoteConnection
  } {
    Write-Say ''
    if ($Mode -eq 'potwierdz-ubytek') {
      if (-not $script:lossPreview) {
        # The server had nothing to confirm and said why.
        $false
      } else {
        foreach ($text in $script:lossPreview.Lines) { Write-Say $text 'Yellow' }
        Write-Say 'Na serwerze nic sie jeszcze nie zmienilo. Porownaj te liczby z tym, co usunieto celowo, i sprawdz na stronie, czy pozostale zdjecia sa na miejscu.'
        Write-Say 'Nie masz pewnosci? Odpowiedz nie i napisz agentowi: ubytek zdjec.' 'Yellow'
        # The server confirms only this number and refuses when it has changed.
        $plain.KZ_LOSS_FILES = [string]$script:lossPreview.Files
        Read-YesNo 'Czy na serwerze sa wszystkie zdjecia, ktore powinny byc'
      }
    } elseif ($Mode -eq 'cofnij-karty') {
      if ($script:cardsCount -lt 0) {
        # The running version printed no number: never delete blind.
        Write-Say 'Podglad nie pokazal liczby kart, wiec nic nie cofamy. Konczymy bez zmian.' 'Yellow'
        $false
      } elseif ($script:cardsCount -eq 0) {
        Write-Say 'W tym przedziale nie ma kart tego wydarzenia. Nic do cofniecia, konczymy bez zmian.' 'Yellow'
        $false
      } else {
        Write-Say "Powyzej podglad: w przedziale jest $($script:cardsCount) kart(y) tego wydarzenia. Na serwerze nic sie jeszcze nie zmienilo." 'Yellow'
        Write-Say 'Odpowiedz tak, zeby je cofnac (karty znikna ze skrytek, wpis w dzienniku operacji zostaje na stale; liczba przy zapisie liczona jest od nowa, a gdy sie zmieni w trakcie, nic sie nie zapisze), albo nie, zeby zakonczyc bez zmian.'
        Read-YesNo "Cofnac $($script:cardsCount) kart(y) na serwerze"
      }
    } elseif ($Mode -eq 'aktualnosci') {
      Write-Say 'Powyzej podglad: co zrobi wgranie pliku z aktualnosciami (nowa, zmieniona, bez zmian, wycofana). Na serwerze nic sie jeszcze nie zmienilo.' 'Yellow'
      Write-Say 'Odpowiedz tak, zeby wgrac plik (aktualnosci staja sie publiczne od razu), albo nie, zeby zakonczyc bez zmian.'
      Read-YesNo 'Wgrac aktualnosci na serwer'
    } elseif ($ImportPublish) {
      Write-Say 'Powyzej podglad: co wgranie zrobiloby z kolekcjami i miejscami, oraz lista kolekcji do publikacji. Na serwerze nic sie jeszcze nie zmienilo.' 'Yellow'
      $decision = Get-ImportPublishDecision $script:importPublishable
      if ($decision -eq 'no-list') {
        # The running version printed no list: do not publish blind.
        Write-Say 'Podglad nie pokazal listy kolekcji do publikacji, wiec publikacji nie bedzie. Konczymy bez zmian.' 'Yellow'
        $false
      } elseif ($decision -eq 'nothing') {
        Write-Say 'Nic do publikacji: zadna kolekcja z pliku nie kwalifikuje sie (nowe, oznaczone, bez recznych zmian). Konczymy bez zmian.' 'Yellow'
        $false
      } else {
        Write-Say "Odpowiedz tak, zeby wgrac szkice i od razu opublikowac $($script:importPublishable) kolekcji z listy (stana sie publiczne; wycofanie tylko w panelu kuratora), albo nie, zeby zakonczyc bez zmian."
        Read-YesNo "Wgrac szkice i opublikowac $($script:importPublishable) kolekcji na serwerze"
      }
    } else {
      Write-Say 'Powyzej podglad: co wgranie zrobiloby z kolekcjami i miejscami. Na serwerze nic sie jeszcze nie zmienilo.' 'Yellow'
      Write-Say 'Odpowiedz tak, zeby wgrac szkice (publikujesz pozniej sam w panelu), albo nie, zeby zakonczyc bez zmian.'
      Read-YesNo 'Wgrac szkice na serwer'
    }
  }
  $code = $flow.Code
  $importResult = $flow.Result
  if ($importResult -eq 'declined' -and $Mode -ne 'potwierdz-ubytek') {
    Write-Report 'wgranie: odpowiedz nie - nic nie wgrano, pliku nie ma na serwerze' | Out-Null
  }
} else {
  $code = Invoke-RemoteConnection
}
$plain.Remove('KZ_IMPORT_B64')
$secretVars.Clear()

if ($Mode -eq 'zamknij' -or $Mode -eq 'klucz-brevo' -or $Mode -eq 'wymien-hasla') {
  if ($Mode -eq 'zamknij') { $notice = Get-CloseNotice $code $gateWritten $gate }
  elseif ($Mode -eq 'wymien-hasla') {
    $change = Complete-VaultChange $vaultFile $pendingVault.File $code
    $notice = Get-PasswordsNotice $code $serverBusy $change.Earlier ($change.Vault -eq 'failed') $wrongAccepted
  }
  else { $notice = Get-BrevoKeyNotice $code $serverBusy $sameKey }
  Write-Report $notice.Result | Out-Null
  Write-Say ''
  foreach ($entry in $notice.Lines) { Write-Say $entry.Text $entry.Color }
} elseif ($code -eq 0 -and $importResult -eq 'declined' -and $Mode -eq 'cofnij-karty') {
  Write-Report 'wynik: NIC NIE COFNIETO (bez zapisu)' | Out-Null
  Write-Say ''
  Write-Say 'Nic nie cofnieto. Karty zostaly bez zmian, a w dzienniku operacji nie ma wpisu.' 'Green'
} elseif ($code -eq 0 -and $importResult -eq 'declined' -and $Mode -eq 'potwierdz-ubytek' -and $lossPreview) {
  Write-Report 'wynik: UBYTEK NIEPOTWIERDZONY (odpowiedz nie): nic sie nie zmienilo' | Out-Null
  Write-Say ''
  Write-Say 'Ubytek nie jest potwierdzony. Nic sie nie zmienilo: alarm trwa, a ostatnia dobra kopia zdjec zostaje.' 'Green'
  Write-Say 'Nie wiesz, dlaczego brakuje zdjec? Napisz agentowi: ubytek zdjec.'
} elseif ($code -eq 0 -and $Mode -eq 'potwierdz-ubytek' -and -not $lossConfirmed) {
  Write-Report 'wynik: NIC DO POTWIERDZENIA (kod 0): nic sie nie zmienilo' | Out-Null
  Write-Say ''
  Write-Say 'Nie bylo czego potwierdzac (powod wyzej). Nic sie nie zmienilo.' 'Green'
} elseif ($code -eq 0 -and $importResult -eq 'declined') {
  Write-Report "wynik: NIC NIE WGRANO (odpowiedz nie)" | Out-Null
  Write-Say ''
  Write-Say 'Nic nie wgrano. Pliku nie ma na serwerze.' 'Green'
} elseif ($code -eq 0) {
  Write-Report "wynik: GOTOWE (kod 0)" | Out-Null
  Write-Say ''
  Write-Say 'GOTOWE' 'Green'
  if ($Mode -eq 'bootstrap') {
    Write-Say 'Kolejne polaczenia ida jako deploy; logowanie roota przez SSH jest wylaczone.'
    Write-Say 'Po aktualizacji systemu serwer moze sam zrestartowac sie najblizszej nocy o 4:30 (czas serwera). To normalne.'
  }
  if ($Mode -eq 'import' -and $ImportPublish) {
    Write-Say 'Kolekcje z listy sa opublikowane, reszta zostala szkicami. Sprawdz je na stronie i w panelu kuratora.'
  } elseif ($Mode -eq 'import') {
    Write-Say 'Szkice sa na serwerze. Obejrzyj je w panelu kuratora; publikujesz je sam, gdy beda gotowe.'
  }
  if ($Mode -eq 'wyloguj') {
    Write-Say 'Wszyscy sa wylogowani. Sprawdz: odswiez strone, na ktorej jestes zalogowany; powinna pokazac przycisk logowania.'
  }
  if ($Mode -eq 'potwierdz-ubytek') {
    Write-Say 'Ubytek zdjec potwierdzony. Alarm zgasnie po najblizszej udanej nocnej kopii (3:15).'
  }
  if ($Mode -eq 'aktualnosci') {
    Write-Say 'Aktualnosci z pliku sa na serwerze (wycofane z pliku znikaja ze strony). Sprawdz je na stronie Aktualnosci.'
  }
  if ($Mode -eq 'cofnij-karty') {
    Write-Say 'Liczba cofnietych kart jest w podsumowaniu wyzej. Powtorne uruchomienie tego samego przedzialu pokaze w podgladzie 0 kart.'
  }
  if ($Mode -eq 'jury') {
    Write-Say 'Raport (opcja 5) pokazuje, kto, co i kiedy. Cofniecie tresci: zawieszenie (2 albo 6); odebranie dostepu (4) nie ukrywa kolekcji.'
  }
  if ($Mode -eq 'zdjecia') {
    if ($photosStopped) {
      Write-Say 'Pobieranie wstrzymane: na serwerze konczy sie miejsce. Napisz agentowi: miejsce.' 'Yellow'
    } elseif ($photosRemaining) {
      Write-Say 'Czesc zdjec czeka jeszcze na pobranie. To nie blad: uruchom to samo polecenie ponownie (-Zdjecia).' 'Yellow'
    } else {
      Write-Say 'Zdjecia sa na serwerze. Jesli ktores sie nie pobraly, powody sa w podsumowaniu wyzej (-PonowBledy ponowi nieudane).'
    }
  }
} else {
  Write-Say ''
  $newsRefusal = ($Mode -eq 'aktualnosci') -and (Test-NewsRefusalResult $code $script:newsOutcome)
  if ($serverBusy -and $code -eq 5) {
    Write-Report 'wynik: ZAJETE (kod 5): inne polecenie jeszcze trwa, nic sie nie zmienilo' | Out-Null
    foreach ($text in $(if ($backupBusy) { $BackupBusyLines } else { $BusyLines })) { Write-Say $text 'Yellow' }
  } elseif ($newsRefusal -and $code -eq 2) {
    Write-Report 'wynik: PLIK ODRZUCONY (kod 2): nic sie nie zmienilo' | Out-Null
    Write-Say 'PLIK ODRZUCONY (kod 2): w pliku sa bledy (numery linii sa wyzej). Na serwerze nic sie nie zmienilo.' 'Yellow'
    Write-Say 'To nie awaria. Napisz agentowi: kod 2 (z raportem); po poprawce pliku powtorz to samo polecenie.' 'Yellow'
  } elseif ($newsRefusal -and $code -eq 3) {
    Write-Report 'wynik: ODMOWA (kod 3): nic sie nie zmienilo' | Out-Null
    Write-Say 'ODMOWA (kod 3): serwer nie przyjal pliku (np. niedozwolona zmiana stanu aktualnosci, zle powiazanie z kolekcja albo miejscem, za duzo aktualnosci). Na serwerze nic sie nie zmienilo.' 'Yellow'
    Write-Say 'To nie awaria: plik jest wgrywany w calosci albo wcale. Napisz agentowi: kod 3 (z raportem); po poprawce pliku powtorz to samo polecenie.' 'Yellow'
  } elseif ($importPartial) {
    Write-Report 'wynik: CZESCIOWO (kod 3): czesc szkicow jest na serwerze' | Out-Null
    Write-Say 'CZESCIOWO WGRANE (kod 3): czesc szkicow jest juz na serwerze, czesc kolekcji (albo ich publikacji) zostala odrzucona.' 'Yellow'
    Write-Say 'To nie jest awaria. Napisz agentowi: czesciowo (z raportem); po ustaleniu przyczyny to samo wgranie mozna powtorzyc.' 'Yellow'
  } elseif ($Mode -eq 'cofnij-karty' -and $code -eq 2) {
    Write-Report 'wynik: BLEDNE DANE (kod 2): nic sie nie zmienilo' | Out-Null
    Write-Say 'BLEDNE DANE (kod 2): przedzial, identyfikator albo powod nie przeszly kontroli polecenia (np. koniec w przyszlosci, poczatek po koncu). Nic sie nie zmienilo.' 'Yellow'
    Write-Say 'To nie awaria. Popraw dane i uruchom polecenie od nowa.' 'Yellow'
  } elseif ($Mode -eq 'cofnij-karty' -and $code -eq 3) {
    Write-Report 'wynik: ODMOWA (kod 3): nic sie nie zmienilo' | Out-Null
    Write-Say 'ODMOWA (kod 3): nie ma wydarzenia o tym identyfikatorze albo to szkic, ktory kart nie daje. Nic sie nie zmienilo.' 'Yellow'
    Write-Say 'To nie awaria. Sprawdz identyfikator wydarzenia i uruchom polecenie od nowa.' 'Yellow'
  } elseif ($Mode -eq 'jury' -and $code -eq 3) {
    Write-Report 'wynik: ODMOWA (kod 3): nic sie nie zmienilo' | Out-Null
    Write-Say 'ODMOWA (kod 3): np. konto z tym adresem nie istnieje (osoba najpierw loguje sie sama kodem z e-maila) albo organizacja nie istnieje. Nic sie nie zmienilo.' 'Yellow'
    Write-Say 'To nie awaria. Popraw przyczyne i powtorz to samo polecenie.' 'Yellow'
  } elseif ($Mode -eq 'potwierdz-ubytek' -and $code -eq 3) {
    Write-Report 'wynik: ODMOWA (kod 3): nic sie nie zmienilo' | Out-Null
    Write-Say 'ODMOWA (kod 3): na serwerze nie ma zadnego zdjecia, a pustego miejsca na zdjecia nie da sie potwierdzic. Nic sie nie zmienilo.' 'Yellow'
    Write-Say 'Ostatnia dobra kopia zdjec zostaje. Napisz agentowi: brak zdjec.' 'Yellow'
  } elseif ($Mode -eq 'potwierdz-ubytek' -and $code -eq 4) {
    Write-Report 'wynik: LICZBA PLIKOW ZMIENILA SIE (kod 4): nic sie nie zmienilo' | Out-Null
    Write-Say 'NIEPOTWIERDZONE (kod 4): od podgladu zmienila sie liczba plikow zdjec (liczby wyzej), a potwierdzasz tylko te, ktora widzisz. Nic sie nie zmienilo.' 'Yellow'
    Write-Say 'Uruchom to samo polecenie jeszcze raz i sprawdz nowe liczby. Zdjec ubywa, a nikt ich nie usuwa? Napisz agentowi: ubytek zdjec.' 'Yellow'
  } elseif ($Mode -eq 'zdjecia' -and $code -eq 3) {
    Write-Report 'wynik: ZAJETE (kod 3): poprzednie pobieranie jeszcze trwa' | Out-Null
    Write-Say 'ZAJETE (kod 3): poprzednie pobieranie jeszcze trwa. Poczekaj 10 minut i uruchom ponownie; to nie awaria.' 'Yellow'
  } elseif ($Mode -eq 'wyloguj') {
    Write-Report "wynik: BLAD WYLOGOWANIA (kod $code): przejete zalogowania moga nadal dzialac" | Out-Null
    Write-Say "NIE WIADOMO, CZY WYLOGOWANO (kod $code). Przejete zalogowania moga nadal dzialac." 'Red'
    if ($code -eq 255) { Write-Say 'Nie bylo polaczenia z serwerem albo sie zerwalo: zle haslo klucza, brak internetu albo serwer nie odpowiada.' 'Red' }
    Write-Say 'Uruchom to samo polecenie jeszcze raz; mozna je powtarzac. Gdy znowu sie nie uda, zamknij serwis (-Zamknij) i napisz agentowi: blad.' 'Red'
  } else {
    Write-Report "wynik: BLAD (kod $code)" | Out-Null
    Write-Say "BLAD (kod $code). Napisz agentowi: blad. Raport jest zapisany." 'Red'
  }
}
Write-Say "Raport: $reportFile"
exit $code
