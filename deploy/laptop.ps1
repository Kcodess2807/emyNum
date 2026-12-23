# Prints: free memory (MB), memory WSL holds (MB), CPU used by programs outside WSL (%). Used by experiment.sh.
# Any failure must stop here: a missing reading must never look like a quiet laptop.
$ErrorActionPreference = 'Stop'
$free = (Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory / 1024
$wsl = (Get-Process vmmem* -ErrorAction SilentlyContinue | Measure-Object WorkingSet64 -Sum).Sum / 1MB
function Read-Others {
  $busy = 0; $time = 0
  foreach ($p in Get-CimInstance Win32_PerfRawData_PerfProc_Process -Filter "Name='_Total' or Name='Idle' or Name like 'vmmem%'") {
    if ($p.Name -eq '_Total') { $busy += $p.PercentProcessorTime; $time = $p.Timestamp_Sys100NS } else { $busy -= $p.PercentProcessorTime }
  }
  $busy, $time
}
$a = Read-Others; Start-Sleep 2; $b = Read-Others
$cpu = 100 * ($b[0] - $a[0]) / ($b[1] - $a[1]) / [Environment]::ProcessorCount
"{0} {1} {2}" -f [int]$free, [int]$wsl, [int]$cpu
