# Windows regression check for the installed or portable Muzer executable.
# Run in PowerShell on Windows 10/11:
#   powershell -ExecutionPolicy Bypass -File scripts\windows\regression-windows.ps1
#   powershell -ExecutionPolicy Bypass -File scripts\windows\regression-windows.ps1 -MuzerExe .\release\Muzer-Windows-x64.exe
param(
  [string]$MuzerExe = (Join-Path $env:LOCALAPPDATA 'Programs\Muzer\Muzer.exe')
)

$ErrorActionPreference = 'Stop'
if (-not (Test-Path -LiteralPath $MuzerExe)) {
  throw "Muzer executable not found at $MuzerExe. Install it first or pass -MuzerExe."
}
$MuzerExe = (Resolve-Path -LiteralPath $MuzerExe).Path

function Get-FreePort {
  $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, 0)
  $listener.Start()
  try { return ([System.Net.IPEndPoint]$listener.LocalEndpoint).Port } finally { $listener.Stop() }
}

function Wait-Health([string]$Base, [System.Diagnostics.Process]$Process) {
  for ($i = 0; $i -lt 160; $i++) {
    if ($Process.HasExited) { throw "Muzer exited early with code $($Process.ExitCode)." }
    try {
      $health = Invoke-RestMethod -Uri "$Base/api/health" -TimeoutSec 2
      if ($health.ok -eq $true) { return $health }
    } catch { }
    Start-Sleep -Milliseconds 250
  }
  throw 'Muzer did not start in time.'
}

function Wait-Scan([string]$Base, [string]$ScanId) {
  for ($i = 0; $i -lt 600; $i++) {
    $state = Invoke-RestMethod -Uri "$Base/api/scans/$ScanId"
    if ($state.status -eq 'ready') { return $state }
    if ($state.status -eq 'error') { throw "Scan failed: $($state.error)" }
    Start-Sleep -Milliseconds 200
  }
  throw 'Scan did not finish in time.'
}

function Wait-MuzerJob([string]$Uri) {
  for ($i = 0; $i -lt 900; $i++) {
    $job = Invoke-RestMethod -Uri $Uri
    if ($job.status -eq 'done') { return $job.result }
    if ($job.status -eq 'error') { throw "Job failed: $($job.error)" }
    Start-Sleep -Milliseconds 250
  }
  throw 'Audio check did not finish in time.'
}

$temp = Join-Path ([System.IO.Path]::GetTempPath()) ("muzer-windows-regression-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $temp | Out-Null
$cache = Join-Path $temp 'cache'
$state = Join-Path $temp 'state'
$oldCache = $env:MUZER_CACHE_DIR
$oldState = $env:MUZER_STATE_DIR
$oldOpen = $env:MUZER_NO_OPEN
$env:MUZER_CACHE_DIR = $cache
$env:MUZER_STATE_DIR = $state
$env:MUZER_NO_OPEN = '1'
$process = $null
$failures = New-Object System.Collections.Generic.List[string]

try {
  $port = Get-FreePort
  $base = "http://127.0.0.1:$port"
  $process = Start-Process -FilePath $MuzerExe -ArgumentList @('--no-open', '--port', "$port") -PassThru
  $health = Wait-Health $base $process
  if ($health.catalog -ne $true) { throw 'Health did not report the SQLite catalog.' }
  if ($health.acoustic -ne $true) { throw 'Health did not report acoustic recognition.' }
  if ($health.safeFiles -ne $true) { throw 'Health did not report file protection.' }
  Write-Host 'ok  installed executable starts and reports catalog, acoustic and safeFiles'

  $appDir = Get-ChildItem -Directory -Path $cache -Filter 'app-*' | Select-Object -First 1
  if (-not $appDir) { throw 'The unpacked app folder was not found in the cache.' }
  $demoDir = Join-Path $appDir.FullName 'demo-library'
  if (-not (Test-Path -LiteralPath $demoDir)) { throw 'The bundled demo library was not unpacked.' }
  $music = Join-Path $temp 'Music'
  Copy-Item -LiteralPath $demoDir -Destination $music -Recurse

  $scanBody = @{ paths = @($music) } | ConvertTo-Json
  $started = Invoke-RestMethod -Method Post -Uri "$base/api/scan" -ContentType 'application/json' -Body $scanBody
  $scan = Wait-Scan $base $started.scanId
  if ($scan.result.tracks.Count -ne 27) { throw "Expected 27 tracks, got $($scan.result.tracks.Count)." }
  if ($scan.result.stats.reusedFiles -ne 0) { throw 'A first scan should read all 27 files.' }
  Write-Host 'ok  first scan reads 27 files into the SQLite catalog'

  $again = Invoke-RestMethod -Method Post -Uri "$base/api/scan" -ContentType 'application/json' -Body $scanBody
  $scanAgain = Wait-Scan $base $again.scanId
  if ($scanAgain.result.stats.reusedFiles -ne 27) { throw "Incremental scan reused $($scanAgain.result.stats.reusedFiles) of 27 files." }
  $catalogPath = Join-Path $state 'catalog.sqlite3'
  if (-not (Test-Path -LiteralPath $catalogPath) -or (Get-Item -LiteralPath $catalogPath).Length -lt 4096) { throw 'catalog.sqlite3 was not saved.' }
  Write-Host 'ok  incremental scan reuses all 27 unchanged files and catalog.sqlite3 exists'

  $audioStarted = Invoke-RestMethod -Method Post -Uri "$base/api/scans/$($scanAgain.result.id)/audio/analyze" -ContentType 'application/json' -Body '{}'
  $audio = Wait-MuzerJob "$base/api/audio-jobs/$($audioStarted.jobId)"
  if ($audio.analyzed -ne 26 -or $audio.failed.Count -ne 1) { throw "Expected 26 analyzed and 1 protected M4P failure, got $($audio.analyzed) and $($audio.failed.Count)." }
  if ($audio.state.acousticGroups.Count -lt 2) { throw "Expected at least 2 acoustic matches, got $($audio.state.acousticGroups.Count)." }
  $acousticTake = $audio.state.acousticGroups | Where-Object { $_.trackIds.Count -eq 3 } | Select-Object -First 1
  if (-not $acousticTake) { throw 'Expected a three-file acoustic match for Take Five and its remaster.' }
  Write-Host 'ok  acoustic recognition matches 26 decoded files and finds the remaster'

  $catalog = Invoke-RestMethod -Uri "$base/api/catalog"
  if ($catalog.counts.files -ne 27 -or $catalog.counts.fingerprints -lt 1) { throw 'Catalog counts did not include the scanned files and fingerprints.' }
  if ($catalog.latestScan.trackCount -ne 27) { throw 'Catalog did not keep the latest scan.' }

  Stop-Process -Id $process.Id -Force
  $process.WaitForExit(5000) | Out-Null
  $process = $null

  $port = Get-FreePort
  $base = "http://127.0.0.1:$port"
  $process = Start-Process -FilePath $MuzerExe -ArgumentList @('--no-open', '--port', "$port") -PassThru
  Wait-Health $base $process | Out-Null
  $opened = Invoke-RestMethod -Method Post -Uri "$base/api/catalog/open" -ContentType 'application/json' -Body '{}'
  if ($opened.result.restored -ne $true -or $opened.result.tracks.Count -ne 27) { throw 'The saved catalog did not restore after restart.' }
  if ($null -eq $opened.initialAudioState -or $opened.initialAudioState.analyzedCount -ne 26) { throw 'Cached audio state was not restored with the catalog.' }
  Write-Host 'ok  saved catalog and audio results survive a restart'
} catch {
  $failures.Add($_.Exception.Message) | Out-Null
  Write-Host "FAILED: $($_.Exception.Message)" -ForegroundColor Red
} finally {
  if ($process -and -not $process.HasExited) {
    try { Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue } catch { }
  }
  $env:MUZER_CACHE_DIR = $oldCache
  $env:MUZER_STATE_DIR = $oldState
  $env:MUZER_NO_OPEN = $oldOpen
  Remove-Item -LiteralPath $temp -Recurse -Force -ErrorAction SilentlyContinue
}

if ($failures.Count -gt 0) {
  throw "$($failures.Count) Windows regression check(s) failed."
}
Write-Host ''
Write-Host 'Windows regression passed.'
