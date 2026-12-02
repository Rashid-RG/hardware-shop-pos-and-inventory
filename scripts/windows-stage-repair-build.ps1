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
