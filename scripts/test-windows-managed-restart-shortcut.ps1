# Native COM/NTFS integration in a disposable fixture, not the real desktop.
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'windows-managed-restart-shortcut.ps1')
$fixture=Join-Path ([IO.Path]::GetTempPath()) ('ARS Restart Shortcut '+[guid]::NewGuid().ToString('N'))
try {
 $desktop=Join-Path $fixture 'Desktop'
 $state=Join-Path $fixture 'State'
 $project=Join-Path $state 'prepared-releases\1.0.27'
 foreach ($p in @($desktop,(Join-Path $project 'public'),(Join-Path $project 'installer-runtime\desktop-host'))) {[void][IO.Directory]::CreateDirectory($p)}
 $original=Join-Path $desktop 'ARS Distributor.lnk'
 [IO.File]::WriteAllText($original,'original fixture')
 $originalHash=(Get-FileHash -LiteralPath $original).Hash
 foreach ($n in @('Launch-Hardware-POS.vbs','installer-runtime\desktop-host\ARS-Distributors.exe')) {[IO.File]::WriteAllText((Join-Path $project $n),'fixture')}
 [IO.File]::WriteAllText((Join-Path $project 'package.json'),'{"version":"1.0.27"}')
 $rejected=$false
 try {New-ArsManagedRestartLink $desktop $project {throw 'Scope refused.'}|Out-Null} catch {$rejected=$true}
 if (-not $rejected -or (Test-Path -LiteralPath (Join-Path $desktop 'ARS Distributor (Verified Restart 1.0.27).lnk'))) {throw 'Rejected identity created a shortcut.'}
 $candidate=Resolve-ArsManagedRestartCandidate $state $project
 if ($candidate.version -cne '1.0.27' -or $candidate.project -ine $project) {throw 'Wrong prepared candidate identity.'}
 $first=New-ArsManagedRestartLink $desktop $project {}
 if ((Split-Path -Leaf $first.path) -cne 'ARS Distributor (Verified Restart 1.0.27).lnk') {throw 'Wrong versioned shortcut name.'}
 if (-not $first.created -or -not $first.originalShortcutRetained -or $first.activationAllowed) {throw 'Invalid creation.'}
 $again=New-ArsManagedRestartLink $desktop $project {}
 if ($again.created -or $again.sha256 -cne $first.sha256) {throw 'Matching shortcut was changed.'}
 # New version gets its own link; earlier links are never overwritten.
 $projectNext=Join-Path $state 'prepared-releases\1.0.28'
 [void][IO.Directory]::CreateDirectory((Join-Path $projectNext 'installer-runtime\desktop-host'))
 foreach ($n in @('Launch-Hardware-POS.vbs','installer-runtime\desktop-host\ARS-Distributors.exe')) {[IO.File]::WriteAllText((Join-Path $projectNext $n),'next fixture')}
 [IO.File]::WriteAllText((Join-Path $projectNext 'package.json'),'{"version":"1.0.28"}')
 $candidateNext=Resolve-ArsManagedRestartCandidate $state $projectNext
 if ($candidateNext.version -cne '1.0.28' -or $candidateNext.project -ine $projectNext) {throw 'Next candidate identity was not resolved dynamically.'}
 $next=New-ArsManagedRestartLink $desktop $projectNext {}
 if (-not $next.created -or (Split-Path -Leaf $next.path) -cne 'ARS Distributor (Verified Restart 1.0.28).lnk' -or $next.path -eq $first.path -or (Get-FileHash -LiteralPath $first.path).Hash -cne $first.sha256) {throw 'Next release did not receive a separate shortcut.'}
 [IO.File]::WriteAllText((Join-Path $projectNext 'package.json'),'{"version":"1.0.29"}')
 $rejected=$false
 try {Resolve-ArsManagedRestartCandidate $state $projectNext|Out-Null} catch {$rejected=$true}
 if (-not $rejected) {throw 'Mismatched prepared directory and package version were accepted.'}
 [IO.File]::WriteAllText((Join-Path $projectNext 'package.json'),'{"version":"../invalid"}')
 $rejected=$false
 try {New-ArsManagedRestartLink $desktop $projectNext {}|Out-Null} catch {$rejected=$true}
 if (-not $rejected -or (Get-FileHash -LiteralPath $next.path).Hash -cne $next.sha256) {throw 'Invalid version was not rejected safely.'}
 [IO.File]::WriteAllText($first.path,'different fixture')
 $changed=(Get-FileHash -LiteralPath $first.path).Hash
 $rejected=$false
 try {New-ArsManagedRestartLink $desktop $project {}|Out-Null} catch {$rejected=$true}
 if (-not $rejected -or (Get-FileHash -LiteralPath $first.path).Hash -cne $changed -or (Get-FileHash -LiteralPath $original).Hash -cne $originalHash) {throw 'Existing shortcut was not protected.'}
 Write-Host 'Managed restart shortcut identity, creation, reuse and collision verified.'
} finally {if (Test-Path -LiteralPath $fixture) {Remove-Item -LiteralPath $fixture -Recurse -Force}}
