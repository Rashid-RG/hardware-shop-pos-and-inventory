$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'windows-uninstall-preview.ps1')
$fixture=Join-Path ([IO.Path]::GetTempPath()) ('ars-uninstall-ci-'+[guid]::NewGuid().ToString('N'))
$project=Join-Path $fixture 'application'
$state=Join-Path $fixture 'state'
try {
 foreach ($name in @((Join-Path $project 'dist'),(Join-Path $project 'uploads'),(Join-Path $project 'backups'),(Join-Path $state 'desktop-control'))) {
  [void][IO.Directory]::CreateDirectory($name)
 }
 foreach ($name in @('dist/server.cjs','dist/index.html','.env.local','uploads/sample.txt','backups/sample.txt')) {
  [IO.File]::WriteAllText((Join-Path $project $name),'synthetic fixture')
 }
 $plan=Get-ArsUninstallPreview $project $state
 if ($plan.businessStorageInsideApplication -ne $true) { throw 'Embedded storage was not detected.' }
 foreach ($flag in @('permanentStorageSeparationVerified','installationOwnershipCertified','backupVerified','applicationRemovalAllowed','serviceRemovalAllowed','databaseDeletionAllowed','uninstalled')) {
  if ($plan[$flag] -isnot [bool] -or $plan[$flag]) { throw 'Unsafe removal plan.' }
 }
 $marker=Join-Path $state 'desktop-control\repair-interrupted.json'
 [IO.File]::WriteAllText($marker,'{')
 $blocked=$false
 try { Get-ArsUninstallPreview $project $state|Out-Null } catch {$blocked=$true}
 if (-not $blocked) {throw 'Interrupted repair was not detected.'}
 if ([IO.File]::ReadAllText($marker) -cne '{' -or [IO.File]::ReadAllText((Join-Path $project 'backups/sample.txt')) -cne 'synthetic fixture') {throw 'Fixture data changed.'}
 # All subsequent changes are confined to this disposable test fixture.
 Remove-Item -LiteralPath $marker
 $runtime=Join-Path $state 'runtime'
 foreach ($name in @('uploads','backups')) {[void][IO.Directory]::CreateDirectory((Join-Path $runtime $name))}
 [IO.File]::WriteAllText((Join-Path $runtime '.env.local'),'synthetic configuration')
 [IO.File]::WriteAllText((Join-Path $runtime 'backups/sample.txt'),'permanent fixture')
 $binding=Join-Path $state 'desktop-control/database-binding.json'
 $identity=Join-Path $state 'installation-identity.json'
 [IO.File]::WriteAllText($binding,'synthetic binding')
 [IO.File]::WriteAllText($identity,'synthetic identity')
 $receipt=Join-Path $state 'runtime-registration.json'
 $registration=[ordered]@{schema=1;kind='windows-fresh-runtime-registration';project=$project;runtime=$runtime;desktopSid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value;originalConfigurationRetained=$true;activationAllowed=$false;databaseBindingDigest=(Get-FileHash -LiteralPath $binding -Algorithm SHA256).Hash.ToLowerInvariant();installationIdentityDigest=(Get-FileHash -LiteralPath $identity -Algorithm SHA256).Hash.ToLowerInvariant()}
 [IO.File]::WriteAllText($receipt,($registration|ConvertTo-Json -Compress))
 $registered=Get-ArsUninstallPreview $project $state
 if ($registered.registeredRuntimeMatched -ne $true -or $registered.businessStorageInsideApplication -ne $false -or $registered.businessStorage -ine $runtime) {throw 'Registered runtime was not selected.'}
 foreach ($flag in @('permanentStorageSeparationVerified','installationOwnershipCertified','backupVerified','applicationRemovalAllowed','serviceRemovalAllowed','databaseDeletionAllowed','uninstalled')) {
  if ($registered[$flag] -isnot [bool] -or $registered[$flag]) {throw 'Unsafe registered removal plan.'}
 }
 [IO.File]::WriteAllText($binding,'changed binding')
 $blocked=$false
 try {Get-ArsUninstallPreview $project $state|Out-Null} catch {$blocked=$true}
 if (-not $blocked) {throw 'Changed runtime registration fell back to legacy storage.'}
 if ([IO.File]::ReadAllText((Join-Path $runtime 'backups/sample.txt')) -cne 'permanent fixture') {throw 'Registered backup changed.'}
} finally {
 if ([IO.Directory]::Exists($fixture)) { Remove-Item -LiteralPath $fixture -Recurse -Force }
}
