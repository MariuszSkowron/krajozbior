# Functions of the deployment scripts that need no server and no network (E11 spec, F-K4).
# Dot-sourced by deploy.ps1, deploy-showcase.ps1 and new-deploy-secrets.ps1, and by the unit tests
# (tests/scripts/ops-deploy-lib.test.ts). Nothing here connects anywhere, reads the secrets folder
# or prints a secret.
# Keep this file ASCII-only (Windows PowerShell 5.1 reads BOM-less files as ANSI).

Set-StrictMode -Version Latest

$DeployConfigKeys = @('Address', 'Port', 'SiteHost', 'EmailFrom', 'BackupPublicKey', 'ReportDir',
  'HealthcheckBackupUrl', 'HealthcheckRestoreUrl', 'HealthcheckHealthUrl', 'HealthcheckErrorsUrl',
  'HealthcheckPhotosUrl', 'ImportDir')

# serwer.conf in the owner's secrets folder: KEY=VALUE lines, '#' comments. The server address
# lives only there (never in the public repository).
function Read-DeployConfig([string]$text) {
  $config = @{ Port = 22; SiteHost = 'krajozbior.pl'; EmailFrom = 'noreply@krajozbior.pl' }
  $lineNo = 0
  foreach ($raw in ($text -split "`r?`n")) {
    $lineNo++
    $line = $raw.Trim()
    if ($line -eq '' -or $line.StartsWith('#')) { continue }
    $eq = $line.IndexOf('=')
    if ($eq -lt 1) { throw "serwer.conf, line ${lineNo}: expected KEY=VALUE" }
    $key = $line.Substring(0, $eq).Trim()
    $value = $line.Substring($eq + 1).Trim()
    if ($DeployConfigKeys -notcontains $key) { throw "serwer.conf, line ${lineNo}: unknown key $key" }
    $config[$key] = $value
  }
  if (-not $config.ContainsKey('Address') -or -not (Test-ServerAddress $config.Address)) {
    throw 'serwer.conf: Address must be an IPv4 address or a host name'
  }
  $port = 0
  if (-not [int]::TryParse([string]$config.Port, [ref]$port) -or $port -lt 1 -or $port -gt 65535) {
    throw 'serwer.conf: Port must be a number 1-65535'
  }
  $config.Port = $port
  if (-not (Test-HostName $config.SiteHost)) { throw 'serwer.conf: SiteHost must be a host name' }
  if (-not (Test-EmailAddress $config.EmailFrom)) { throw 'serwer.conf: EmailFrom must be an e-mail address' }
  if ($config.ContainsKey('BackupPublicKey') -and -not (Test-AgePublicKey $config.BackupPublicKey)) {
    throw 'serwer.conf: BackupPublicKey must be an age public key (age1...)'
  }
  foreach ($key in @('HealthcheckBackupUrl', 'HealthcheckRestoreUrl', 'HealthcheckHealthUrl', 'HealthcheckErrorsUrl',
      'HealthcheckPhotosUrl')) {
    if ($config.ContainsKey($key) -and $config[$key] -notmatch '^https://[A-Za-z0-9./_-]+$') {
      throw "serwer.conf: $key must be an https:// address"
    }
  }
  # Folder of the collection files that -Import may send (F-K6); a full Windows path.
  if ($config.ContainsKey('ImportDir') -and
    (-not (Test-WinPathRooted $config.ImportDir) -or $config.ImportDir -match "['`"]")) {
    throw 'serwer.conf: ImportDir must be a full path (C:\...)'
  }
  return $config
}

function Test-HostName([string]$value) {
  return $value -match '^(?=.{1,253}$)([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$'
}

function Test-ServerAddress([string]$value) {
  if ($value -match '^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$') {
    foreach ($i in 1..4) { if ([int]$Matches[$i] -gt 255) { return $false } }
    return $true
  }
  return (Test-HostName $value)
}

function Test-EmailAddress([string]$value) {
  return $value -match '^[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+\.)+[A-Za-z]{2,63}$'
}

function Test-AgePublicKey([string]$value) { return $value -cmatch '^age1[02-9ac-hj-np-z]{58}$' }
function Test-AgeSecretKey([string]$value) { return $value -cmatch '^AGE-SECRET-KEY-1[02-9AC-HJ-NP-Z]{58}$' }

# Only characters that are safe in .env.production (no space, quote or `$`); the server checks the
# same pattern (kz_brevo_swap in remote.sh).
function Test-BrevoKey([string]$value) { return $value -cmatch '^[A-Za-z0-9._-]{20,200}\z' }

# Full lowercase commit hash (40 hex). Short hashes are refused: they are ambiguous.
function Test-CommitSha([string]$value) { return $value -cmatch '^[0-9a-f]{40}$' }

# Reason stored for ever in the operations audit: no e-mail addresses (DB-8), 3-200 characters.
function Test-AuditReason([string]$value) {
  return ($value.Trim().Length -ge 3 -and $value.Length -le 200 -and $value -notmatch '@' -and $value -notmatch "[`r`n']")
}

function New-RandomHex([int]$bytesCount = 24) {
  $bytes = New-Object byte[] $bytesCount
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
  return (($bytes | ForEach-Object { $_.ToString('x2') }) -join '')
}

# Plain text of magazyn.age (before age encrypts it with the deployment passphrase).
function New-VaultText {
  return "KRAJOZBIOR_OWNER_DB_PASSWORD=$(New-RandomHex)`nKRAJOZBIOR_OPS_DB_PASSWORD=$(New-RandomHex)`n"
}

function ConvertFrom-VaultText([string]$text) {
  $vault = @{}
  foreach ($line in ($text -split "`r?`n")) {
    if ($line -match '^(KRAJOZBIOR_OWNER_DB_PASSWORD|KRAJOZBIOR_OPS_DB_PASSWORD)=([A-Za-z0-9]{16,128})$') {
      $vault[$Matches[1]] = $Matches[2]
    }
  }
  foreach ($name in @('KRAJOZBIOR_OWNER_DB_PASSWORD', 'KRAJOZBIOR_OPS_DB_PASSWORD')) {
    if (-not $vault.ContainsKey($name)) { throw "magazyn: missing or invalid $name" }
  }
  return @{ Owner = $vault.KRAJOZBIOR_OWNER_DB_PASSWORD; Ops = $vault.KRAJOZBIOR_OPS_DB_PASSWORD }
}

function ConvertTo-Base64Utf8([string]$value) {
  return [Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($value))
}

# Bash preamble of the payload. Plain values are single-quoted (and may not contain a quote);
# secrets travel base64-encoded and are decoded by kz_b64 (lib.sh) inside the server process.
function New-RemotePreamble([System.Collections.IDictionary]$plain, [System.Collections.IDictionary]$secrets) {
  $lines = New-Object System.Collections.Generic.List[string]
  foreach ($name in ($plain.Keys | Sort-Object)) {
    if ($name -notmatch '^KZ_[A-Z0-9_]+$') { throw "invalid variable name $name" }
    $value = [string]$plain[$name]
    if ($value -match "['`r`n]") { throw "value of $name may not contain a quote or a new line" }
    $lines.Add("$name='$value'")
  }
  foreach ($name in ($secrets.Keys | Sort-Object)) {
    if ($name -notmatch '^KZ_[A-Z0-9_]+$') { throw "invalid variable name $name" }
    $lines.Add("$name=`"`$(kz_b64 '$(ConvertTo-Base64Utf8 ([string]$secrets[$name]))')`"")
  }
  return ($lines -join "`n")
}

# The whole payload is one `{ ... }` block: bash reads it completely before running anything, so
# no command can swallow the rest of the script from standard input. LF line endings only.
function New-RemotePayload([string]$libText, [string]$preamble, [string]$modeText) {
  $body = @(
    '{',
    'set -euo pipefail',
    'exec 2>&1 </dev/null',
    $libText,
    $preamble,
    $modeText,
    'kz_main',
    '}'
  ) -join "`n"
  return (($body -replace "`r", '') + "`n")
}

# Masks what must not reach the report the agent reads: e-mail and IP addresses, the server
# address from serwer.conf and every secret passed in $secrets.
function Protect-ReportLine([string]$line, [string[]]$secrets = @(), [string]$address = '') {
  $out = $line
  foreach ($secret in $secrets) {
    if ($secret -and $secret.Length -ge 6) { $out = $out.Replace($secret, '<sekret>') }
  }
  if ($address) { $out = $out.Replace($address, '<serwer>') }
  $out = $out -replace '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}', '<e-mail>'
  $out = $out -replace '\b(\d{1,3}\.){3}\d{1,3}\b', '<ip>'
  $out = $out -replace '([0-9a-fA-F]{1,4}:)+:[0-9a-fA-F:]*', '<ip>'
  $out = $out -replace '([0-9a-fA-F]{1,4}:){3,7}[0-9a-fA-F]{1,4}', '<ip>'
  return $out
}

# Runs the host-key scan and returns its standard output as one string. The scan tool always
# writes a "# host:22 SSH-2.0-..." comment to stderr; in Windows PowerShell 5.1 a redirected
# stderr line of a native program becomes an error record, which stops the script under
# $ErrorActionPreference = 'Stop'. So the call runs with 'Continue' (same pattern as Invoke-Git
# in wdroz.template.ps1) and the missing key is detected by ConvertFrom-HostKeyScan instead.
function Invoke-HostKeyScan([string]$tool, [int]$port, [string]$address) {
  $old = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try { $lines = & $tool -t ed25519 -p $port $address 2>$null }
  finally { $ErrorActionPreference = $old }
  return (@($lines | Where-Object { $_ -is [string] }) -join "`n")
}

# First ED25519 host key from host-key scan output or from a known_hosts file ("host ssh-ed25519
# AAAA..."; the host is "address" or "[address]:port"). Returns $null when there is none.
function Find-HostKey([string]$text) {
  foreach ($line in ($text -split "`r?`n")) {
    if ($line -match '^\S+\s+(ssh-ed25519)\s+([A-Za-z0-9+/]+={0,2})\s*$') {
      return @{ Type = $Matches[1]; Key = $Matches[2] }
    }
  }
  return $null
}

function ConvertFrom-HostKeyScan([string]$text) {
  $found = Find-HostKey $text
  if (-not $found) { throw 'no ED25519 host key in the scan output' }
  return $found
}

# Second way to read the host key. The Windows ssh-keyscan does not know the key exchange method
# sntrup761x25519-sha512@openssh.com that Ubuntu 24.04 (OpenSSH 9.6) offers, and ends with
# "choose_kex: unsupported KEX method" without a key (first deployment, 29.11), while ssh.exe
# connects fine. So ssh.exe makes a throw-away connection with accept-new and a temporary
# known_hosts file: the login fails (BatchMode, no key), but the server key is stored in that
# file, and only that file is read here. The temporary file is always deleted; the real known_hosts
# is written by the caller after the owner confirms the fingerprint. Returns $null when no key.
function Invoke-HostKeyViaClient([string]$sshTool, [int]$port, [string]$address, [string]$tempFile) {
  $old = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    if (Test-Path -LiteralPath $tempFile) { Remove-Item -LiteralPath $tempFile -Force }
    # A connection to a host whose key the owner has not confirmed yet must not offer any key,
    # use the agent, forward anything, or run a command from the user's ssh config: -F none
    # ignores ~/.ssh/config, the rest turns off every authentication and forwarding channel.
    # Known limit: a space or % in the temp file path would break UserKnownHostsFile (the path
    # lives in the secrets folder and has neither); behaviour is intentionally unchanged.
    $probeArgs = @(
      '-F', 'none', '-T',
      '-o', 'StrictHostKeyChecking=accept-new', '-o', "UserKnownHostsFile=$tempFile", '-o', 'HashKnownHosts=no',
      '-o', 'HostKeyAlgorithms=ssh-ed25519', '-o', 'BatchMode=yes',
      '-o', 'PasswordAuthentication=no', '-o', 'KbdInteractiveAuthentication=no',
      '-o', 'PubkeyAuthentication=no', '-o', 'IdentityAgent=none', '-o', 'IdentitiesOnly=yes',
      '-o', 'ForwardAgent=no', '-o', 'ClearAllForwardings=yes', '-o', 'PermitLocalCommand=no',
      '-o', 'ProxyCommand=none', '-o', 'ProxyJump=none',
      '-o', 'ConnectTimeout=20', '-p', $port, "kz-hostkey@$address", 'exit'
    )
    & $sshTool @probeArgs 2>$null | Out-Null
    if (-not (Test-Path -LiteralPath $tempFile)) { return $null }
    return (Find-HostKey ([IO.File]::ReadAllText($tempFile)))
  }
  finally {
    $ErrorActionPreference = $old
    if (Test-Path -LiteralPath $tempFile) { Remove-Item -LiteralPath $tempFile -Force }
  }
}

# Host key for the first connection: the scan first, ssh.exe when the scan returns no key.
function Get-ServerHostKey([string]$scanTool, [string]$sshTool, [int]$port, [string]$address, [string]$tempFile) {
  $found = Find-HostKey (Invoke-HostKeyScan $scanTool $port $address)
  if ($found) { return $found }
  $found = Invoke-HostKeyViaClient $sshTool $port $address $tempFile
  if ($found) { return $found }
  throw ('Nie udalo sie odczytac klucza serwera ani przez ssh-keyscan, ani przez ssh. ' +
    'Sprawdz adres i port w serwer.conf oraz czy serwer odpowiada. Obejscie reczne: skopiuj linie ' +
    'ssh-ed25519 swojego serwera z ~/.ssh/known_hosts do pliku known_hosts w folderze sekretow (podfolder ssh).')
}

# OpenSSH fingerprint format: SHA256:<base64 of the SHA-256 of the key blob, no padding>.
function Get-HostKeyFingerprint([string]$base64Key) {
  $sha = [System.Security.Cryptography.SHA256]::Create()
  try { $hash = $sha.ComputeHash([Convert]::FromBase64String($base64Key)) } finally { $sha.Dispose() }
  return 'SHA256:' + ([Convert]::ToBase64String($hash).TrimEnd('='))
}

function New-KnownHostsLine([string]$address, [int]$port, [string]$type, [string]$key) {
  $hostPart = if ($port -eq 22) { $address } else { "[$address]:$port" }
  return "$hostPart $type $key"
}

# Arguments of the remote-shell client for one connection. Fixed options: our key only, no agent,
# never a password prompt (a typed root password would let the bootstrap copy a wrong key file
# to `deploy`; review F-K4, S6), the pinned host key only (StrictHostKeyChecking=yes),
# keep-alive during long builds.
function Get-RemoteShellArgs([string]$keyFile, [string]$knownHosts, [string]$user, [string]$address, [int]$port) {
  return @(
    '-i', $keyFile,
    '-o', 'IdentitiesOnly=yes',
    '-o', 'IdentityAgent=none',
    '-o', 'PreferredAuthentications=publickey',
    '-o', 'PasswordAuthentication=no',
    '-o', 'KbdInteractiveAuthentication=no',
    '-o', "UserKnownHostsFile=$knownHosts",
    '-o', 'StrictHostKeyChecking=yes',
    '-o', 'ServerAliveInterval=30',
    '-o', 'ConnectTimeout=20',
    '-p', [string]$port,
    "$user@$address",
    'bash -s'
  )
}

# Windows PowerShell 5.1 has no ProcessStartInfo.ArgumentList: one command line, quoted like the
# C runtime expects (a space or quote forces quotes; inner quotes are escaped).
function Join-NativeArgs([string[]]$arguments) {
  $quoted = foreach ($a in $arguments) {
    if ($a -ne '' -and $a -notmatch '[\s"]') { $a }
    else { '"' + ($a -replace '(\\*)"', '$1$1\"' -replace '(\\+)$', '$1$1') + '"' }
  }
  return ($quoted -join ' ')
}

# Starts the process and writes the payload to its standard input as UTF-8 WITHOUT a byte order
# mark. Windows PowerShell 5.1 (.NET Framework) builds the standard-input writer from
# [Console]::InputEncoding; with code page 65001 (UTF-8 console) that encoding writes a BOM
# first, and bash then reads "<BOM>{" as an unknown command and stops before anything runs
# (found in the showcase rehearsal, 21.11). The console encoding is switched for the start only.
function Start-PayloadProcess([System.Diagnostics.ProcessStartInfo]$psi, [string]$payload) {
  $utf8 = New-Object Text.UTF8Encoding($false)
  $previous = $null
  try { $previous = [Console]::InputEncoding; [Console]::InputEncoding = $utf8 } catch { $previous = $null }
  try { $process = [System.Diagnostics.Process]::Start($psi) }
  finally { if ($null -ne $previous) { try { [Console]::InputEncoding = $previous } catch { } } }
  $bytes = $utf8.GetBytes($payload)
  # A client that ends before it reads everything (no connection, wrong passphrase of the key)
  # breaks the pipe. That is not an error of its own: the caller reads the exit code and says what
  # happened. The server runs nothing then, because the payload is one block (New-RemotePayload).
  try {
    $process.StandardInput.BaseStream.Write($bytes, 0, $bytes.Length)
    $process.StandardInput.BaseStream.Flush()
    $process.StandardInput.Close()
  } catch [System.IO.IOException] { }
  return $process
}

# What the owner reads after -Zamknij: Result goes to the report (never the password), Lines only
# to the owner's window. The password is shown whenever the server wrote the gate, also after an
# error, because from that moment it is the valid one.
function Get-CloseNotice([int]$code, [bool]$gateWritten, [string]$password) {
  $lines = New-Object System.Collections.Generic.List[object]
  function Add-Line([string]$text, [string]$color = 'Gray') { $lines.Add(@{ Text = $text; Color = $color }) }
  switch ($code) {
    0 {
      $result = 'wynik: GOTOWE (kod 0)'
      Add-Line 'GOTOWE: serwis jest zamkniety.' 'Green'
      Add-Line 'Sprawdz w oknie prywatnym przegladarki, ze strona pyta o haslo.'
      Add-Line 'Poprawke wdrazasz jak zwykle (-Commit), serwis zostaje przy tym za haslem. Otwiera go -Otworz.'
    }
    4 {
      $result = 'wynik: SERWIS WYLACZONY (kod 4): hasla nie udalo sie wlaczyc, Caddy zatrzymany'
      Add-Line 'SERWIS WYLACZONY (kod 4): hasla nie udalo sie wlaczyc, wiec serwer wylaczyl cala strone. Nikt nie wejdzie, Ty tez nie.' 'Yellow'
      if ($gateWritten) { Add-Line 'Napisz agentowi: kod 4 (z raportem). Strone wlaczy wdrozenie poprawki (-Commit), nadal za haslem.' 'Yellow' }
      else { Add-Line 'Napisz agentowi: kod 4 (z raportem). Po usunieciu przyczyny uruchom -Zamknij jeszcze raz, dopiero potem -Commit. Bez tego strona moze wrocic bez hasla.' 'Yellow' }
    }
    default {
      $result = "wynik: BLAD ZAMYKANIA (kod $code): strona moze byc nadal otwarta"
      Add-Line "NIE UDALO SIE ZAMKNAC SERWISU (kod $code). Strona moze byc nadal otwarta." 'Red'
      if ($code -eq 255 -and -not $gateWritten) { Add-Line 'Nie bylo polaczenia z serwerem: zle haslo klucza, brak internetu albo serwer nie odpowiada.' 'Red' }
      if ($code -eq 255 -and $gateWritten) { Add-Line 'Polaczenie zerwalo sie w trakcie; serwer konczy zamykanie sam. Sprawdz strone za 3 minuty.' 'Red' }
      Add-Line 'Sprobuj jeszcze raz. Gdy znowu sie nie uda, wylacz serwer w panelu netcup (instrukcja awaryjna) i napisz agentowi: blad.' 'Red'
    }
  }
  if ($gateWritten) {
    Add-Line ''
    Add-Line '  Haslo zapisane na serwerze:' 'Yellow'
    Add-Line "    uzytkownik: krajozbior    haslo: $password" 'Yellow'
    Add-Line '  Zapisz je teraz w menedzerze hasel. Nie trafia do raportu. Zgubione? Uruchom -Zamknij jeszcze raz.'
  }
  return @{ Result = $result; Lines = $lines.ToArray() }
}

# Another command or a daily job holds the lock on the server (kz_secrets_lock in lib.sh).
$BusyLines = @(
  'ZAJETE (kod 5): na serwerze jeszcze trwa inne polecenie albo codzienne zadanie. Nic sie nie zmienilo.',
  'To nie awaria. Poczekaj kilka minut i uruchom to samo polecenie jeszcze raz. Po 30 minutach nadal zajete? Napisz agentowi: zajete.'
)

# The nightly backup holds the lock of the photos (kz_media_lock in lib.sh); their archive can take hours.
$BackupBusyLines = @(
  'ZAJETE (kod 5): na serwerze trwa nocna kopia. Nic sie nie zmienilo.',
  'To nie awaria. Kopia zdjec moze trwac kilka godzin, wiec uruchom to samo polecenie jeszcze raz po poludniu. Wieczorem nadal zajete? Napisz agentowi: zajete.'
)

# The preview of -PotwierdzUbytekZdjec (kz_mode_potwierdz_ubytek in remote.sh): Files is the present
# number, which the owner confirms, and Lines are for the owner's window. $null for any other line, so
# without the numbers nobody is asked and nothing is confirmed.
function Get-LossPreview([string]$line) {
  if ($line -notmatch 'plikow zdjec w ostatniej dobrej kopii: (\d{1,9}|nie wiadomo ile), teraz: (\d{1,9})(?:, brakuje: (\d{1,9}))?\s*$') { return $null }
  $before = $Matches[1]
  $files = [int]$Matches[2]
  $gone = if ($Matches.ContainsKey(3)) { $Matches[3] } else { 'nie wiadomo ile' }
  $lines = @(
    'Pliki zdjec (jedno zdjecie to 2 albo 3 pliki):',
    "  w ostatniej dobrej kopii:  $before",
    "  teraz na serwerze:         $files",
    "  brakuje:                   $gone"
  )
  return @{ Files = $files; Lines = $lines }
}

# What the owner reads after -KluczBrevo (exit codes of kz_mode_klucz_brevo). Every other code,
# also a lost connection, means that the result is not known: the server ends its work alone.
# $busy: another command holds the lock. $sameKey: the pasted key was already in the file.
function Get-BrevoKeyNotice([int]$code, [bool]$busy = $false, [bool]$sameKey = $false) {
  $lines = New-Object System.Collections.Generic.List[object]
  function Add-Line([string]$text, [string]$color = 'Gray') { $lines.Add(@{ Text = $text; Color = $color }) }
  switch ($code) {
    0 {
      $result = 'wynik: GOTOWE (kod 0)'
      if ($sameKey) {
        # "Delete the old key" would delete the one in use.
        Add-Line 'GOTOWE, ale wkleiles ten sam klucz, ktory juz byl na serwerze.' 'Yellow'
        Add-Line 'Wlasnie ten klucz wyciekl? Usun go w Brevo teraz, utworz nowy i uruchom polecenie jeszcze raz, a na koncu -WylogujWszystkich.' 'Yellow'
        Add-Line 'To zwykla wymiana? Utworz w Brevo nowy klucz i uruchom polecenie jeszcze raz.'
        Add-Line 'Powtarzasz przerwana wymiane? Wszystko w porzadku, tego klucza nie usuwaj. Wyciekl poprzedni? Uruchom teraz -WylogujWszystkich.'
      } else {
        Add-Line 'GOTOWE: klucz Brevo wymieniony.' 'Green'
      }
      Add-Line 'Teraz zaloguj sie kodem z e-maila w oknie prywatnym przegladarki.'
      if (-not $sameKey) {
        Add-Line 'Kod przyszedl? Usun stary klucz w panelu Brevo, jesli jeszcze tam jest.'
        # The codes are in the text of the e-mails, which the key could read; a session outlives the key.
        Add-Line 'Klucz wyciekl? Uruchom teraz -WylogujWszystkich: ktos mogl czytac kody logowania.' 'Yellow'
      }
      Add-Line 'Klucz jest jeszcze w schowku: skopiuj teraz cokolwiek innego.'
    }
    5 {
      if ($busy) {
        $result = 'wynik: ZAJETE (kod 5): inne polecenie jeszcze trwa, nic sie nie zmienilo'
        foreach ($text in $BusyLines) { Add-Line $text 'Yellow' }
      } else {
        $result = 'wynik: NIC SIE NIE ZMIENILO (kod 5)'
        Add-Line 'NIC SIE NIE ZMIENILO (kod 5). Powod jest wyzej. Popraw go i uruchom polecenie jeszcze raz.' 'Yellow'
      }
      Add-Line 'Jesli stary klucz jest juz usuniety w Brevo, kody nie przychodza, dopoki nie zobaczysz GOTOWE.' 'Yellow'
    }
    6 {
      $result = 'wynik: NOWY KLUCZ NIE ZAPISANY (kod 6): aplikacja nie wstala, wrocil poprzedni plik'
      Add-Line 'NOWY KLUCZ NIE ZOSTAL ZAPISANY (kod 6): aplikacja z nim nie wstala, wiec wrocil poprzedni. Serwis dziala.' 'Yellow'
      Add-Line 'Stary klucz, jesli go usunieto w Brevo, nie wysyla kodow. Powtorz polecenie; drugi raz to samo: napisz agentowi: kod 6.' 'Yellow'
    }
    7 {
      $result = 'wynik: SERWIS NIE DZIALA (kod 7): aplikacja nie wstala ani z nowym, ani z poprzednim plikiem'
      Add-Line 'SERWIS NIE DZIALA (kod 7). Uruchom to samo polecenie jeszcze raz.' 'Red'
      Add-Line 'Drugi raz to samo: uruchom -Diagnoza i napisz agentowi: kod 7.' 'Red'
    }
    default {
      $result = "wynik: NIE WIADOMO, CZY WYMIENIONO (kod $code)"
      Add-Line "NIE WIADOMO, CZY WYMIENIONO KLUCZ (kod $code)." 'Red'
      if ($code -eq 255) { Add-Line 'Nie bylo polaczenia z serwerem albo sie zerwalo: zle haslo klucza, brak internetu albo serwer nie odpowiada.' 'Red' }
      Add-Line 'Odczekaj 10 minut i uruchom to samo polecenie jeszcze raz; mozna je powtarzac. Nie masz juz nowego klucza? Utworz w Brevo nastepny.' 'Red'
    }
  }
  return @{ Result = $result; Lines = $lines.ToArray() }
}

# --- -WymienHasla: the password vault on the owner's computer --------------------------------------
# The new vault waits next to the old one (magazyn.age.nowy-<time>) until the server says what
# happened. A file that stays means a run whose result nobody knows.

function Get-PendingVaults([string]$vaultFile) {
  Get-ChildItem -LiteralPath (Split-Path -Parent $vaultFile) -File |
    Where-Object { $_.Name -like "$(Split-Path -Leaf $vaultFile).nowy-*" } | ForEach-Object { $_.FullName }
}

# Random passwords of `owner` and `ops` in a new encrypted file. $encrypt (text, file) and $decrypt
# (file) run age, which asks for the passphrase itself; the plain text never touches the disk. The
# file is opened again before anything changes on the server, so a typing mistake in the new
# passphrase cannot lock the owner out. A failure or Ctrl+C leaves no file.
function New-PendingVault([string]$vaultFile, [datetime]$when, [scriptblock]$encrypt, [scriptblock]$decrypt) {
  $file = "$vaultFile.nowy-$($when.ToString('yyyyMMdd-HHmmss'))"
  $checked = $false
  try {
    $text = New-VaultText
    & $encrypt $text $file | Out-Null
    if (-not (Test-Path -LiteralPath $file)) { throw 'Nie udalo sie utworzyc nowego magazynu hasel. Nic sie nie zmienilo; uruchom polecenie jeszcze raz.' }
    $wanted = ConvertFrom-VaultText $text
    try { $found = ConvertFrom-VaultText ((& $decrypt $file) -join "`n") } catch { $found = $null }
    if (-not $found -or $found.Owner -cne $wanted.Owner -or $found.Ops -cne $wanted.Ops) {
      throw 'Nowy magazyn nie otwiera sie wpisanym haslem (literowka?). Nic sie nie zmienilo; uruchom polecenie jeszcze raz.'
    }
    $checked = $true
    return @{ File = $file; Owner = $wanted.Owner; Ops = $wanted.Ops }
  } finally {
    if (-not $checked -and (Test-Path -LiteralPath $file)) { Remove-Item -LiteralPath $file -Force }
  }
}

# After the answer of the server ($code, see kz_passwords_swap in remote.sh). 0 and 8: the passwords
# in the database are the new ones, so the new vault takes the place of the old one and vaults of
# earlier runs go away. 5: this run changed nothing, only its own vault goes away. Every other code:
# not known, both stay. Vault = replaced | failed | removed | kept; Earlier = a vault of an earlier
# run without a known result is still there.
function Complete-VaultChange([string]$vaultFile, [string]$pending, [int]$code) {
  $earlier = @(Get-PendingVaults $vaultFile | Where-Object { (Split-Path -Leaf $_) -ne (Split-Path -Leaf $pending) })
  if ($code -eq 0 -or $code -eq 8) {
    try {
      if (Test-Path -LiteralPath $vaultFile) { [IO.File]::Replace($pending, $vaultFile, "$vaultFile.poprzedni") }
      else { [IO.File]::Move($pending, $vaultFile) }
    } catch { return @{ Vault = 'failed'; Earlier = $false } }
    foreach ($file in $earlier) { try { Remove-Item -LiteralPath $file -Force -ErrorAction Stop } catch { } }
    return @{ Vault = 'replaced'; Earlier = $false }
  }
  if ($code -eq 5) {
    try { Remove-Item -LiteralPath $pending -Force -ErrorAction Stop } catch { }
    return @{ Vault = 'removed'; Earlier = ($earlier.Count -gt 0) }
  }
  return @{ Vault = 'kept'; Earlier = ($earlier.Count -gt 0) }
}

# What the owner reads after -WymienHasla. $busy: another command holds the lock. $earlier and
# $vaultFailed come from Complete-VaultChange. $wrongAccepted: the database took a wrong password,
# which repeating the command does not repair.
function Get-PasswordsNotice([int]$code, [bool]$busy = $false, [bool]$earlier = $false, [bool]$vaultFailed = $false, [bool]$wrongAccepted = $false) {
  $lines = New-Object System.Collections.Generic.List[object]
  function Add-Line([string]$text, [string]$color = 'Gray') { $lines.Add(@{ Text = $text; Color = $color }) }
  if ($vaultFailed) {
    Add-Line 'HASLA NA SERWERZE SA NOWE, ALE MAGAZYN NA TYM KOMPUTERZE ZOSTAL STARY.' 'Red'
    if ($wrongAccepted) { Add-Line 'Napisz o tym agentowi: magazyn.' 'Red' }
    else { Add-Line 'Uruchom to samo polecenie jeszcze raz, bo bez tego -Commit, -Admin i -Import nie zadzialaja. Drugi raz to samo: napisz agentowi: magazyn.' 'Red' }
  }
  switch ($code) {
    0 {
      if ($vaultFailed) {
        $result = 'wynik: HASLA WYMIENIONE (kod 0), ale magazyn na komputerze zostal stary'
      } else {
        $result = 'wynik: GOTOWE (kod 0)'
        Add-Line 'GOTOWE: hasla wymienione, wszyscy wylogowani.' 'Green'
      }
      Add-Line 'Zaloguj sie od nowa kodem z e-maila w oknie prywatnym przegladarki.'
      Add-Line 'Stare hasla wyciekly? Napisz agentowi: sprawdz baze. Ktos mogl cos w niej zmienic, a nowe hasla tego nie cofna.' 'Yellow'
      Add-Line 'To po kradziezy laptopa albo po przywroceniu migawki serwera? Wymien teraz takze klucz do e-maili: -KluczBrevo.' 'Yellow'
    }
    5 {
      if ($busy) {
        $result = 'wynik: ZAJETE (kod 5): inne polecenie jeszcze trwa, nic sie nie zmienilo'
        foreach ($text in $BusyLines) { Add-Line $text 'Yellow' }
      } else {
        $result = 'wynik: NIC SIE NIE ZMIENILO (kod 5)'
        Add-Line 'NIC SIE NIE ZMIENILO (kod 5). Powod jest wyzej. Uruchom polecenie jeszcze raz; drugi raz to samo: napisz agentowi: kod 5.' 'Yellow'
      }
      if ($earlier) {
        $result += '; wynik wczesniejszej proby nieznany'
        Add-Line 'Uwaga: tak skonczylo sie to uruchomienie, ale poprzednie moglo zmienic hasla. Powtarzaj, az zobaczysz GOTOWE.' 'Red'
      }
    }
    8 {
      if ($wrongAccepted) {
        $result = 'wynik: BAZA PRZYJMUJE ZLE HASLO (kod 8): hasla zmienione'
        Add-Line 'HASLA ZMIENIONE, ALE BAZA PRZYJMUJE TEZ ZLE HASLO (kod 8). Powtarzanie tego nie naprawi.' 'Red'
        Add-Line 'Zamknij serwis (-Zamknij) i napisz agentowi: baza przyjmuje zle haslo.' 'Red'
      } else {
        $result = 'wynik: HASLA ZMIENIONE, SERWIS NIE DZIALA (kod 8)'
        Add-Line 'HASLA ZMIENIONE, SERWIS NIE DZIALA (kod 8). Uruchom to samo polecenie jeszcze raz.' 'Red'
        Add-Line 'Drugi raz to samo: uruchom -Diagnoza i napisz agentowi: kod 8.' 'Red'
      }
      if ($vaultFailed) { $result += '; magazyn na komputerze zostal stary' }
    }
    default {
      $result = "wynik: NIE WIADOMO, CZY ZMIENIONO HASLA (kod $code)"
      Add-Line "NIE WIADOMO, CZY ZMIENIONO HASLA (kod $code)." 'Red'
      if ($wrongAccepted) {
        $result += '; baza przyjmuje zle haslo'
        Add-Line 'BAZA PRZYJMUJE ZLE HASLO. Powtarzanie tego nie naprawi.' 'Red'
        Add-Line 'Zamknij serwis (-Zamknij) i napisz agentowi: baza przyjmuje zle haslo.' 'Red'
      } else {
        if ($code -eq 255) { Add-Line 'Nie bylo polaczenia z serwerem albo sie zerwalo: zle haslo klucza, brak internetu albo serwer nie odpowiada.' 'Red' }
        Add-Line 'Odczekaj 10 minut i uruchom to samo polecenie jeszcze raz; mozna je powtarzac. Do tego czasu inne polecenia moga nie dzialac.' 'Red'
      }
    }
  }
  return @{ Result = $result; Lines = $lines.ToArray() }
}

# Mode -> account on the server: only the bootstrap connects as root (the key netcup installed);
# it creates `deploy` and switches root login off.
function Get-RemoteUser([string]$mode) {
  if ($mode -eq 'bootstrap') { return 'root' }
  return 'deploy'
}

function Get-ReportFileName([datetime]$when, [string]$mode) {
  return ('{0}-{1}.log' -f $when.ToString('yyyy-MM-dd-HHmmss'), $mode)
}

# Second layer for every git call the owner's scripts make (review F-K4, A1): the first layer is
# that they only touch the clean clone in the secrets folder. A repository's own .git\config can
# make `git status`/`fetch`/`checkout` run a program (core.fsmonitor, hooks); these options switch
# that off. NUL is Windows' empty device, so no hooks folder exists.
$SafeGitOptions = @('-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=NUL', '-c', 'core.pager=cat',
  '-c', 'protocol.ext.allow=never')

function Get-SafeGitArgs([string[]]$argv) { return @($SafeGitOptions + $argv) }

# new-deploy-secrets.ps1 runs only from the clean clone <secrets>\repo (never from the code folder
# or a worktree the agent can write to): a script from there could have been changed by the agent.
function Test-RunsFromSecretsRepo([string]$scriptRoot, [string]$secretsDir) {
  if (-not $secretsDir -or -not $scriptRoot) { return $false }
  $expected = (Resolve-WinPath ((Join-WinPath $secretsDir 'repo\scripts\ops'))).TrimEnd('\', '/')
  $actual = (Resolve-WinPath $scriptRoot).TrimEnd('\', '/')
  return [string]::Equals($expected, $actual, [StringComparison]::OrdinalIgnoreCase)
}

# Windows paths as plain text, so the checks refuse (not throw) and behave the same on any system
# (Join-Path/GetFullPath need a real `C:` drive; the CI runs these checks on Linux).
# The text branch (non-Windows) exists for the tests in CI, not for production use.
function Join-WinPath([string]$base, [string]$child) {
  return ($base.TrimEnd('\', '/') + '\' + $child)
}

function Test-WinPathRooted([string]$path) {
  if ([IO.Path]::DirectorySeparatorChar -eq '\') { return [IO.Path]::IsPathRooted($path) }
  return ($path -match '^([A-Za-z]:[\\/]|\\\\)')
}

function Resolve-WinPath([string]$path) {
  if ([IO.Path]::DirectorySeparatorChar -eq '\') { return [IO.Path]::GetFullPath($path) }
  $parts = New-Object System.Collections.Generic.List[string]
  foreach ($segment in ($path -replace '/', '\').Split('\')) {
    if ($segment -eq '..') { if ($parts.Count -gt 1) { $parts.RemoveAt($parts.Count - 1) } }
    elseif ($segment -ne '.' -and ($segment -ne '' -or $parts.Count -eq 0)) { $parts.Add($segment) }
  }
  return ($parts -join '\')
}

# Folder of the report (no secrets): -ReportDir, else raporty\ in the secrets folder.
function Resolve-ReportDir([string]$reportDir, [string]$secretsDir) {
  if ($reportDir -eq '') {
    if (-not $secretsDir) { throw 'Brak folderu sekretow; podaj -ReportDir (pelna sciezka).' }
    return (Join-WinPath $secretsDir 'raporty')
  }
  if (-not (Test-WinPathRooted $reportDir)) { throw 'ReportDir musi byc pelna sciezka (np. C:\...\.data\deploy).' }
  return (Resolve-WinPath $reportDir)
}

# Healthcheck addresses missing from serwer.conf, as lines to append (existing keys stay).
function Get-MissingConfigLines([string]$configText, [hashtable]$wanted) {
  $present = @{}
  foreach ($raw in ($configText -split "`r?`n")) {
    $eq = $raw.IndexOf('=')
    if ($eq -gt 0 -and -not $raw.TrimStart().StartsWith('#')) { $present[$raw.Substring(0, $eq).Trim()] = $true }
  }
  $lines = @()
  foreach ($key in ($wanted.Keys | Sort-Object)) {
    if ($wanted[$key] -ne '' -and -not $present.ContainsKey($key)) { $lines += "$key=$($wanted[$key])" }
  }
  return $lines
}

# --- Target "showcase": rehearsal on the local showcase (spec 5.4, D-E11-8) -------------------

# Modes the rehearsal can run locally; the other modes need the server (Caddy, systemd, root).
$ShowcaseModes = @('initial', 'commit', 'aktualnosci')

# Checks the arguments of deploy.ps1 for the chosen target. The server needs the secrets folder
# and the public repository address; the showcase refuses both, so it can never read the folder
# or reach the server.
function Assert-DeployTarget([string]$target, [string]$mode, [string]$secretsDir, [string]$repoUrl) {
  switch ($target) {
    'server' {
      if (-not $secretsDir) { throw 'Cel server: brak -SecretsDir.' }
      if (-not $repoUrl) { throw 'Cel server: brak -RepoUrl.' }
    }
    'showcase' {
      if ($secretsDir -or $repoUrl) {
        throw 'Cel showcase nie uzywa folderu sekretow ani adresu repozytorium (bez -SecretsDir i -RepoUrl).'
      }
      # Not in $ShowcaseModes: the mode `jury` (demo access for the jury) needs the real server.
      if ($ShowcaseModes -notcontains $mode) {
        throw "Cel showcase: tylko tryby $($ShowcaseModes -join ', ') (tryb $mode wymaga serwera)."
      }
    }
    default { throw "Nieznany cel: $target" }
  }
}

# Compose project of the rehearsal: krajozbior-<name>, never the server project `krajozbior`.
function Test-ShowcaseProject([string]$name) {
  return ($name -cmatch '^krajozbior-[a-z0-9]+(-[a-z0-9]+)*$')
}

# Port of the rehearsal app: unprivileged and none of the ports of the owner's environment
# (3000, 5432) or of scripts/test-env (3100, 55432, 55433).
function Test-ShowcasePort([int]$port) {
  return ($port -ge 1024 -and $port -le 65535 -and @(3000, 3100, 5432, 55432, 55433) -notcontains $port)
}

# Data folder name under .data/: krajozbior-showcase -> showcase (the showcase's own folder).
function Get-ShowcaseDataName([string]$project) {
  return $project.Substring('krajozbior-'.Length)
}

# Git Bash, never the WSL `bash.exe` of System32 (it would run in another system).
function Find-GitBash([string[]]$candidates = @(
    (Join-Path $env:ProgramFiles 'Git\bin\bash.exe'),
    (Join-Path $env:ProgramFiles 'Git\usr\bin\bash.exe'))) {
  foreach ($c in $candidates) {
    if ($c -and $c -notmatch '(?i)\\system32\\' -and (Test-Path -LiteralPath $c)) { return $c }
  }
  throw 'Brak Git Bash (C:\Program Files\Git\bin\bash.exe).'
}

# Environment of the local bash process: configuration only, no secrets (the showcase passwords
# stay in secrets.env, which Compose reads itself). Paths use forward slashes.
function Get-ShowcaseEnvironment([string]$project, [int]$port, [string]$dataDir, [string]$overlay) {
  $data = $dataDir -replace '\\', '/'
  return [ordered]@{
    KZ_TARGET           = 'showcase'
    KZ_PROJECT          = $project
    KZ_ROOT             = "$data/deploy"
    KZ_RUN              = "$data/deploy/run"
    KZ_SHOWCASE_DATA    = $data
    KZ_SHOWCASE_PORT    = [string]$port
    KZ_SHOWCASE_OVERLAY = $overlay -replace '\\', '/'
    KZ_PGDATA_VOLUME    = "$project-pgdata"
    KZ_IMAGE_REPOS      = "$project-app $project-ops"
    KZ_DUMP_SUFFIX      = 'dump'
  }
}

# --- Mode aktualnosci: a news file to the server (spec E7-R, 14.4, E7-R2b) ----------------------
# Reuses the helpers of mode import below (Test-WinDrivePath, Test-WinPathInside, Get-WinPathLeaf,
# Get-ImportFileDiskProblem, Get-Sha256Hex, Invoke-ImportFlow); they are looked up when called.

# A news file is small text (at most 200 posts per organisation): 2 MiB is far above any real file.
$NewsMaxBytes = 2 * 1024 * 1024

# Only files named like the files of the editorial team in the documentation repository.
function Test-NewsFileName([string]$name) {
  return ($name -cmatch '^aktualnosci-[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.ndjson$')
}

# Checks of the path alone (text only, so the same on Linux CI): a full path with a drive letter
# and the fixed name pattern. Used by the server mode (together with ImportDir) and by the
# showcase (no ImportDir there). Returns a Polish message, or ''.
function Get-NewsFileNameProblem([string]$path) {
  if (-not $path) { return 'Brak pliku: podaj -Aktualnosci <pelna sciezka pliku>.' }
  if (-not (Test-WinDrivePath $path)) {
    return 'Podaj pelna sciezke pliku z litera dysku (np. C:\...\aktualnosci-nazwa.ndjson).'
  }
  if (-not (Test-NewsFileName (Get-WinPathLeaf $path))) {
    return 'Zla nazwa pliku: oczekiwane aktualnosci-<nazwa>.ndjson (litery, cyfry, kropka, _ i -).'
  }
  return ''
}

# Server mode: the name checks plus the place. The file lies in ImportDir from serwer.conf (the
# same folder as the collection files) and never in the secrets folder, so a command line handed
# to the owner cannot send a key or the vault. Returns a Polish message, or ''.
function Get-NewsFileProblem([string]$path, [string]$importDir, [string]$secretsDir) {
  $problem = Get-NewsFileNameProblem $path
  if ($problem) { return $problem }
  if (-not $importDir) {
    return 'serwer.conf nie ma ImportDir (folder z plikami). Dopisze go new-deploy-secrets.ps1 -OdswiezWdroz -ImportDir <folder>.'
  }
  if ($secretsDir -and (Test-WinPathInside $path $secretsDir)) {
    return 'Plik lezy w folderze sekretow; takiego pliku skrypt nie wysyla.'
  }
  if (-not (Test-WinPathInside $path $importDir)) {
    return "Plik musi lezec w folderze ImportDir z serwer.conf ($importDir)."
  }
  return ''
}

# Content check on the bytes about to be sent: a news file is NDJSON in UTF-8, so the first byte is
# `{` (a key, the vault or a BOM start otherwise), the size is 1 B - 2 MiB, and the bytes are valid
# UTF-8 (a file saved by an editor in the Windows-1250 code page would turn the Polish letters of
# the titles into rubbish on the public page). Returns a Polish message, or ''.
function Get-NewsContentProblem([byte[]]$bytes) {
  if ($null -eq $bytes -or $bytes.Length -lt 1) { return 'Plik jest pusty.' }
  if ($bytes.Length -gt $NewsMaxBytes) { return 'Plik jest wiekszy niz 2 MiB.' }
  if ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF) {
    return 'Plik ma znacznik BOM na poczatku. Zapisz go jako UTF-8 bez BOM. Nic nie wyslano.'
  }
  if ($bytes[0] -ne 0x7B) { return 'Plik nie wyglada na aktualnosci (pierwszy znak to nie {). Nic nie wyslano.' }
  try { $null = (New-Object Text.UTF8Encoding($false, $true)).GetString($bytes) }
  catch { return 'Plik nie jest zapisany w UTF-8 (polskie litery by sie zepsuly). Zapisz go jako UTF-8 bez BOM. Nic nie wyslano.' }
  return ''
}

# Reason stored for ever in the operations audit: the file name only (no e-mail, no quote).
function New-NewsReason([string]$fileName) {
  $reason = "Publikacja aktualnosci z pliku $fileName"
  if (-not (Test-AuditReason $reason)) { throw 'Nazwa pliku nie nadaje sie do powodu w dzienniku.' }
  return $reason
}

# Counts of states as Polish words; unknown keys stay as they are.
function Format-NewsCounts($object) {
  if ($null -eq $object) { return 'brak' }
  $labels = @{ created = 'nowe'; new = 'nowe'; updated = 'zmienione'; changed = 'zmienione';
    unchanged = 'bez zmian'; noop = 'bez zmian'; withdrawn = 'wycofane' }
  $pairs = @($object.PSObject.Properties | ForEach-Object {
      $label = if ($labels.ContainsKey($_.Name)) { $labels[$_.Name] } else { $_.Name }
      "$label=$($_.Value)"
    })
  if ($pairs.Count -eq 0) { return 'brak' }
  return ($pairs -join ', ')
}

# The `outcome` word of the summary line of news:import ('' for any other line, also for a line
# that only mentions it). Same recognition as Format-NewsSummary: the line starts with {"outcome".
function Get-NewsOutcome([string]$line) {
  $text = $line.Trim()
  if (-not $text.StartsWith('{"outcome"')) { return '' }
  try { $o = $text | ConvertFrom-Json } catch { return '' }
  return [string](Get-JsonField $o 'outcome')
}

# Exit code 2 or 3 of news:import is shown as the yellow "nothing changed" only when the command
# itself said so with a matching summary line: 2 with outcome invalid (file errors), 3 with
# rejected or refused. Code 2 or 3 without such a line (a wrong flag, a server setting, a broken
# payload) is a failure and stays red (review E7-R2b, S1).
function Test-NewsRefusalResult([int]$code, [string]$outcome) {
  if ($code -eq 2) { return ($outcome -ceq 'invalid') }
  if ($code -eq 3) { return ($outcome -ceq 'rejected' -or $outcome -ceq 'refused') }
  return $false
}

# One Polish line for the summary line of news:import (JSON on standard output), or $null for any
# other line (the preview lines with the titles pass through unchanged). Counts and codes only.
# The JSON shape is the proposal of E7-R2b; E7-R2a may rename fields (the fallback prints the
# outcome word alone).
function Format-NewsSummary([string]$line) {
  $text = $line.Trim()
  if (-not $text.StartsWith('{"outcome"')) { return $null }
  try { $o = $text | ConvertFrom-Json } catch { return $null }
  $inFile = "w pliku $(Get-JsonField $o 'lines') aktualnosci"
  switch ([string](Get-JsonField $o 'outcome')) {
    'preview' { return "Podglad ($inFile): $(Format-NewsCounts (Get-JsonField $o 'states')). Nic jeszcze nie zapisano." }
    'applied' { return "Wgrane ($inFile): $(Format-NewsCounts (Get-JsonField $o 'results'))." }
    'invalid' { return "Plik nie przeszedl kontroli: $(Get-JsonField $o 'errorCount') bledow (numery linii wyzej). Nic sie nie zmienilo." }
    'refused' { return "Odmowa: $(Get-JsonField $o 'code'). Nic sie nie zmienilo." }
    'rejected' { return "Odmowa: $(Get-JsonField $o 'code'). Nic sie nie zmienilo (plik jest wgrywany w calosci albo wcale)." }
  }
  return $null
}

# --- Mode import: a collection file to the server (spec 5.6, F-K6) ------------------------------

# Same limit as catalog:import (MAX_IMPORT_FILE_BYTES).
$ImportMaxBytes = 8 * 1024 * 1024

# Only files of the public profile, named like the files in the documentation repository.
function Test-ImportFileName([string]$name) {
  return ($name -cmatch '^[A-Za-z0-9][A-Za-z0-9._-]{0,100}-public\.ndjson$')
}

# Organisation slug as catalog:import and ops:curator accept it.
function Test-OrgSlug([string]$value) {
  return ($value.Length -le 64 -and $value -cmatch '^[a-z0-9]+(-[a-z0-9]+)*$')
}

# Only `C:\...` (drive, backslash). IsPathRooted also accepts `\folder\x` and `C:x`, which are
# relative to the current drive or folder, so two checks could read them differently (review S3).
function Test-WinDrivePath([string]$path) {
  return ($path -cmatch '^[A-Za-z]:\\')
}

function Get-WinPathLeaf([string]$path) {
  return (($path -replace '/', '\').TrimEnd('\').Split('\')[-1])
}

function Test-WinPathInside([string]$path, [string]$folder) {
  $prefix = (Resolve-WinPath $folder).TrimEnd('\', '/') + '\'
  return (Resolve-WinPath $path).StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)
}

# Checks of the path alone, before anything is read (text only, so the same on Linux CI). A
# command line handed to the owner must not be able to send another file (a key, the vault):
# the file has a fixed name pattern, lies in ImportDir from serwer.conf and never in the secrets
# folder. Returns a Polish message, or '' when the path is acceptable.
function Get-ImportFileProblem([string]$path, [string]$importDir, [string]$secretsDir) {
  if (-not $path) { return 'Brak pliku: podaj -Import <pelna sciezka pliku>.' }
  if (-not $importDir) {
    return 'serwer.conf nie ma ImportDir (folder z plikami kolekcji). Dopisze go new-deploy-secrets.ps1 -OdswiezWdroz -ImportDir <folder>.'
  }
  if (-not (Test-WinDrivePath $path)) { return 'Podaj pelna sciezke pliku z litera dysku (np. C:\...\nazwa-public.ndjson).' }
  if (-not (Test-ImportFileName (Get-WinPathLeaf $path))) {
    return 'Zla nazwa pliku: oczekiwane <nazwa>-public.ndjson (litery, cyfry, kropka, _ i -).'
  }
  if ($secretsDir -and (Test-WinPathInside $path $secretsDir)) {
    return 'Plik lezy w folderze sekretow; takiego pliku skrypt nie wysyla.'
  }
  if (-not (Test-WinPathInside $path $importDir)) {
    return "Plik musi lezec w folderze ImportDir z serwer.conf ($importDir)."
  }
  return ''
}

# Checks on disk (deploy.ps1, after Get-ImportFileProblem): a plain file, 1 B - 8 MiB, and no
# shortcut (reparse point) on the way from ImportDir to the file, so a junction cannot lead
# out of the folder. ImportDir itself and the folders above it are the owner's configuration and
# are not checked. Returns a Polish message, or ''. The caller passes the path already resolved
# by Resolve-WinPath (on Windows it is resolved again here, a no-op for a full path).
function Get-ImportFileDiskProblem([string]$path, [string]$importDir) {
  if ([IO.Path]::DirectorySeparatorChar -eq '\') { $path = Resolve-WinPath $path }
  if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { return "Nie ma takiego pliku: $path" }
  $item = Get-Item -LiteralPath $path -Force
  if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { return 'Plik jest skrotem (dowiazaniem); podaj zwykly plik.' }
  $top = (Resolve-WinPath $importDir).TrimEnd('\', '/')
  $dir = $item.Directory
  while ($null -ne $dir -and $dir.FullName.TrimEnd('\', '/').Length -gt $top.Length) {
    if ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint) { return 'Folder pliku jest skrotem (dowiazaniem); podaj zwykly folder.' }
    $dir = $dir.Parent
  }
  if ($item.Length -lt 1) { return 'Plik jest pusty.' }
  if ($item.Length -gt $ImportMaxBytes) { return 'Plik jest wiekszy niz 8 MiB.' }
  return ''
}

# Content check on the bytes about to be sent (review S1): a collection file is NDJSON, so its
# first byte is `{`. A private key (`-----BEGIN`, `AGE-SECRET-KEY-`) or the vault (`age-encryption`)
# starts otherwise, so a hard link to one of them is refused. A BOM is refused too: the payload
# and catalog:import expect plain UTF-8. Returns a Polish message, or ''.
function Get-ImportContentProblem([byte[]]$bytes) {
  if ($null -eq $bytes -or $bytes.Length -lt 1) { return 'Plik jest pusty.' }
  if ($bytes[0] -ne 0x7B) { return 'Plik nie wyglada na kolekcje (pierwszy znak to nie {). Nic nie wyslano.' }
  return ''
}

function Get-Sha256Hex([byte[]]$bytes) {
  $sha = [System.Security.Cryptography.SHA256]::Create()
  try { $hash = $sha.ComputeHash($bytes) } finally { $sha.Dispose() }
  return (($hash | ForEach-Object { $_.ToString('x2') }) -join '')
}

# Reason stored for ever in the operations audit: the file name only (no e-mail, no quote).
# With -Publikuj (D-68) the reason says so, next to `details.publish` written by catalog:import.
function New-ImportReason([string]$fileName, [bool]$publish = $false) {
  $reason = if ($publish) { "Wgranie i publikacja kolekcji z pliku $fileName" } else { "Wgranie kolekcji z pliku $fileName" }
  if (-not (Test-AuditReason $reason)) { throw 'Nazwa pliku nie nadaje sie do powodu w dzienniku.' }
  return $reason
}

# Preview -> question -> load. $runPhase gets 'preview' or 'apply' and returns the exit code of
# that connection; $ask returns $true only for the answer "tak". Without "tak" there is no second
# connection, so nothing is loaded and the file is not sent again.
function Invoke-ImportFlow([scriptblock]$runPhase, [scriptblock]$ask) {
  $code = [int](& $runPhase 'preview')
  if ($code -ne 0) { return @{ Code = $code; Result = 'preview-failed' } }
  if (-not (& $ask)) { return @{ Code = 0; Result = 'declined' } }
  $code = [int](& $runPhase 'apply')
  $result = if ($code -eq 0) { 'applied' } else { 'apply-failed' }
  return @{ Code = $code; Result = $result }
}

function Get-JsonField($object, [string]$name) {
  $property = $object.PSObject.Properties[$name]
  if ($null -eq $property) { return $null }
  return $property.Value
}

function Format-JsonCounts($object) {
  if ($null -eq $object) { return 'brak' }
  $pairs = @($object.PSObject.Properties | ForEach-Object { "$($_.Name)=$($_.Value)" })
  if ($pairs.Count -eq 0) { return 'brak' }
  return ($pairs -join ', ')
}

# One Polish line for the summary line of catalog:import (JSON on standard output), or $null for
# any other line. Counts and codes only; the JSON never holds an e-mail address.
function Format-ImportSummary([string]$line) {
  $text = $line.Trim()
  if (-not $text.StartsWith('{"outcome"')) { return $null }
  try { $o = $text | ConvertFrom-Json } catch { return $null }
  $inFile = "w pliku $(Get-JsonField $o 'collections') kolekcji i $(Get-JsonField $o 'places') miejsc"
  # D-68: present only with --publish (the preview count, the publication results of the load).
  $publishable = Get-JsonField $o 'publishableCount'
  $toPublish = if ($null -ne $publishable) { " Do publikacji kolekcji: $publishable." } else { '' }
  $publication = Get-JsonField $o 'publicationResults'
  $published = if ($null -ne $publication) { " Publikacja: $(Format-JsonCounts $publication)." } else { '' }
  switch ([string](Get-JsonField $o 'outcome')) {
    'preview' {
      return "Podglad ($inFile). Kolekcje: $(Format-JsonCounts (Get-JsonField $o 'collectionStates')). Miejsca: $(Format-JsonCounts (Get-JsonField $o 'placeStates')).$toPublish"
    }
    'applied' {
      return "Wgrane szkice ($inFile). Kolekcje: $(Format-JsonCounts (Get-JsonField $o 'collectionResults')). Miejsca: $(Format-JsonCounts (Get-JsonField $o 'placeResults')).$published"
    }
    'partial' {
      return "Wgrane czesciowo ($inFile): czesc kolekcji lub publikacji odrzucona. Kolekcje: $(Format-JsonCounts (Get-JsonField $o 'collectionResults')).$published"
    }
    'invalid' { return "Plik nie przeszedl kontroli: $(Get-JsonField $o 'errorCount') bledow (numery linii wyzej)." }
    'refused' { return "Odmowa: $(Get-JsonField $o 'code')." }
    'rejected' { return "Odmowa: $(Get-JsonField $o 'code')." }
  }
  return $null
}

# The preview line of catalog:import --publish --dry-run (D-68) as an object, or $null for any
# other line (also a preview without --publish).
function Get-ImportPublishablePreview([string]$line) {
  $text = $line.Trim()
  if (-not $text.StartsWith('{"outcome"')) { return $null }
  try { $o = $text | ConvertFrom-Json } catch { return $null }
  if ([string](Get-JsonField $o 'outcome') -ne 'preview') { return $null }
  if ($null -eq (Get-JsonField $o 'publishableCount')) { return $null }
  return $o
}

# The collections the load would publish, one line each for the owner: file line, title, key.
# Empty for any other line.
function Get-ImportPublishableLines([string]$line) {
  $o = Get-ImportPublishablePreview $line
  if ($null -eq $o) { return @() }
  return @(@(Get-JsonField $o 'publishable') | Where-Object { $null -ne $_ } | ForEach-Object {
      # Control characters (ESC, CR, ...) in a title could redraw the console before the question.
      $title = [string](Get-JsonField $_ 'title') -replace '\p{Cc}', '?'
      $key = [string](Get-JsonField $_ 'importKey') -replace '\p{Cc}', '?'
      "  linia $(Get-JsonField $_ 'line'): $title ($key)"
    })
}

# What to do after the preview of -Publikuj (D-68), from the count of Get-ImportPublishableCount:
# 'no-list' (-1: the running version printed no list) and 'nothing' (0) end without a question
# and without changes; 'ask' (more than 0) asks yes/no.
function Get-ImportPublishDecision([int]$count) {
  if ($count -lt 0) { return 'no-list' }
  if ($count -eq 0) { return 'nothing' }
  return 'ask'
}

# The number of collections to publish from that preview line, or -1 for any other line.
function Get-ImportPublishableCount([string]$line) {
  $o = Get-ImportPublishablePreview $line
  if ($null -eq $o) { return -1 }
  return [int](Get-JsonField $o 'publishableCount')
}

# --- Mode zdjecia: photos from Wikimedia Commons (spec 5.11.5, E4-2z) ---------------------------

# --- mode jury: demo access to the curator panel --------------------------------------------

# Menu answer -> action sent to the server (KZ_JURY_ACTION). Anything else stops the mode.
function ConvertTo-JuryAction([string]$answer) {
  switch ($answer.Trim()) {
    '1' { return 'grant' }
    '2' { return 'suspend' }
    '3' { return 'approve' }
    '4' { return 'revoke' }
    '5' { return 'report' }
    '6' { return 'suspend-all' }
    default { throw 'Nie rozpoznano odpowiedzi (oczekiwane 1-6). Nic nie zrobiono.' }
  }
}

# Reason stored for ever in the operations audit: fixed text per action, never an address.
# The report only reads, so it has no reason (and no entry in the audit).
function New-JuryReason([string]$action) {
  $what = switch ($action) {
    'grant' { 'nadanie' }
    'suspend' { 'zawieszenie' }
    'approve' { 'wznowienie' }
    'revoke' { 'odebranie' }
    'suspend-all' { 'zawieszenie wszystkich' }
    default { throw 'Ta akcja nie zapisuje nic w dzienniku, wiec nie ma powodu.' }
  }
  $reason = "Dostep pokazowy dla jury konkursu: $what"
  if (-not (Test-AuditReason $reason)) { throw 'Powod nie nadaje sie do dziennika.' }
  return $reason
}

# Same bounds as photos:fetch (MAX_LIMIT).
function Test-PhotoLimit([int]$value) { return ($value -ge 1 -and $value -le 5000) }

# Reason stored for ever in the operations audit: fixed text, no file name, no e-mail.
function New-PhotosReason {
  $reason = 'Pobranie zdjec z Commons'
  if (-not (Test-AuditReason $reason)) { throw 'Powod nie nadaje sie do dziennika.' }
  return $reason
}

# One Polish line for the summary line of photos:fetch (JSON on standard output), or $null for any
# other line. Numbers and reason codes only (the JSON holds no file name, address or title).
function Format-PhotosSummary([string]$line) {
  $text = $line.Trim()
  if (-not $text.StartsWith('{"outcome"')) { return $null }
  try { $o = $text | ConvertFrom-Json } catch { return $null }
  if ([string](Get-JsonField $o 'outcome') -ne 'applied') { return $null }
  $summary = "Pobrane zdjecia: $(Get-JsonField $o 'fetched'). Nieudane: $(Get-JsonField $o 'failed')"
  $reasons = Get-JsonField $o 'reasons'
  if ($null -ne $reasons -and @($reasons.PSObject.Properties).Count -gt 0) {
    $summary += " (powody: $(Format-JsonCounts $reasons))"
  }
  $summary += ". Pominiete: $(Get-JsonField $o 'skipped'). Zostalo do pobrania: $(Get-JsonField $o 'remaining')"
  $requeued = Get-JsonField $o 'requeued'
  if ($null -ne $requeued -and [int]$requeued -gt 0) { $summary += ". Przywrocone do kolejki: $requeued" }
  $summary += '.'
  $ogCreated = Get-JsonField $o 'ogCreated'
  if ($null -ne $ogCreated) {
    $summary += " Obrazy podgladu: nowe $ogCreated, nieudane $(Get-JsonField $o 'ogFailed')."
  }
  if ($null -ne (Get-JsonField $o 'stoppedBy')) {
    $summary += ' Pobieranie wstrzymane: za malo wolnego miejsca na dysku albo nie da sie go odczytac.'
  }
  elseif ([int](Get-JsonField $o 'remaining') -gt 0) { $summary += ' Uruchom polecenie ponownie.' }
  return $summary
}

# --- mode cofnij-karty: legendary cards of one event taken back (ops:revoke-cards) ------------

# Identifier of an event (UUID). The server and the command check it again; this is only so a typo
# stops on the owner's computer, before the vault and any connection.
function Test-CardsEventId([string]$value) {
  return $value -match '^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$'
}

# Date, time and a zone (2026-05-16T17:00:00.000Z or 2026-05-16T19:00:00+02:00): same shape as the
# command accepts. The command still checks the calendar, the order and "not in the future" in the
# preview, before anything is written.
function Test-CardsMoment([string]$value) {
  return $value -cmatch '^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d(:[0-5]\d([.]\d+)?)?(Z|[+-]([01]\d|2[0-3]):[0-5]\d)$'
}

# One Polish line for the summary line of ops:revoke-cards (JSON on standard output), or $null for
# any other line. Numbers and codes only: the JSON holds no person, and the preview no audit entry.
function Format-CardsSummary([string]$line) {
  $text = $line.Trim()
  if (-not $text.StartsWith('{"outcome"')) { return $null }
  try { $o = $text | ConvertFrom-Json } catch { return $null }
  switch ([string](Get-JsonField $o 'outcome')) {
    'preview' { return "Podglad: do cofniecia kart tego wydarzenia w przedziale: $(Get-JsonField $o 'cardCount'). Nic jeszcze nie zapisano." }
    'applied' { return "Cofniete karty: $(Get-JsonField $o 'revokedCount'). Wpis w dzienniku operacji jest zapisany (bez osoby)." }
    'noop' { return 'W przedziale nie ma kart tego wydarzenia; niczego nie zmieniono.' }
    'rejected' { return "Odmowa: $(Get-JsonField $o 'code'). Nic sie nie zmienilo." }
  }
  return $null
}

# The number of cards of the preview line, or -1 for any other line (also an unreadable number),
# so a missing number never counts as "zero" and never leads to a deletion.
function Get-CardsPreviewCount([string]$line) {
  $text = $line.Trim()
  if (-not $text.StartsWith('{"outcome"')) { return -1 }
  try { $o = $text | ConvertFrom-Json } catch { return -1 }
  if ([string](Get-JsonField $o 'outcome') -ne 'preview') { return -1 }
  $count = Get-JsonField $o 'cardCount'
  if ($null -eq $count -or "$count" -notmatch '^\d+$') { return -1 }
  return [int]$count
}
