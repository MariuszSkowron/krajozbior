# Prints the newest 6-digit sign-in code sent to a demo account of the local showcase.
# Usage: showcase-code.ps1 -Email user@demo.krajozbior.local [-WaitSeconds 20] [-MaxAgeSeconds 300] [-Since <datetime>]
# Output: exactly one line, SHOWCASE_CODE=<6 digits> (exit 0) or SHOWCASE_CODE=none (exit 1).
# Nothing else from the message is printed; the secrets file is never read.
# Design: only sign-in messages (header X-App-Tag: sign_in_code) written in the last
# MaxAgeSeconds count (an old code would be expired anyway). Only files newer than -Since
# count too (default: script start minus 120 s: the agent runs the script several to a dozen
# seconds after the click and the file clock from Docker can be skewed). The NEWEST sign-in
# message to the address always wins, so an older code from the last 2 minutes is returned
# only while the new one has not arrived yet. Best: note the time before clicking "send code"
# and pass it as -Since, or run the script right after the click - it polls up to
# WaitSeconds for a message.
# Known and accepted: an OutboxDir under the system temp folder may be a junction elsewhere.
# Keep this file ASCII-only (Windows PowerShell 5.1 reads BOM-less files as ANSI).

param(
  [Parameter(Mandatory = $true)][string]$Email,
  [int]$WaitSeconds = 20,
  [int]$MaxAgeSeconds = 300,
  # Only message files written after this moment count; default: now minus 120 seconds.
  [datetime]$Since = [datetime]::MinValue,
  # Override for tests; defaults to the showcase outbox (.data/showcase/outbox).
  # An override must point under .ai\tmp of the repository or under the system temp folder.
  [string]$OutboxDir = ''
)

. (Join-Path $PSScriptRoot 'showcase-lib.ps1')

$DemoDomain = '@demo.krajozbior.local'
$addr = $Email.Trim().ToLowerInvariant()
if ($addr -notmatch '^[a-z0-9._-]+@demo\.krajozbior\.local$') {
  Write-Host "Only accounts in the $DemoDomain domain are allowed."
  exit 2
}
if ($OutboxDir -eq '') {
  $OutboxDir = Join-Path $RepoRoot "$DataDir/outbox"
} else {
  $full = [System.IO.Path]::GetFullPath($OutboxDir).TrimEnd('\', '/')
  $allowedRoots = @(
    [System.IO.Path]::GetFullPath((Join-Path $RepoRoot '.ai/tmp')),
    [System.IO.Path]::GetFullPath([System.IO.Path]::GetTempPath())
  )
  $ok = $false
  foreach ($r in $allowedRoots) {
    $prefix = $r.TrimEnd('\', '/') + [System.IO.Path]::DirectorySeparatorChar
    if (($full + [System.IO.Path]::DirectorySeparatorChar).StartsWith($prefix, [System.StringComparison]::OrdinalIgnoreCase)) { $ok = $true }
  }
  if (-not $ok) {
    Write-Host 'OutboxDir must be under .ai\tmp of the repository or under the system temp folder.'
    exit 2
  }
  $OutboxDir = $full
}
if ($Since -eq [datetime]::MinValue) { $Since = (Get-Date).AddSeconds(-120) }
$SinceUtc = $Since.ToUniversalTime()

# Text of the message parts (base64 decoded, or the raw body for plain messages).
function Get-MessageTexts([string]$raw) {
  $texts = @()
  $b64 = [regex]::Matches($raw, '(?is)Content-Transfer-Encoding:\s*base64\r?\n\r?\n([A-Za-z0-9+/=\r\n]+?)(?=\r?\n--|\s*$)')
  foreach ($m in $b64) {
    try {
      $clean = ($m.Groups[1].Value -replace '\s', '')
      $texts += [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($clean))
    } catch { }
  }
  if ($texts.Count -eq 0) {
    $split = ([regex]'\r?\n\r?\n').Split($raw, 2)
    if ($split.Count -eq 2) { $texts += $split[1] }
  }
  return $texts
}

function Find-Code {
  if (-not (Test-Path -LiteralPath $OutboxDir)) { return $null }
  $files = Get-ChildItem -LiteralPath $OutboxDir -Filter '*.eml' -File |
    Sort-Object -Property @{ Expression = 'LastWriteTimeUtc'; Descending = $true }, @{ Expression = 'Name'; Descending = $true }
  foreach ($f in $files) {
    if ($f.LastWriteTimeUtc -le $SinceUtc) { continue }
    if ($MaxAgeSeconds -gt 0 -and $f.LastWriteTimeUtc -lt (Get-Date).ToUniversalTime().AddSeconds(-$MaxAgeSeconds)) { continue }
    $raw = [System.IO.File]::ReadAllText($f.FullName)
    $headEnd = $raw.IndexOf("`n`n"); $crlfEnd = $raw.IndexOf("`r`n`r`n")
    if ($crlfEnd -ge 0 -and ($headEnd -lt 0 -or $crlfEnd -lt $headEnd)) { $headEnd = $crlfEnd }
    $head = if ($headEnd -ge 0) { $raw.Substring(0, $headEnd) } else { $raw }
    $to = [regex]::Match($head, '(?im)^To:\s*(.+?)\s*$')
    if (-not $to.Success) { continue }
    if ($to.Groups[1].Value.Trim().ToLowerInvariant() -notmatch "(^|[<\s,])$([regex]::Escape($addr))(>|$|[\s,])") { continue }
    # Only sign-in code messages; others (e.g. report_digest with UUIDs) are skipped.
    if ($head -notmatch '(?im)^X-App-Tag:\s*sign_in_code\s*$') { continue }
    foreach ($t in (Get-MessageTexts $raw)) {
      $c = [regex]::Match($t, '(?<!\d)(\d{6})(?!\d)')
      if ($c.Success) { return $c.Groups[1].Value }
    }
  }
  return $null
}

$deadline = (Get-Date).AddSeconds([Math]::Max(0, $WaitSeconds))
do {
  $code = Find-Code
  if ($null -ne $code) { Write-Host "SHOWCASE_CODE=$code"; exit 0 }
  if ((Get-Date) -ge $deadline) { break }
  Start-Sleep -Milliseconds 500
} while ($true)

Write-Host 'SHOWCASE_CODE=none'
exit 1
