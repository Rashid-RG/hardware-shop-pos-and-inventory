# Stage the rehearsed image's application build beside dist on the same volume.
. (Join-Path $PSScriptRoot 'windows-repair-activation-plan.ps1')
. (Join-Path $PSScriptRoot 'windows-installed-lifecycle.ps1')

function Publish-ArsRepairCandidate([string]$pending,[string]$target,[string]$digest) {
 if ((Get-ArsPreparedFingerprint $pending).digest -cne $digest) {throw 'Staging contents changed before publication.'}
 if (-not (Test-Path -LiteralPath $target)) {[IO.Directory]::Move($pending,$target)}
 Assert-ArsPlainPath $target
 if ((Test-Path -LiteralPath (Join-Path $target '.ars-prepared-fingerprint.json')) -or (Get-ArsPreparedFingerprint $target).digest -cne $digest) {throw 'Staged candidate differs from the rehearsed build.'}
}

function Stage-ArsRepairBuild([string]$project,[string]$folder) {
 $state=Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'RS Nextward\ARS Distributor'
 $name=Split-Path -Leaf $folder
 if ((Split-Path -Parent $folder) -ine $state -or $name -cnotmatch '^repair-preparation-[a-f0-9]{32}$') {throw 'Managed repair preparation required.'}
 $mutex=New-Object System.Threading.Mutex($false,'Local\ARSDistributorPOSLauncher')
 $owned=$false
 $pending=$null
 $container=$null
 try {
  try {$owned=$mutex.WaitOne(0)} catch [System.Threading.AbandonedMutexException] {$owned=$true;throw 'Interrupted maintenance requires review.'}
  if (-not $owned) {throw 'Another maintenance operation is active.'}
  $binding=Get-ArsInstalledLifecycleBinding $project (Join-Path $state 'desktop-control')
  $shutdown=Assert-ArsPreActivationCancellation $binding
  $plan=Confirm-ArsRepairActivationPlan $project $folder
  $image=$plan.repairDependencyImageId
  if ($image -cnotmatch '^sha256:[a-f0-9]{64}$' -or $plan.previousProject -ine $project) {throw 'Repair build identity mismatch.'}
  $prefix='.ars-repair-'+$name.Substring('repair-preparation-'.Length)
  $target=Join-Path $project ($prefix+'-candidate')
  $previous=Join-Path $project ($prefix+'-previous')
  if (Test-Path -LiteralPath $previous) {throw 'Previous build already retained. Review interrupted repair.'}
  $temp=Join-Path $project ($prefix+'-stage-'+[guid]::NewGuid().ToString('N'))
  $null=New-Item -ItemType Directory -Path $temp -ErrorAction Stop
  $pending=$temp
  $created=@(& docker create --pull=never --network none --entrypoint node $image --version)
  if ($LASTEXITCODE -ne 0 -or $created.Count -ne 1 -or $created[0] -cnotmatch '^[a-f0-9]{64}$') {throw 'Unable to inspect the rehearsed image.'}
  $container=$created[0]
  & docker cp ($container+':/app/dist/.') $pending | Out-Null
  if ($LASTEXITCODE -ne 0) {throw 'Unable to copy the rehearsed build.'}
  foreach ($file in @('server.cjs','index.html')) {
   $path=Join-Path $pending $file
   Assert-ArsPlainPath $path
   if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {throw 'Rehearsed application files missing.'}
  }
  if (Test-Path -LiteralPath (Join-Path $pending '.ars-prepared-fingerprint.json')) {throw 'Unexpected repair build metadata.'}
  $digest=(Get-ArsPreparedFingerprint $pending).digest
  $current=Confirm-ArsRepairActivationPlan $project $folder
  if (-not (Test-ArsRepairEqual $plan $current) -or (Assert-ArsPreActivationCancellation $binding) -cne $shutdown) {throw 'Repair plan or shutdown changed.'}
  Publish-ArsRepairCandidate $pending $target $digest
  # Check the exact native paths that the switch coordinator will use, not
  # merely a temporary server extracted from the Linux rehearsal container.
  # Syntax verification is deliberately not a startup or activation grant.
  $node=(Get-Command node.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
  Assert-ArsPlainPath $node
  $nodeHash=(Get-FileHash -LiteralPath $node -Algorithm SHA256).Hash
  $active=Join-Path $project 'dist'
  foreach ($pair in @(@{directory=$active;digest=$plan.previousBuildDigest},@{directory=$target;digest=$digest})) {
   Assert-ArsPlainPath $pair.directory
   if ((Get-ArsPreparedFingerprint $pair.directory).digest -cne $pair.digest) {throw 'Native repair build identity differs.'}
   foreach ($member in @('server.cjs','index.html')) {
    $file=Join-Path $pair.directory $member
    Assert-ArsPlainPath $file
    if (-not (Test-Path -LiteralPath $file -PathType Leaf)) {throw 'Native repair build incomplete.'}
   }
   $identity=Invoke-ArsNativeNodeProbe $node $pair.directory '-p "JSON.stringify({version:process.versions.node,abi:process.versions.modules,platform:process.platform,arch:process.arch})"' | ConvertFrom-Json
   Assert-ArsNativeNodeIdentity $identity
   $null=Invoke-ArsNativeNodeProbe $node $pair.directory '--check server.cjs'
   if ((Get-ArsPreparedFingerprint $pair.directory).digest -cne $pair.digest -or (Get-FileHash -LiteralPath $node -Algorithm SHA256).Hash -cne $nodeHash) {throw 'Native repair build or Node changed during verification.'}
  }
  if ((Assert-ArsPreActivationCancellation $binding) -cne $shutdown -or (Get-ArsPreparedFingerprint $active).digest -cne $plan.previousBuildDigest -or (Get-ArsPreparedFingerprint $target).digest -cne $digest) {throw 'Repair build or shutdown evidence changed after native verification.'}
  # Retain exact staging evidence, not a grant to start or switch the POS.
  $planDigest=(Get-FileHash -LiteralPath (Join-Path $folder 'activation-plan.json') -Algorithm SHA256).Hash.ToLowerInvariant()
  $record=[ordered]@{schema=1;kind='windows-staged-repair-observation';repairFolder=$name;project=$project;previousDigest=$plan.previousBuildDigest;candidateDigest=$digest;planDigest=$planDigest;shutdownDigest=$shutdown;nodeExecutableSha256=$nodeHash.ToLowerInvariant();testedImageId=$image;nativeSyntaxVerified=$true;nativeStartupVerified=$false;activationAllowed=$false;startupAllowed=$false;repairApplied=$false;rollbackAllowed=$false}
  $receipt=Join-Path $folder 'native-staging-observation.json'
  if (Test-Path -LiteralPath $receipt) {
   if (-not (Test-ArsRepairEqual ((Read-ArsInterruptionFile $receipt)|ConvertFrom-Json) $record)) {throw 'Existing native staging evidence differs.'}
  } else {
   $stream=[IO.File]::Open($receipt,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
   try {$bytes=[Text.Encoding]::UTF8.GetBytes(($record|ConvertTo-Json -Compress));$stream.Write($bytes,0,$bytes.Length);$stream.Flush($true)} finally {$stream.Dispose()}
  }
  if (-not (Test-ArsRepairEqual ((Read-ArsInterruptionFile $receipt)|ConvertFrom-Json) $record)) {throw 'Native staging evidence not retained.'}
  return $digest
 } finally {
  try {
   if ($container) {& docker rm -v $container | Out-Null; if ($LASTEXITCODE -ne 0) {throw 'Inspection container cleanup failed.'}}
  } finally {
   try {if ($pending -and (Test-Path -LiteralPath $pending)) {Remove-Item -LiteralPath $pending -Recurse -Force}}
   finally {if ($owned) {$mutex.ReleaseMutex()}; $mutex.Dispose()}
  }
 }
}

# Called only by the native mutex owner before a fresh repair execution.
# A retained observation cannot certify startup or authorize a file switch.
function Confirm-ArsStagedRepairBuild([string]$project,[string]$folder) {
 $state=Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'RS Nextward\ARS Distributor'
 $name=Split-Path -Leaf $folder
 if ((Split-Path -Parent $folder) -ine $state -or $name -cnotmatch '^repair-preparation-[a-f0-9]{32}$') {throw 'Managed repair folder required.'}
 $binding=Get-ArsInstalledLifecycleBinding $project (Join-Path $state 'desktop-control')
 $shutdown=Assert-ArsPreActivationCancellation $binding
 $plan=Confirm-ArsRepairActivationPlan $project $folder
 $path=Join-Path $folder 'native-staging-observation.json'
 $raw=Read-ArsInterruptionFile $path
 $record=$raw|ConvertFrom-Json
 $planPath=Join-Path $folder 'activation-plan.json'
 $planDigest=(Get-FileHash -LiteralPath $planPath -Algorithm SHA256).Hash.ToLowerInvariant()
 if ($record.schema -ne 1 -or $record.kind -cne 'windows-staged-repair-observation' -or $record.repairFolder -cne $name -or $record.project -ine $project -or $record.previousDigest -cne $plan.previousBuildDigest -or $record.candidateDigest -cnotmatch '^[a-f0-9]{64}$' -or $record.planDigest -cne $planDigest -or $record.shutdownDigest -cne $shutdown -or $record.testedImageId -cne $plan.repairDependencyImageId -or $record.nativeSyntaxVerified -isnot [bool] -or -not $record.nativeSyntaxVerified) {throw 'Staged repair evidence mismatch.'}
 foreach ($flag in @('nativeStartupVerified','activationAllowed','startupAllowed','repairApplied','rollbackAllowed')) {if ($record.$flag -isnot [bool] -or $record.$flag) {throw 'Unexpected repair authorization.'}}
 $node=(Get-Command node.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
 Assert-ArsPlainPath $node
 if ((Get-FileHash -LiteralPath $node -Algorithm SHA256).Hash.ToLowerInvariant() -cne $record.nodeExecutableSha256) {throw 'Native runtime changed.'}
 $prefix='.ars-repair-'+$name.Substring('repair-preparation-'.Length)
 $candidate=Join-Path $project ($prefix+'-candidate')
 $previous=Join-Path $project ($prefix+'-previous')
 if (Test-Path -LiteralPath $previous) {throw 'Interrupted repair requires separate recovery.'}
 foreach ($pair in @(@{directory=(Join-Path $project 'dist');digest=$record.previousDigest},@{directory=$candidate;digest=$record.candidateDigest})) {
  Assert-ArsPlainPath $pair.directory
  if ((Get-ArsPreparedFingerprint $pair.directory).digest -cne $pair.digest -or (Test-Path -LiteralPath (Join-Path $pair.directory '.ars-prepared-fingerprint.json'))) {throw 'Staged or previous build changed.'}
  $null=Invoke-ArsNativeNodeProbe $node $pair.directory '--check server.cjs'
  if ((Get-ArsPreparedFingerprint $pair.directory).digest -cne $pair.digest) {throw 'Repair build changed during native verification.'}
 }
 if ((Read-ArsInterruptionFile $path) -cne $raw -or (Assert-ArsPreActivationCancellation $binding) -cne $shutdown -or (Get-FileHash -LiteralPath $planPath -Algorithm SHA256).Hash.ToLowerInvariant() -cne $planDigest -or (Get-FileHash -LiteralPath $node -Algorithm SHA256).Hash.ToLowerInvariant() -cne $record.nodeExecutableSha256) {throw 'Staging evidence changed.'}
 [ordered]@{plan=$plan;candidateDigest=$record.candidateDigest;nativeStartupVerified=$false;activationAllowed=$false}
}


# Interrupted repairs cannot use the ordinary pre-activation cancellation
# path: dist may be absent between the two directory moves. Review the
# retained pair without moving files, clearing holds or starting the POS.
function Confirm-ArsInterruptedRepairBuild([string]$project,[string]$folder) {
 $state=Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'RS Nextward\ARS Distributor'
 $name=Split-Path -Leaf $folder
 if ((Split-Path -Parent $folder) -ine $state -or $name -cnotmatch '^repair-preparation-[a-f0-9]{32}$') {throw 'Managed interrupted repair folder required.'}
 $control=Join-Path $state 'desktop-control'
 $binding=Get-ArsInstalledLifecycleBinding $project $control
 $null=Assert-ArsInstalledLifecycleStopped $binding
 $blocked=@(Get-ChildItem -LiteralPath $control -Force -ErrorAction Stop | Where-Object {
  $_.Name -in @('activation.json','handoff-pending.json','installed-update-pending.json','runtime-switch-intent.json','runtime-switch-journal.json','switch-journal.json','runtime-active.json','runtime-previous.json','runtime-failed-candidate.json','release-selection.json','runtime-activation-interrupted.json','runtime-migration-interrupted.json') -or
  $_.Name -like 'runtime-switch-pending-*' -or $_.Name -like 'journal-history-*' -or $_.Name -like 'handoff-stage-*' -or $_.Name -like 'handoff-closure*'
 })
 if ($blocked.Count) {throw 'Unrelated maintenance evidence requires review.'}
 $paths=@((Join-Path $control 'repair-interrupted.json'),(Join-Path $folder 'activation-plan.json'),(Join-Path $folder 'rollback-preparation.json'),(Join-Path $folder 'native-staging-observation.json'),(Join-Path $control 'maintenance.json'),(Join-Path $control 'maintenance-shutdown.json'),(Join-Path $control 'database-binding.json'))
 $hashes=@{}
 $records=@{}
 foreach ($path in $paths) {
  $hashes[$path]=(Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash
  $records[$path]=(Read-ArsInterruptionFile $path)|ConvertFrom-Json
 }
 $marker=$records[$paths[0]]
 Assert-ArsRepairInterruption $marker
 $plan=$records[$paths[1]]
 $receipt=$records[$paths[2]]
 $stage=$records[$paths[3]]
 $db=$records[$paths[6]]
 $execution=$marker.executionBinding
 $expectedPlan=New-ArsRepairActivationPlan $receipt $receipt $hashes[$paths[2]] $name
 if (-not (Test-ArsRepairEqual $plan $expectedPlan) -or $marker.repairFolder -cne $name -or $marker.rollbackReceiptDigest -ine $hashes[$paths[2]] -or $execution.project -ine $project -or $plan.previousProject -ine $project -or $execution.previousDigest -cne $plan.previousBuildDigest -or $execution.candidateDigest -cnotmatch '^[a-f0-9]{64}$' -or $execution.candidateDigest -ceq $execution.previousDigest) {throw 'Interrupted repair identity mismatch.'}
 if ($db.schema -ne 1 -or $db.activationAllowed -ne $false -or $db.database -cne 'hardware_pos_ars' -or $db.databaseOid -cne $execution.databaseOid -or $db.systemIdentifier -cne $execution.systemIdentifier -or $db.database -cne $execution.database) {throw 'Interrupted repair database binding mismatch.'}
 $shutdown=$hashes[$paths[4]]+':'+$hashes[$paths[5]]
 if ($null -ne $records[$paths[4]].purpose -or $null -ne $records[$paths[5]].purpose -or $stage.schema -ne 1 -or $stage.kind -cne 'windows-staged-repair-observation' -or $stage.repairFolder -cne $name -or $stage.project -ine $project -or $stage.previousDigest -cne $execution.previousDigest -or $stage.candidateDigest -cne $execution.candidateDigest -or $stage.planDigest -ine $hashes[$paths[1]] -or $stage.shutdownDigest -cne $shutdown -or $stage.testedImageId -cne $plan.repairDependencyImageId -or $stage.nativeSyntaxVerified -isnot [bool] -or -not $stage.nativeSyntaxVerified) {throw 'Interrupted staging evidence mismatch.'}
 foreach ($flag in @('nativeStartupVerified','activationAllowed','startupAllowed','repairApplied','rollbackAllowed')) {if ($stage.$flag -isnot [bool] -or $stage.$flag) {throw 'Unexpected repair authorization.'}}
 $prefix='.ars-repair-'+$name.Substring('repair-preparation-'.Length)
 $builds=@((Join-Path $project 'dist'),(Join-Path $project ($prefix+'-candidate')),(Join-Path $project ($prefix+'-previous')))
 $digests=@()
 foreach ($build in $builds) {
  $entry=@(Get-ChildItem -LiteralPath $project -Force -ErrorAction Stop | Where-Object Name -eq (Split-Path -Leaf $build))
  if (-not $entry.Count) {$digests+= '';continue}
  Assert-ArsPlainPath $build
  if (-not $entry[0].PSIsContainer -or (Test-Path -LiteralPath (Join-Path $build '.ars-prepared-fingerprint.json'))) {throw 'Invalid retained repair build.'}
  foreach ($file in @('server.cjs','index.html')) {if (-not (Test-Path -LiteralPath (Join-Path $build $file) -PathType Leaf)) {throw 'Incomplete retained repair build.'}}
  $digests+=(Get-ArsPreparedFingerprint $build).digest
 }
 $position='unknown'
 if ($digests[0] -ceq $execution.previousDigest -and $digests[1] -ceq $execution.candidateDigest -and $digests[2] -ceq '') {$position='previous'}
 elseif ($digests[0] -ceq '' -and $digests[1] -ceq $execution.candidateDigest -and $digests[2] -ceq $execution.previousDigest) {$position='between'}
 elseif ($digests[0] -ceq $execution.candidateDigest -and $digests[1] -ceq '' -and $digests[2] -ceq $execution.previousDigest) {$position='candidate'}
 if ($position -ceq 'unknown') {throw 'Interrupted repair build inventory differs.'}
 foreach ($path in $paths) {
  Assert-ArsPlainPath $path
  if ((Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -cne $hashes[$path]) {throw 'Interrupted repair evidence changed.'}
 }
 $null=Assert-ArsInstalledLifecycleStopped $binding
 [ordered]@{plan=$plan;candidateDigest=$execution.candidateDigest;position=$position;nativeStartupVerified=$false;activationAllowed=$false;recoveryAllowed=$false}
}
