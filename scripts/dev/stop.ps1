# Stops every local Ebb dev process (relay, solvers, web, CLI) started from this repo.
# On Windows, stopping the parent shell leaves node.exe children alive, so we match by command line.
$repo = (Resolve-Path "$PSScriptRoot\..\..").Path
$procs = Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.CommandLine -and $_.CommandLine.Contains($repo) -or $_.CommandLine -match 'pnpm\.cjs.*--filter (relay|solver|web)' }
foreach ($p in $procs) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }
"stopped $($procs.Count) process(es)"
Get-NetTCPConnection -LocalPort 8787,5173 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { "still listening on $($_.LocalPort) (pid $($_.OwningProcess))" }
