$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'windows-repair-backup-review.ps1')
$id='1.0.0-0123456789abcdef0123456789abcdef'
$plan=[pscustomobject]@{schema=1;recoveryId=$id;runtimeInventoryMatched=$true;recoveryEvidenceMatched=$true;originalDatabaseBindingMatched=$true;preparedDatabaseBindingMatched=$true;runtimeActivated=$false;activationAllowed=$false}
Test-ArsRepairBackupPlan $plan $id
foreach ($flag in @('recoveryEvidenceMatched','originalDatabaseBindingMatched','activationAllowed')) {
 $old=$plan.$flag
 $plan.$flag=-not $old
 $blocked=$false
 try { Test-ArsRepairBackupPlan $plan $id } catch { $blocked=$true }
 if (-not $blocked) { throw "Unsafe backup plan accepted: $flag" }
 $plan.$flag=$old
}

$registered=[ordered]@{schema=1;kind='windows-registered-repair-backup-plan';recoveryId=$id;runtime='C:\ARS\runtime';registrationDigest=('a'*64);installationIdentityDigest=('b'*64);databaseBindingDigest=('c'*64);configurationDigest=('d'*64);protectedBackupDigest=('e'*64);runtimeInventoryMatched=$true;recoveryEvidenceMatched=$true;registeredDatabaseBindingMatched=$true;runtimeActivated=$false;activationAllowed=$false}
Test-ArsRepairBackupPlan $registered $id
$observation=[pscustomobject]@{runtimeBinding=($registered|ConvertTo-Json|ConvertFrom-Json)}
Assert-ArsRepairBackupRuntime $observation $registered
foreach ($key in @('registrationDigest','configurationDigest','protectedBackupDigest')) {
 $old=$registered[$key];$registered[$key]='invalid'
 $blocked=$false
 try {Test-ArsRepairBackupPlan $registered $id} catch {$blocked=$true}
 if (-not $blocked) {throw "Invalid registered backup digest accepted: $key"}
 $registered[$key]=$old
}
$registered.configurationDigest='f'*64
$blocked=$false
try {Assert-ArsRepairBackupRuntime $observation $registered} catch {$blocked=$true}
if (-not $blocked) {throw 'Changed registered backup plan accepted.'}
$blocked=$false
try {Assert-ArsRepairBackupRuntime $observation $plan} catch {$blocked=$true}
if (-not $blocked) {throw 'Registered runtime fell back to legacy plan.'}
