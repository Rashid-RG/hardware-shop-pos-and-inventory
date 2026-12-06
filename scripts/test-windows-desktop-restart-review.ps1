# Native boot-time validation only; no installed application or database changes.
$ErrorActionPreference='Stop'
if ($env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted') {throw 'Disposable Windows CI only.'}
. (Join-Path $PSScriptRoot 'windows-desktop-restart-review.ps1')
$boot=Get-ArsDesktopBootTicks
$record=[pscustomobject]@{schema=1;pid=[int]$PID;pipe=('ars-pos-'+'a'*32);startedUtc=([string]$boot)}
$rejected=$false
try {Assert-ArsPreviousDesktopBoot $record $boot} catch {
 if ($_.Exception.Message -notlike '*verified earlier Windows boot*') {throw}
 $rejected=$true
}
if (-not $rejected) {throw 'Same boot session must not be recovered.'}
$record.startedUtc='9999999999999999999'
$rejected=$false
try {Assert-ArsPreviousDesktopBoot $record $boot} catch {
 if ($_.Exception.Message -notlike '*verified earlier Windows boot*') {throw}
 $rejected=$true
}
if (-not $rejected) {throw 'Invalid process timestamp must not be recovered.'}
$record.startedUtc=([string]($boot-1))
# The actual current process started after the boot. PID reuse alone is not
# evidence of an old session; the helper still requires no listener.
if (-not (Get-NetTCPConnection -State Listen -ErrorAction Stop|Where-Object LocalPort -eq 3000)) {
 Assert-ArsPreviousDesktopBoot $record $boot
} else {throw 'Disposable desktop port unexpectedly occupied.'}
Write-Host 'Native Windows boot boundary checks passed.'
