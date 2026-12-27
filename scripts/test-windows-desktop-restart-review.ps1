# Native boot-time validation only; no installed application or database changes.
$ErrorActionPreference='Stop'
if ($env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted') {throw 'Disposable Windows CI only.'}
. (Join-Path $PSScriptRoot 'windows-desktop-restart-review.ps1')
# Exercise the launcher clock without running a launcher or invoking Docker.
$tokens=$null
$parseErrors=$null
$launcher=Join-Path $PSScriptRoot 'start-local.ps1'
$tree=[Management.Automation.Language.Parser]::ParseFile($launcher,[ref]$tokens,[ref]$parseErrors)
if ($parseErrors) {throw 'Invalid startup script.'}
$defs=@($tree.FindAll({param($node) $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -ceq 'Update-ArsStartupWait'},$true))
if ($defs.Count -ne 1) {throw 'Expected exactly one launcher deadline function.'}
. ([scriptblock]::Create($defs[0].Extent.Text))
$clock=[pscustomobject]@{Elapsed=[pscustomobject]@{TotalSeconds=2}}
$clock | Add-Member -MemberType ScriptMethod -Name Restart -Value {$this.Elapsed.TotalSeconds=0}
$progress=@{last=0;resumes=0}
foreach ($seconds in @(2,45,90,120,160,180)) {
 $clock.Elapsed.TotalSeconds=$seconds
 Update-ArsStartupWait $clock $progress
 if ($progress.last -ne $seconds -or $progress.resumes -ne 0) {throw 'Slow startup must still time out.'}
}
foreach ($resume in 1..3) {
 $clock.Elapsed.TotalSeconds=28800
 Update-ArsStartupWait $clock $progress
 if ($clock.Elapsed.TotalSeconds -ne 0 -or $progress.last -ne 0 -or $progress.resumes -ne $resume) {throw 'Suspend consumed startup deadline.'}
}
$clock.Elapsed.TotalSeconds=28800
Update-ArsStartupWait $clock $progress
if ($progress.last -ne 28800 -or $progress.resumes -ne 3) {throw 'Startup extension must be bounded.'}
Write-Host 'Launcher deadline and simulated overnight suspend checks passed.'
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

# A vanished listener permits protected re-review only; preserve the record.
$fixture=Join-Path ([IO.Path]::GetTempPath()) ('ars-vanished-'+[guid]::NewGuid().ToString('N')+'.json')
try {
 $absent=2147483647
 if (Get-CimInstance -ClassName Win32_Process -Filter "ProcessId = $absent") {throw 'Fixture PID unexpectedly present.'}
 $sample=[pscustomobject]@{schema=1;pid=$absent;project=$PSScriptRoot;pipe=('ars-pos-'+'b'*32);startedUtc=([string]$boot)}
 $sample | ConvertTo-Json | Set-Content -LiteralPath $fixture -Encoding UTF8
 $hash=(Get-FileHash -LiteralPath $fixture -Algorithm SHA256).Hash
 if (-not (Test-ArsVanishedDesktopListener $sample $fixture $hash $PSScriptRoot $absent)) {throw 'Verified absent listener must permit protected re-review.'}
 if (Test-ArsVanishedDesktopListener $sample $fixture $hash $PSScriptRoot $PID) {throw 'Mismatched or live PID accepted.'}
 if (Test-ArsVanishedDesktopListener $sample $fixture ('A'*64) $PSScriptRoot $absent) {throw 'Changed digest accepted.'}
 if (-not (Test-Path -LiteralPath $fixture)) {throw 'Retained record unexpectedly removed.'}
} finally {Remove-Item -LiteralPath $fixture -ErrorAction SilentlyContinue}

# The same boot is not an incident by itself. Require an absent process
# and a settled, database-verified receipt; busy and forged receipts fail.
$settled=[pscustomobject]@{schema=1;pid=2147483647;pipe=('ars-pos-'+'c'*32);startedUtc=([string]$boot)}
$receipt=[pscustomobject]@{phase='idle';databaseVerified=$true;activationAllowed=$false;pid=$settled.pid;startedUtc=$settled.startedUtc}
Assert-ArsSameBootSettledReview $receipt $settled $boot
$receipt.phase='drained'
Assert-ArsSameBootSettledReview $receipt $settled $boot
foreach ($phase in @('busy','unknown')) {
 $receipt.phase=$phase;$rejected=$false
 try {Assert-ArsSameBootSettledReview $receipt $settled $boot} catch {$rejected=$true}
 if (-not $rejected) {throw 'Unsettled checkpoint accepted.'}
}
$receipt.phase='idle';$receipt.databaseVerified=$false;$rejected=$false
try {Assert-ArsSameBootSettledReview $receipt $settled $boot} catch {$rejected=$true}
if (-not $rejected) {throw 'Unverified database accepted.'}
$receipt.phase='drained';$rejected=$false
try {Assert-ArsSameBootSettledReview $receipt $settled $boot} catch {$rejected=$true}
if (-not $rejected) {throw 'Drained receipt without verified database accepted.'}
$receipt.phase='idle';$receipt.databaseVerified=$true;$receipt.pid=1;$rejected=$false
try {Assert-ArsSameBootSettledReview $receipt $settled $boot} catch {$rejected=$true}
if (-not $rejected) {throw 'Mismatched receipt PID accepted.'}
$receipt.pid=$settled.pid;$receipt.activationAllowed=$true;$rejected=$false
try {Assert-ArsSameBootSettledReview $receipt $settled $boot} catch {$rejected=$true}
if (-not $rejected) {throw 'Unexpected activation permission accepted.'}
$receipt.activationAllowed=$false;$settled.pid=$PID;$receipt.pid=$PID;$rejected=$false
try {Assert-ArsSameBootSettledReview $receipt $settled $boot} catch {$rejected=$true}
if (-not $rejected) {throw 'Live process accepted.'}
Write-Host 'Native same-boot settled-session policy checks passed.'
