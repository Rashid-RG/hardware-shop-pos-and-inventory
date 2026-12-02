$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'windows-repair-activation-plan.ps1')
$r=[ordered]@{schema=1;kind='windows-repair-rollback-preparation';repairSpecificRollbackTested=$true;continuousExclusionVerified=$false;activationAllowed=$false;startupAllowed=$false;repairApplied=$false;rollbackAllowed=$false;archiveSha256=('a'*64);repairEvidenceDigests=[ordered]@{test='b';backup='c'}}
$record=($r|ConvertTo-Json -Depth 8)|ConvertFrom-Json
$folder='repair-preparation-'+('c'*32)
$plan=New-ArsRepairActivationPlan $record $r ('d'*64) $folder
foreach ($flag in @('activationAllowed','startupAllowed','repairApplied','rollbackAllowed','continuousExclusionVerified','fileSwitchAllowed','nativeHostRepairCertified')) {
 if ($plan[$flag] -isnot [bool] -or $plan[$flag]) { throw 'Unsafe activation plan.' }
}
$record.archiveSha256='e'*64
$blocked=$false
try { New-ArsRepairActivationPlan $record $r ('d'*64) $folder } catch {$blocked=$true}
if (-not $blocked) { throw 'Stale rollback accepted.' }
$r.activationAllowed=$true
$blocked=$false
try { New-ArsRepairActivationPlan $r $r ('d'*64) $folder } catch {$blocked=$true}
if (-not $blocked) { throw 'Authorizing rollback accepted.' }

$r.activationAllowed=$false
$temp=(Get-Item -LiteralPath ([IO.Path]::GetTempPath())).FullName
$fixture=Join-Path $temp ('repair-preparation-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $fixture | Out-Null
try {
 $receipt=Join-Path $fixture 'rollback-preparation.json'
 $target=Join-Path $fixture 'activation-plan.json'
 $r|ConvertTo-Json -Depth 8|Set-Content -LiteralPath $receipt -Encoding UTF8
 $digest=Get-ArsRepairMetadataHash $fixture 'rollback-preparation.json'
 $plan=New-ArsRepairActivationPlan $r $r $digest (Split-Path -Leaf $fixture)
 $plan|ConvertTo-Json -Depth 12|Set-Content -LiteralPath $target -Encoding UTF8
 # Isolate retained plan validation from Docker and the installed project.
 function Get-ArsRepairRollbackObservation([string]$project,[string]$folder) {return $r}
 $verified=Confirm-ArsRepairActivationPlan $temp $fixture
 if ($verified.rollbackReceiptDigest -cne $digest -or $verified.activationAllowed -ne $false) {throw 'Protected plan verification mismatch.'}
 $plan.archiveSha256='e'*64
 $plan|ConvertTo-Json -Depth 12|Set-Content -LiteralPath $target -Encoding UTF8
 $blocked=$false
 try { $null=Confirm-ArsRepairActivationPlan $temp $fixture } catch {$blocked=$true}
 if (-not $blocked) {throw 'Modified stored plan was accepted.'}
} finally {Remove-Item -LiteralPath $fixture -Recurse -Force}

. (Join-Path $PSScriptRoot 'windows-stage-repair-build.ps1')
$fixture=Join-Path ([IO.Path]::GetTempPath()) ('ars-repair-stage-'+[guid]::NewGuid().ToString('N'))
$pending=Join-Path $fixture 'pending'
$target=Join-Path $fixture 'candidate'
try {
 $null=New-Item -ItemType Directory -Path $pending -Force
 [IO.File]::WriteAllText((Join-Path $pending 'server.cjs'),'original')
 $digest=(Get-ArsPreparedFingerprint $pending).digest
 Publish-ArsRepairCandidate $pending $target $digest
 Copy-Item -LiteralPath $target -Destination $pending -Recurse
 Publish-ArsRepairCandidate $pending $target $digest
 [IO.File]::WriteAllText((Join-Path $target 'server.cjs'),'different')
 $blocked=$false
 try {Publish-ArsRepairCandidate $pending $target $digest} catch {$blocked=$true}
 if (-not $blocked -or [IO.File]::ReadAllText((Join-Path $target 'server.cjs')) -cne 'different') {throw 'Conflicting candidate overwritten or accepted.'}
} finally {if (Test-Path -LiteralPath $fixture) {Remove-Item -LiteralPath $fixture -Recurse -Force}}
