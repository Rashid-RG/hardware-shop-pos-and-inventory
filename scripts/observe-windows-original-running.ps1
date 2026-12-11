# Read-only native proof of the original registered desktop process.
param([Parameter(Mandatory=$true)][string]$Original)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'windows-fresh-permanent-runtime.ps1')
$state=Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'RS Nextward\ARS Distributor'
$null=Get-ArsRegisteredPermanentRuntime $Original $state
$p=Join-Path $state 'desktop-control\instance.json'
Assert-ArsPlainPath $p
$item=Get-Item -LiteralPath $p -Force
if ($item.PSIsContainer -or $item.Length -lt 1 -or $item.Length -gt 8192) {throw 'Invalid running instance record.'}
$hash=(Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.ToLowerInvariant()
$r=Get-Content -LiteralPath $p -Raw|ConvertFrom-Json
if ($r.schema -ne 1 -or $r.project -ine $Original -or $r.pipe -cnotmatch '^ars-pos-[a-f0-9]{32}$' -or $r.pid -lt 1 -or $r.startedUtc -cnotmatch '^[1-9][0-9]{0,18}$') {throw 'Original instance identity differs.'}
$proc=Get-Process -Id ([int]$r.pid) -ErrorAction Stop
$listeners=@(Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue)
if ($proc.HasExited -or $proc.ProcessName -ine 'node' -or $proc.StartTime.ToUniversalTime().Ticks.ToString() -cne $r.startedUtc -or $listeners.Count -ne 1 -or $listeners[0].OwningProcess -ne $proc.Id -or (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.ToLowerInvariant() -cne $hash) {throw 'Original process or listener identity differs.'}
[ordered]@{schema=1;pid=$proc.Id;startedUtc=$r.startedUtc;instanceDigest=$hash;project=$Original}|ConvertTo-Json -Compress
