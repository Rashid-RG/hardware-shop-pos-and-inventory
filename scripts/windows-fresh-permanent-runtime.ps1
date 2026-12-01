# Fresh setup only. Never copies business data from a previously running
# installation. Existing runtime migration is a separate maintenance task.
. (Join-Path $PSScriptRoot 'windows-runtime-paths.ps1')
. (Join-Path $PSScriptRoot 'windows-setup-destination.ps1')
function Get-ArsRegisteredPermanentRuntime([string]$Project,[string]$State) {
 $ErrorActionPreference='Stop'
 $receipt=Join-Path $State 'runtime-registration.json'
 $runtime=Join-Path $State 'runtime'
 $binding=Join-Path $State 'desktop-control\database-binding.json'
 $identity=Join-Path $State 'installation-identity.json'
 foreach ($p in @($receipt,$binding,$identity)) {
  Assert-ArsPlainPath $p
  $item=Get-Item -LiteralPath $p -Force
  if ($item.PSIsContainer -or $item.Length -lt 1 -or $item.Length -gt 65536) {throw 'Invalid permanent runtime evidence.'}
 }
 $record=Get-Content -LiteralPath $receipt -Raw|ConvertFrom-Json
 if ($record.schema -ne 1 -or $record.kind -cnotin @('windows-fresh-runtime-registration','windows-migrated-runtime-registration') -or $record.project -ine $Project -or $record.runtime -ine $runtime -or $record.desktopSid -cne [Security.Principal.WindowsIdentity]::GetCurrent().User.Value -or $record.originalConfigurationRetained -ne $true -or $record.activationAllowed -isnot [bool] -or $record.activationAllowed -or $record.databaseBindingDigest -cne (Get-FileHash -LiteralPath $binding -Algorithm SHA256).Hash.ToLowerInvariant() -or $record.installationIdentityDigest -cne (Get-FileHash -LiteralPath $identity -Algorithm SHA256).Hash.ToLowerInvariant()) {throw 'Permanent runtime registration mismatch.'}
 $saved=$env:ARS_RUNTIME_ROOT
 try {
  $env:ARS_RUNTIME_ROOT=$runtime
  $verified=Get-ArsWindowsRuntimeRoot $Project
  if ($verified -ine $runtime) {throw 'Permanent runtime mapping changed.'}
 } finally {$env:ARS_RUNTIME_ROOT=$saved}
 return $runtime
}
function Initialize-ArsFreshPermanentRuntime([string]$Project,[string]$State,[string]$Attempt) {
 $ErrorActionPreference='Stop'
 if ($Attempt -cnotmatch '^[a-f0-9]{32}$') {throw 'Fresh setup attempt required.'}
 $Project=[IO.Path]::GetFullPath($Project)
 $State=[IO.Path]::GetFullPath($State)
 if ($State -ine (Join-Path $env:LOCALAPPDATA 'RS Nextward\ARS Distributor')) {throw 'Unexpected runtime registration state.'}
 foreach ($p in @($Project,$State)) {Assert-ArsPlainPath $p}
 $checkpointRoot=Join-Path (Split-Path -Parent $State) 'ARS-setup-checkpoints'
 $checkpoint=Join-Path $checkpointRoot ($Attempt+'-database-ready.json')
 Assert-ArsPlainPath $checkpoint
 $setup=Get-Content -LiteralPath $checkpoint -Raw|ConvertFrom-Json
 if ($setup.schema -ne 1 -or $setup.attempt -cne $Attempt -or $setup.phase -cne 'database-ready' -or $setup.installation -ine $Project -or $setup.manifestSha256 -cne (Get-FileHash -LiteralPath (Join-Path $Project 'PILOT-FILES.json') -Algorithm SHA256).Hash -or (Test-Path -LiteralPath (Join-Path $checkpointRoot ($Attempt+'-completed.json')))) {throw 'Only an incomplete verified fresh setup may register runtime.'}
 . (Join-Path $PSScriptRoot 'windows-installation-identity.ps1')
 $null=Review-ArsInstallationIdentity $Project $State
 $mutex=New-Object System.Threading.Mutex($false,'Local\ARSDistributorPOSLauncher')
 $owned=$false
 try {
  try {$owned=$mutex.WaitOne(0)} catch [System.Threading.AbandonedMutexException] {$owned=$true;throw 'Interrupted setup or startup requires review.'}
  if (-not $owned) {throw 'Another startup is active.'}
  $control=Join-Path $State 'desktop-control'
  $runtime=Join-Path $State 'runtime'
  $receipt=Join-Path $State 'runtime-registration.json'
  $binding=Join-Path $control 'database-binding.json'
  [void][IO.Directory]::CreateDirectory($control)
  Assert-ArsPlainPath $control
  if (Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue) {throw 'Existing application listener. No runtime copy permitted.'}
  if (@(Get-ChildItem -LiteralPath $control -Force | Where-Object {$_.Name -cne 'database-binding.json'}).Count) {throw 'Existing control evidence requires maintenance review.'}
  foreach ($name in @('uploads','backups')) {
   $path=Join-Path $Project $name
   if (Test-Path -LiteralPath $path) {
    Assert-ArsPlainPath $path
    if (-not (Get-Item -LiteralPath $path).PSIsContainer -or @(Get-ChildItem -LiteralPath $path -Force).Count) {throw 'Business storage exists. Use verified runtime migration instead.'}
   }
  }
  foreach ($name in @('.ars-writer-loss.json','ars-email-recovery.enc')) {
   if (Test-Path -LiteralPath (Join-Path $Project $name)) {throw 'Existing business runtime requires maintenance migration.'}
  }
  if (Test-Path -LiteralPath $receipt) {
   $savedRuntime=Get-ArsRegisteredPermanentRuntime $Project $State
   $record=Get-Content -LiteralPath $receipt -Raw|ConvertFrom-Json
   if ($record.attempt -cne $Attempt) {throw 'Existing runtime belongs to another setup attempt.'}
   return $savedRuntime
  }
  if ((Test-Path -LiteralPath $runtime) -or (Test-Path -LiteralPath $binding) -or @(Get-ChildItem -LiteralPath $State -Force | Where-Object {$_.Name -like '.fresh-runtime-*'}).Count) {throw 'Incomplete permanent runtime preparation retained. Contact support; no overwrite permitted.'}
  $config=Join-Path $Project '.env.local'
  Assert-ArsPlainPath $config
  $initial=(Get-FileHash -LiteralPath $config -Algorithm SHA256).Hash
  $pending=Join-Path $State ('.fresh-runtime-'+$Attempt)
  [void][IO.Directory]::CreateDirectory($pending)
  $acl=Get-Acl -LiteralPath $pending
  $acl.SetAccessRuleProtection($true,$false)
  $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User
  foreach ($principal in @($sid,(New-Object Security.Principal.SecurityIdentifier('S-1-5-18')))) {
   $rule=New-Object Security.AccessControl.FileSystemAccessRule($principal,'FullControl','ContainerInherit,ObjectInherit','None','Allow')
   $acl.AddAccessRule($rule)
  }
  Set-Acl -LiteralPath $pending -AclObject $acl
  # Preserve the installer credential file. Create the permanent copy
  # exclusively inside the restricted directory and flush before publishing.
  $bytes=[IO.File]::ReadAllBytes($config)
  $copy=Join-Path $pending '.env.local'
  $stream=[IO.File]::Open($copy,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
  try {$stream.Write($bytes,0,$bytes.Length);$stream.Flush($true)} finally {$stream.Dispose()}
  if ((Get-FileHash -LiteralPath $copy -Algorithm SHA256).Hash -cne $initial -or (Get-FileHash -LiteralPath $config -Algorithm SHA256).Hash -cne $initial) {throw 'Fresh configuration changed during copy.'}
  foreach ($name in @('uploads','backups')) {[void][IO.Directory]::CreateDirectory((Join-Path $pending $name))}
  [IO.Directory]::Move($pending,$runtime)
  $saved=$env:ARS_RUNTIME_ROOT
  try {
   $env:ARS_RUNTIME_ROOT=$runtime
   $null=Get-ArsWindowsRuntimeRoot $Project
   & (Join-Path $Project 'scripts/windows-database-binding.ps1') -Register -Confirmation 'REGISTER DATABASE' | Out-Null
   & (Join-Path $Project 'scripts/windows-database-binding.ps1') | Out-Null
  } finally {$env:ARS_RUNTIME_ROOT=$saved}
  $record=[ordered]@{schema=1;kind='windows-fresh-runtime-registration';attempt=$Attempt;project=$Project;runtime=$runtime;desktopSid=$sid.Value;originalConfigurationRetained=$true;databaseBindingDigest=(Get-FileHash -LiteralPath $binding -Algorithm SHA256).Hash.ToLowerInvariant();installationIdentityDigest=(Get-FileHash -LiteralPath (Join-Path $State 'installation-identity.json') -Algorithm SHA256).Hash.ToLowerInvariant();activationAllowed=$false}
  $stream=[IO.File]::Open($receipt,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
  try {$data=[Text.Encoding]::UTF8.GetBytes(($record|ConvertTo-Json -Compress));$stream.Write($data,0,$data.Length);$stream.Flush($true)} finally {$stream.Dispose()}
  return (Get-ArsRegisteredPermanentRuntime $Project $State)
 } finally {
  if ($owned) {$mutex.ReleaseMutex()}
  $mutex.Dispose()
 }
}
