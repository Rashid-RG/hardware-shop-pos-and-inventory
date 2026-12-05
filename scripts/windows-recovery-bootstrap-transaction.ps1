# Support-only filesystem transaction. Independently authenticate this tool
# before use. Never starts the POS, changes database state or grants activation.
. (Join-Path $PSScriptRoot 'windows-stage-recovery-bootstrap.ps1')
. (Join-Path $PSScriptRoot 'windows-installation-identity.ps1')
. (Join-Path $PSScriptRoot 'windows-installed-lifecycle.ps1')
function Get-ArsBootstrapInventory([string]$Folder,$Hashes) {
 if (-not (Test-Path -LiteralPath $Folder)) {return 'missing'}
 try {
  Assert-ArsPlainPath $Folder
  if (-not (Test-Path -LiteralPath $Folder -PathType Container) -or @(Get-ChildItem -LiteralPath $Folder -Force).Count -ne $Hashes.Count) {return 'invalid'}
  foreach ($name in $Hashes.Keys) {
   $file=Join-Path $Folder $name
   Assert-ArsPlainPath $file
   if (-not (Test-Path -LiteralPath $file -PathType Leaf) -or (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ine $Hashes[$name]) {return 'invalid'}
  }
  return 'verified'
 } catch {return 'invalid'}
}
function Copy-ArsBootstrapInventory([string]$Source,[string]$Target,$Hashes) {
 if (Test-Path -LiteralPath $Target) {throw 'Bootstrap copy destination exists.'}
 if ((Get-ArsBootstrapInventory $Source $Hashes) -cne 'verified') {throw 'Bootstrap copy source differs.'}
 [void][IO.Directory]::CreateDirectory($Target)
 foreach ($name in $Hashes.Keys) {[IO.File]::Copy((Join-Path $Source $name),(Join-Path $Target $name),$false)}
 if ((Get-ArsBootstrapInventory $Target $Hashes) -cne 'verified') {throw 'Bootstrap copy failed verification.'}
}
function Write-ArsBootstrapReceipt([string]$Path,[string]$Json) {
 $pending=$Path+'.pending-'+[guid]::NewGuid().ToString('N')
 $stream=[IO.File]::Open($pending,'CreateNew','Write','None')
 try {$bytes=[Text.Encoding]::UTF8.GetBytes($Json);$stream.Write($bytes,0,$bytes.Length);$stream.Flush($true)} finally {$stream.Dispose()}
 [IO.File]::Move($pending,$Path)
}
function Assert-ArsBootstrapReceipt([string]$Path,[string]$Json) {
 Assert-ArsPlainPath $Path
 if (-not (Test-Path -LiteralPath $Path -PathType Leaf) -or (Get-Item -LiteralPath $Path).Length -gt 65536 -or (Get-Content -LiteralPath $Path -Raw) -cne $Json) {throw 'Bootstrap transaction receipt differs.'}
}
function Invoke-ArsRecoveryBootstrapTransaction([string]$InstalledProject,[string]$Candidate,[string]$Confirmation) {
 $ErrorActionPreference='Stop'
 if ($Confirmation -cnotin @('REPLACE VERIFIED RECOVERY TOOLS','RESTORE VERIFIED RECOVERY TOOLS')) {throw 'Explicit maintenance approval required.'}
 $restore=$Confirmation -ceq 'RESTORE VERIFIED RECOVERY TOOLS'
 $state=Join-Path $env:LOCALAPPDATA 'RS Nextward\ARS Distributor'
 $control=Join-Path $state 'desktop-control'
 $active=Join-Path $state 'update-tools'
 $trust=Join-Path $state 'release-signing-public.pem'
 foreach ($path in @($state,$control,$InstalledProject,$Candidate,$trust)) {Assert-ArsPlainPath $path}
 $mutex=New-Object System.Threading.Mutex($false,'Local\ARSDistributorPOSLauncher')
 $owned=$false
 try {
  try {$owned=$mutex.WaitOne(0)} catch [System.Threading.AbandonedMutexException] {$owned=$true;if (-not $restore) {throw 'Interrupted maintenance. Use explicit recovery.'}}
  if (-not $owned) {throw 'Another maintenance operation is active.'}
  $binding=Get-ArsInstalledLifecycleBinding $InstalledProject $control
  Assert-ArsAdapterDefaultControl $binding
  $null=Assert-ArsPreActivationCancellation $binding
  $null=Review-ArsInstallationIdentity $InstalledProject $state
  $manifest=Get-Content -LiteralPath (Join-Path $InstalledProject 'PILOT-FILES.json') -Raw|ConvertFrom-Json
  $legacy=@('expand-windows-release.ps1','windows-prepared-fingerprint.ps1','windows-publisher-source.ps1','run-windows-trusted-incident-restore.ps1')
  $modern=$legacy+@('windows-detached-signature.ps1','verify-windows-signature.mjs','windows-setup-destination.ps1')
  $old=[ordered]@{}
  $oldNames=if ($manifest.PSObject.Properties['scripts/windows-detached-signature.ps1']) {$modern} else {$legacy}
  foreach ($name in $oldNames) {
   $expected=$manifest.PSObject.Properties['scripts/'+$name]
   if (-not $expected -or $expected.Value.sha256 -cnotmatch '^[a-f0-9]{64}$') {throw 'Missing original bootstrap evidence.'}
   $old[$name]=$expected.Value.sha256
  }
  $trustDigest=(Get-FileHash -LiteralPath $trust -Algorithm SHA256).Hash.ToLowerInvariant()
  Invoke-ArsPublisherSnapshot $Candidate $trust {
   param($clean,$record,$work)
   if ($record.version -cnotmatch '^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$' -or [version]$record.version -le [version]$binding.version) {throw 'Newer signed recovery source required.'}
   $new=[ordered]@{}
   foreach ($name in $modern) {
    $file=Join-Path (Join-Path $clean 'scripts') $name
    Assert-ArsPlainPath $file
    $item=Get-Item -LiteralPath $file -Force
    if ($item.PSIsContainer -or $item.Length -lt 1 -or $item.Length -gt 1048576) {throw 'Invalid replacement bootstrap.'}
    $new[$name]=(Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant()
   }
   $root=Join-Path $state 'recovery-bootstrap-transaction'
   $intent=Join-Path $root 'intent.json'
   $retained=Join-Path $root 'original'
   $next=Join-Path $root 'replacement'
   $displaced=Join-Path $root 'displaced'
   $rejected=Join-Path $root 'rejected-replacement'
   $done=Join-Path $root 'committed.json'
   $rolled=Join-Path $root 'restored.json'
   $json=([ordered]@{schema=1;kind='windows-bootstrap-transaction';project=$binding.project;version=$record.version;archiveDigest=$record.sha256;trustDigest=$trustDigest;old=$old;replacement=$new;activationAllowed=$false}|ConvertTo-Json -Depth 5 -Compress)
   function Assert-Context {
    $null=Assert-ArsPreActivationCancellation $binding
    $null=Review-ArsInstallationIdentity $InstalledProject $state
    if ((Get-FileHash -LiteralPath $trust -Algorithm SHA256).Hash.ToLowerInvariant() -cne $trustDigest) {throw 'Release trust changed.'}
    Assert-ArsBootstrapReceipt $intent $json
   }
   if (-not (Test-Path -LiteralPath $root)) {
    if ($restore) {throw 'No migration evidence to recover.'}
    if ((Get-ArsBootstrapInventory $active $old) -cne 'verified') {throw 'Original bootstrap differs.'}
    [void][IO.Directory]::CreateDirectory($root)
    Write-ArsBootstrapReceipt $intent $json
   }
   Assert-ArsPlainPath $root
   Assert-Context
   if (Test-Path -LiteralPath $rolled) {
    Assert-ArsBootstrapReceipt $rolled $json
    if ((Get-ArsBootstrapInventory $active $old) -cne 'verified') {throw 'Restored bootstrap differs.'}
    return [pscustomobject]@{status='restored';activationAllowed=$false}
   }
   if ($restore) {
    if ((Get-ArsBootstrapInventory $retained $old) -cne 'verified') {throw 'Verified original backup unavailable.'}
    if ((Get-ArsBootstrapInventory $active $old) -cne 'verified') {
     if (Test-Path -LiteralPath $active) {
      if ((Get-ArsBootstrapInventory $active $new) -cne 'verified' -or (Test-Path -LiteralPath $rejected)) {throw 'Unrecognized active bootstrap; manual review required.'}
      Assert-Context
      [IO.Directory]::Move($active,$rejected)
     }
     $restoreCopy=Join-Path $root ('restore-'+[guid]::NewGuid().ToString('N'))
     Copy-ArsBootstrapInventory $retained $restoreCopy $old
     Assert-Context
     [IO.Directory]::Move($restoreCopy,$active)
    }
    if ((Get-ArsBootstrapInventory $active $old) -cne 'verified') {throw 'Rollback verification failed.'}
    Write-ArsBootstrapReceipt $rolled $json
    return [pscustomobject]@{status='restored';activationAllowed=$false}
   }
   if (Test-Path -LiteralPath $done) {
    Assert-ArsBootstrapReceipt $done $json
    if ((Get-ArsBootstrapInventory $active $new) -cne 'verified' -or (Get-ArsBootstrapInventory $retained $old) -cne 'verified') {throw 'Committed bootstrap evidence differs.'}
    return [pscustomobject]@{status='committed';activationAllowed=$false}
   }
   if ((Get-ArsBootstrapInventory $active $old) -cne 'verified' -or (Test-Path -LiteralPath $displaced)) {throw 'Interrupted replacement; use explicit recovery.'}
   if (-not (Test-Path -LiteralPath $retained)) {
    $copy=Join-Path $root ('original-'+[guid]::NewGuid().ToString('N'))
    Copy-ArsBootstrapInventory $active $copy $old
    [IO.Directory]::Move($copy,$retained)
   }
   if ((Get-ArsBootstrapInventory $retained $old) -cne 'verified') {throw 'Original backup differs.'}
   if (-not (Test-Path -LiteralPath $next)) {
    $copy=Join-Path $root ('replacement-'+[guid]::NewGuid().ToString('N'))
    [void][IO.Directory]::CreateDirectory($copy)
    foreach ($name in $modern) {[IO.File]::Copy((Join-Path (Join-Path $clean 'scripts') $name),(Join-Path $copy $name),$false)}
    if ((Get-ArsBootstrapInventory $copy $new) -cne 'verified') {throw 'Replacement verification failed.'}
    [IO.Directory]::Move($copy,$next)
   }
   if ((Get-ArsBootstrapInventory $next $new) -cne 'verified') {throw 'Replacement differs.'}
   Assert-Context
   if ((Get-ArsBootstrapInventory $active $old) -cne 'verified' -or (Get-ArsBootstrapInventory $retained $old) -cne 'verified' -or (Get-ArsBootstrapInventory $next $new) -cne 'verified') {throw 'Bootstrap inventory changed before switch.'}
   [IO.Directory]::Move($active,$displaced)
   try {
    [IO.Directory]::Move($next,$active)
    if ((Get-ArsBootstrapInventory $active $new) -cne 'verified' -or (Get-ArsBootstrapInventory $retained $old) -cne 'verified') {throw 'Post-switch verification failed.'}
    Assert-Context
    Write-ArsBootstrapReceipt $done $json
   } catch {
    if (-not (Test-Path -LiteralPath $active) -and (Get-ArsBootstrapInventory $displaced $old) -ceq 'verified') {[IO.Directory]::Move($displaced,$active)}
    throw
   }
   [pscustomobject]@{status='committed';originalRetained=$true;activationAllowed=$false}
  }
 } finally {
  if ($owned) {$mutex.ReleaseMutex()}
  $mutex.Dispose()
 }
}
