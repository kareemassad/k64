# Launch a hidden, offline profile on a disposable copy of the current user's library.
param([string]$Exe = (Join-Path $PSScriptRoot 'dist\k64-native\k64.exe'))
$ErrorActionPreference = 'Stop'
$proc = Start-Process -FilePath $Exe -ArgumentList '--profile-library' -WindowStyle Hidden -PassThru
$time = [Diagnostics.Stopwatch]::StartNew()
$samples = [Collections.Generic.List[object]]::new()
while (!$proc.HasExited -and $time.Elapsed.TotalSeconds -lt 100) {
    $tree = Get-CimInstance Win32_Process -Filter "Name='k64.exe' OR Name='msedgewebview2.exe' OR Name='stockfish.exe'" -Property ProcessId,ParentProcessId,Name,PrivatePageCount,WorkingSetSize
    $ids = [Collections.Generic.HashSet[int]]::new()
    [void]$ids.Add($proc.Id)
    do {
        $n = $ids.Count
        foreach ($child in $tree) {
            if ($ids.Contains($child.ParentProcessId)) { [void]$ids.Add($child.ProcessId) }
        }
    } while ($n -ne $ids.Count)
    $stage = 'Starting'
    if (Test-Path -LiteralPath 'k64-smoke.log') { $stage = Get-Content -LiteralPath 'k64-smoke.log' -Tail 1 }
    $record = [ordered]@{Seconds = [math]::Round($time.Elapsed.TotalSeconds,2); Stage = $stage}
    $total = 0
    foreach ($name in 'k64','msedgewebview2','stockfish') {
        $bytes = 0
        foreach ($child in $tree) {
            if ($ids.Contains($child.ProcessId) -and $child.Name -eq "$name.exe") { $bytes += [long]$child.PrivatePageCount }
        }
        $total += $bytes
        $record[$name] = [math]::Round($bytes / 1MB,1)
    }
    $record['TotalMiB'] = [math]::Round($total / 1MB,1)
    $samples.Add([pscustomobject]$record)
    Start-Sleep -Milliseconds 240
}
if (!$proc.HasExited) { $proc.Kill(); throw 'Profiling timed out' }
if ($proc.ExitCode -ne 0) { throw 'Profile failed. Check k64-smoke.log.' }
$samples | Export-Csv -LiteralPath 'memory.csv' -NoTypeInformation
$samples | Group-Object Stage | ForEach-Object { $_.Group | Sort-Object TotalMiB -Descending | Select-Object -First 1 }
