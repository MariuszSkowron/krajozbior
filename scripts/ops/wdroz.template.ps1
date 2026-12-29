# wdroz.ps1 - starter of Krajozbior deployments (E11 spec, D-E11-4). TEMPLATE in the public
# repository; new-deploy-secrets.ps1 copies it once into the owner's secrets folder
# (%USERPROFILE%\.config\krajozbior-deploy\wdroz.ps1). The copy changes only when the owner runs
# new-deploy-secrets.ps1 -OdswiezWdroz from the clean clone; this script says when the template
# in repo\ differs from itself.
#
# It never trusts the code folder the agent works in. It updates its OWN copy of the repository
# (repo\ next to this file), checks that the requested commit is on origin/main (so it went
# through a reviewed and owner-approved PR, CODEOWNERS: /scripts/ and /deploy/) and only then
# runs scripts\ops\deploy.ps1 from that commit.
#
# Usage (owner's PowerShell window, Win+X -> Terminal):
#   powershell -ExecutionPolicy Bypass -File "$env:USERPROFILE\.config\krajozbior-deploy\wdroz.ps1" -Commit <sha>
#   ... wdroz.ps1 -Bootstrap [-Commit <sha>]     first preparation of the server
#   ... wdroz.ps1 -Initial [-Commit <sha>]       first deployment
#   ... wdroz.ps1 -Admin | -Diagnoza | -Otworz | -OdtworzKopie
#   ... wdroz.ps1 -Zamknij     emergency: the whole site asks for a password again (-Otworz opens it)
#   ... wdroz.ps1 -WylogujWszystkich   emergency: ends all sessions, everybody signs in again
#   ... wdroz.ps1 -KluczBrevo   new key for sending e-mails (the script asks for it)
#   ... wdroz.ps1 -WymienHasla   new passwords of the database, everybody signs in again
#   ... wdroz.ps1 -Import <full path of a *-public.ndjson file> [-OrgSlug <slug>] [-Publikuj]
#       -Publikuj (D-68): the preview lists the collections with "publish": true, and after
#       "tak" they are published together with the load (without it: drafts only)
#   ... wdroz.ps1 -Aktualnosci <full path of an aktualnosci-<name>.ndjson file>   news of the team
#   ... wdroz.ps1 -Zdjecia [-Limit <n>] [-PonowBledy] [-OdtworzBrakujace] [-PrzeliczOg]   photos from Commons
#   ... wdroz.ps1 -Jury      demo access to the curator panel for the jury (menu: grant, suspend,
#       resume, revoke, report, suspend all)
#   ... wdroz.ps1 -CofnijKarty   legendary cards of one event taken back after a reported mistake:
#       the script asks for the event id, the window and the reason (none of them is an argument
#       of this command), shows the number of cards and takes them back only after "tak"
#   ... wdroz.ps1 -PotwierdzUbytekZdjec   after an alarm about missing photos that were deleted on
#       purpose: shows how many files are gone and only after "tak" the next nightly copy counts as
#       a good one again (deletes no copy)
# Without -Commit the newest origin/main is used.
# Keep this file ASCII-only (Windows PowerShell 5.1 reads BOM-less files as ANSI).
# [CmdletBinding()]: an unknown switch is an error, never silently ignored (without it the
# switch lands in $args and an old copy of this script would run a different operation).
[CmdletBinding()]
param(
  [string]$Commit = '',
  [switch]$Bootstrap,
  [switch]$Initial,
  [switch]$Admin,
  [switch]$Diagnoza,
  [switch]$Otworz,
  [switch]$Zamknij,
  [switch]$WylogujWszystkich,
  [switch]$KluczBrevo,
  [switch]$WymienHasla,
  [switch]$OdtworzKopie,
  [string]$Aktualnosci = '',
  [string]$Import = '',
  [string]$OrgSlug = '',
  [switch]$Publikuj,
  [switch]$Zdjecia,
  [switch]$Jury,
  [switch]$CofnijKarty,
  [switch]$PotwierdzUbytekZdjec,
  [int]$Limit = 0,
  [switch]$PonowBledy,
  [switch]$OdtworzBrakujace,
  [switch]$PrzeliczOg
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$modes = @()
if ($Bootstrap) { $modes += 'bootstrap' }
if ($Initial) { $modes += 'initial' }
if ($Admin) { $modes += 'admin' }
if ($Diagnoza) { $modes += 'diagnoza' }
if ($Otworz) { $modes += 'otworz' }
if ($Zamknij) { $modes += 'zamknij' }
if ($WylogujWszystkich) { $modes += 'wyloguj' }
if ($KluczBrevo) { $modes += 'klucz-brevo' }
if ($WymienHasla) { $modes += 'wymien-hasla' }
if ($OdtworzKopie) { $modes += 'odtworz' }
if ($Aktualnosci -ne '') { $modes += 'aktualnosci' }
if ($Import -ne '') { $modes += 'import' }
if ($Zdjecia) { $modes += 'zdjecia' }
if ($Jury) { $modes += 'jury' }
if ($CofnijKarty) { $modes += 'cofnij-karty' }
if ($PotwierdzUbytekZdjec) { $modes += 'potwierdz-ubytek' }
if ($modes.Count -gt 1) { throw 'Podaj jeden tryb naraz.' }
if ($OrgSlug -ne '' -and $Import -eq '') { throw '-OrgSlug dziala tylko z -Import <plik>.' }
if ($Publikuj -and $Import -eq '') { throw '-Publikuj dziala tylko z -Import <plik>.' }
if (($Limit -ne 0 -or $PonowBledy -or $OdtworzBrakujace -or $PrzeliczOg) -and -not $Zdjecia) {
  throw '-Limit, -PonowBledy, -OdtworzBrakujace i -PrzeliczOg dzialaja tylko z -Zdjecia.'
}
if ($Limit -ne 0 -and ($Limit -lt 1 -or $Limit -gt 5000)) { throw '-Limit musi byc liczba od 1 do 5000.' }
if ($modes.Count -eq 0) {
  if ($Commit -eq '') { throw 'Podaj -Commit <sha> albo tryb (-Bootstrap, -Initial, -Admin, -Diagnoza, -Otworz, -Zamknij, -WylogujWszystkich, -KluczBrevo, -WymienHasla, -OdtworzKopie, -Aktualnosci <plik>, -Import <plik>, -Zdjecia, -Jury, -CofnijKarty, -PotwierdzUbytekZdjec).' }
  $modes = @('commit')
}
$mode = $modes[0]

$secretsDir = $PSScriptRoot
$repo = Join-Path $secretsDir 'repo'
if (-not (Test-Path -LiteralPath (Join-Path $repo '.git'))) { throw "Brak kopii repozytorium w $repo (uruchom new-deploy-secrets.ps1)." }

# Safe options on every git call (second layer after "own copy only"): a repository's .git\config
# can make git run a program (core.fsmonitor, hooks); same list as $SafeGitOptions in deploy-lib.ps1.
$safeGit = @('-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=NUL', '-c', 'core.pager=cat', '-c', 'protocol.ext.allow=never')

function Invoke-Git([string[]]$argv) {
  $old = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try { $out = & git @safeGit -C $repo @argv 2>&1 | Out-String; $code = $LASTEXITCODE } finally { $ErrorActionPreference = $old }
  if ($code -ne 0) { throw "git $($argv[0]) nie powiodl sie: $out" }
  return $out.Trim()
}

# The emergency modes must not depend on GitHub: without it the newest main fetched before is used
# (still only code that was on origin/main). Every other mode stops here. The whole fetch has a time
# limit: git has none, and its own settings do not cover a server that takes the connection and
# stays silent before the encryption is set up (then git waits 5 minutes).
$emergency = @('zamknij', 'wyloguj', 'klucz-brevo', 'wymien-hasla') -contains $mode
function Invoke-GitFetch([int]$seconds) {
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  # The full path: a bare name would first be looked up in the current folder, which may be the
  # code folder the agent works in. PowerShell itself never looks there.
  $psi.FileName = (Get-Command git -CommandType Application | Select-Object -First 1).Source
  $psi.Arguments = (@($safeGit) + @('-C', "`"$repo`"", 'fetch', '--quiet', 'origin', 'main')) -join ' '
  $psi.UseShellExecute = $false
  $process = [System.Diagnostics.Process]::Start($psi)
  if (-not $process.WaitForExit($seconds * 1000)) {
    # With its children: the connection belongs to a helper program of git.
    $old = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
    try { & taskkill.exe /T /F /PID $process.Id 2>&1 | Out-Null } finally { $ErrorActionPreference = $old }
    throw "GitHub nie odpowiedzial w $seconds s"
  }
  if ($process.ExitCode -ne 0) { throw 'git fetch nie powiodl sie (powod wyzej)' }
}
try { Invoke-GitFetch $(if ($emergency) { 20 } else { 300 }) }
catch {
  if (-not $emergency) { throw }
  Write-Host 'Uwaga: GitHub nie odpowiada. Uzywam skryptu z ostatnio pobranej wersji.' -ForegroundColor Yellow
}
if ($Commit -eq '') { $Commit = Invoke-Git @('rev-parse', 'origin/main') }
if ($Commit -notmatch '^[0-9a-f]{7,40}$') { throw 'Nieprawidlowy commit.' }
$sha = Invoke-Git @('rev-parse', '--verify', "$Commit^{commit}")

$old = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
& git @safeGit -C $repo merge-base --is-ancestor $sha origin/main 2>$null
$onMain = ($LASTEXITCODE -eq 0)
$ErrorActionPreference = $old
if (-not $onMain) { throw "Commit $sha nie jest na origin/main. Wdrazamy tylko scalone zmiany." }

Invoke-Git @('-c', 'advice.detachedHead=false', 'checkout', '--quiet', '--force', $sha) | Out-Null
$repoUrl = Invoke-Git @('remote', 'get-url', 'origin')

Write-Host "Kod: commit $sha (na origin/main)." -ForegroundColor Gray

# A newer starter in the checked-out commit: say so (the copy is replaced only by the owner).
# Only when the commit is the newest origin/main: after `-Commit <older sha>` a different template
# is the older one, and the hint would invite going back.
$template = Join-Path $repo 'scripts\ops\wdroz.template.ps1'
$newestMain = Invoke-Git @('rev-parse', 'origin/main')
if (($sha -eq $newestMain) -and (Test-Path -LiteralPath $template) -and
  (Get-FileHash -LiteralPath $template).Hash -ne (Get-FileHash -LiteralPath $PSCommandPath).Hash) {
  Write-Host 'Uwaga: w tym commicie jest nowsza wersja wdroz.ps1. Odswiez ja poleceniem:' -ForegroundColor Yellow
  Write-Host "  powershell -ExecutionPolicy Bypass -File `"$repo\scripts\ops\new-deploy-secrets.ps1`" -OdswiezWdroz" -ForegroundColor Yellow
}

$deployArgs = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $repo 'scripts\ops\deploy.ps1'),
  '-SecretsDir', $secretsDir, '-Mode', $mode, '-Sha', $sha, '-RepoUrl', $repoUrl)
if ($mode -eq 'aktualnosci') {
  $deployArgs += @('-NewsFile', $Aktualnosci)
}
if ($mode -eq 'import') {
  $deployArgs += @('-ImportFile', $Import)
  if ($OrgSlug -ne '') { $deployArgs += @('-OrgSlug', $OrgSlug) }
  if ($Publikuj) { $deployArgs += '-ImportPublish' }
}
if ($mode -eq 'zdjecia') {
  if ($Limit -ne 0) { $deployArgs += @('-PhotoLimit', [string]$Limit) }
  if ($PonowBledy) { $deployArgs += '-PhotoRetryFailed' }
  if ($OdtworzBrakujace) { $deployArgs += '-PhotoRefetchMissing' }
  if ($PrzeliczOg) { $deployArgs += '-PhotoRegenOg' }
}
& powershell @deployArgs
exit $LASTEXITCODE
