# Shared helpers of the local test environment (dot-sourced by test-env-*.ps1).
# Keep this file ASCII-only (Windows PowerShell 5.1 reads BOM-less files as ANSI).
#
# Station: names, preferred ports and the state folder of this checkout come from
# test-env-station.mjs (one tested source of truth; see its header).
# Machine-wide locks: named mutexes in the Global namespace, shared by every checkout
# on this computer. The operating system releases a mutex when its process ends,
# also after an error or a crash, so a lock never outlives its holder.

$TestEnvStationScript = Join-Path $PSScriptRoot 'test-env-station.mjs'
$script:LockHolderFiles = @{}   # mutex -> its holder note, removed by Exit-MachineLock

function Get-NodeExe {
  return (Get-Command node -CommandType Application | Select-Object -First 1).Source
}

# Runs test-env-station.mjs; returns its stdout lines; throws on a non-zero exit.
function Invoke-StationTool([string]$root, [string[]]$argv) {
  $node = Get-NodeExe
  $old = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try {
    $out = & $node $TestEnvStationScript @argv '--root' $root 2>&1
    $code = $LASTEXITCODE
  } finally { $ErrorActionPreference = $old }
  if ($code -ne 0) { throw "test-env-station.mjs failed: $(($out | Out-String).Trim())" }
  return @($out | ForEach-Object { "$_" })
}

# Station config: station, slot, ports.{app,integration,e2e}, containers.{e2e,integration}, stateDir, label.
function Get-TestEnvStation([string]$root) {
  return ((Invoke-StationTool $root @('config')) -join "`n" | ConvertFrom-Json)
}

# Those of the given container names that belong to this station (exact names only).
function Select-OwnContainers([string]$root, [string[]]$names) {
  if (-not $names -or $names.Count -eq 0) { return @() }
  return @(Invoke-StationTool $root (@('own') + $names) | Where-Object { $_ -ne '' })
}

function Test-AbandonedMutex($err) {
  $e = $err.Exception
  while ($e) {
    if ($e -is [System.Threading.AbandonedMutexException]) { return $true }
    $e = $e.InnerException
  }
  return $false
}

# Takes the machine-wide lock $name, waiting up to $timeoutMinutes; returns the mutex to pass to Exit-MachineLock.
function Enter-MachineLock([string]$name, [int]$timeoutMinutes, [string]$purpose) {
  $mutex = New-Object System.Threading.Mutex($false, "Global\$name")
  $deadline = (Get-Date).AddMinutes($timeoutMinutes)
  $announced = $false
  $lastReport = Get-Date
  while ($true) {
    $acquired = $false
    try { $acquired = $mutex.WaitOne([TimeSpan]::FromSeconds(5)) }
    catch {
      # The previous holder ended without releasing it (error or crash): the lock is now ours.
      if (Test-AbandonedMutex $_) { $acquired = $true } else { $mutex.Dispose(); throw }
    }
    if ($acquired) {
      if ($announced) { Write-Host "[test-env] machine-wide lock $name acquired" }
      Write-LockHolder $name $purpose
      $script:LockHolderFiles[$mutex] = Get-LockHolderPath $name
      return $mutex
    }
    if (-not $announced -or ((Get-Date) - $lastReport).TotalSeconds -ge 60) {
      # Without the holder a long wait looks like a hang; say who has the lock and since when.
      Write-Host "[test-env] waiting for machine-wide lock $name ($purpose runs in another checkout or window; up to $timeoutMinutes min). Holder: $(Read-LockHolder $name)"
      $announced = $true
      $lastReport = Get-Date
    }
    if ((Get-Date) -gt $deadline) {
      $mutex.Dispose()
      throw "Machine-wide lock $name still held after $timeoutMinutes min ($purpose in another checkout or window)"
    }
  }
}

function Get-LockHolderPath([string]$name) {
  return (Join-Path ([System.IO.Path]::GetTempPath()) "$name.holder.txt")
}

# Records who holds the lock (informational only; the mutex is the lock).
function Write-LockHolder([string]$name, [string]$purpose) {
  try {
    $text = "$purpose; pid $PID; folder $((Get-Location).Path); since $((Get-Date).ToString('yyyy-MM-dd HH:mm:ss'))"
    [System.IO.File]::WriteAllText((Get-LockHolderPath $name), $text)
  } catch { }
}

function Read-LockHolder([string]$name) {
  try {
    $text = ([System.IO.File]::ReadAllText((Get-LockHolderPath $name))).Trim()
    # A note left by a crashed holder names a process that no longer exists.
    if ($text -match 'pid (\d+);' -and -not (Get-Process -Id ([int]$Matches[1]) -ErrorAction SilentlyContinue)) { $text += ' (stale entry: that process is gone)' }
    return $text
  } catch { return 'unknown' }
}

# Waits until the host side of a published container port accepts TCP connections.
# Docker Desktop on Windows can lag behind the container: migrations started from the
# host right after `docker run` then fail although psql inside the container works.
function Wait-HostPort([int]$port, [int]$timeoutSeconds) {
  $deadline = (Get-Date).AddSeconds($timeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    $client = New-Object System.Net.Sockets.TcpClient
    try {
      $iar = $client.BeginConnect('127.0.0.1', $port, $null, $null)
      if ($iar.AsyncWaitHandle.WaitOne(2000) -and $client.Connected) { return $true }
    } catch { } finally { $client.Close() }
    Start-Sleep -Milliseconds 500
  }
  return $false
}

# Free physical memory in MB (0 when it cannot be read).
function Get-FreeMemoryMb {
  try { return [int]((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory / 1024) } catch { return 0 }
}

function Exit-MachineLock($mutex) {
  if ($null -eq $mutex) { return }
  # The holder note goes first: after ReleaseMutex a new owner may already have written its own.
  if ($script:LockHolderFiles -and $script:LockHolderFiles.ContainsKey($mutex)) {
    try { [System.IO.File]::Delete($script:LockHolderFiles[$mutex]) } catch { }
    $script:LockHolderFiles.Remove($mutex)
  }
  try { $mutex.ReleaseMutex() } catch { }
  $mutex.Dispose()
}
