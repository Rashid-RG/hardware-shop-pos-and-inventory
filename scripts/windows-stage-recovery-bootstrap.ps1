# Stage a replacement from verified publisher bytes without changing the live bootstrap.
# Run only from independently authenticated maintenance tooling.
. (Join-Path $PSScriptRoot 'windows-install-recovery-tools.ps1')
. (Join-Path $PSScriptRoot 'windows-publisher-source.ps1')
function Stage-ArsRecoveryBootstrap([string]$InstalledProject,[string]$Candidate,[string]$State,[string]$Confirmation) {
 $ErrorActionPreference='Stop'
 if ($Confirmation -cne 'STAGE VERIFIED RECOVERY TOOLS') {throw 'Explicit staging approval required.'}
 $State=[IO.Path]::GetFullPath($State)
 if ($State -ine (Join-Path $env:LOCALAPPDATA 'RS Nextward\ARS Distributor')) {throw 'Default installed state required.'}
 foreach ($path in @($InstalledProject,$Candidate,$State)) {Assert-ArsPlainPath $path}
 $mutex=New-Object System.Threading.Mutex($false,'Local\ARSDistributorPOSLauncher')
 $owned=$false
 try {
  try {$owned=$mutex.WaitOne(0)} catch [System.Threading.AbandonedMutexException] {$owned=$true;throw 'Interrupted maintenance requires review.'}
  if (-not $owned) {throw 'Another maintenance operation is active.'}
  $prior=Get-ArsRecoveryBootstrapReview $InstalledProject $State
  $priorJson=$prior|ConvertTo-Json -Depth 5 -Compress
  $installed=(Get-Content -LiteralPath (Join-Path $InstalledProject 'package.json') -Raw|ConvertFrom-Json).version
  $trust=Join-Path $State 'release-signing-public.pem'
  Assert-ArsPlainPath $trust
  $trustDigest=(Get-FileHash -LiteralPath $trust -Algorithm SHA256).Hash
  Invoke-ArsPublisherSnapshot $Candidate $trust {
   param($clean,$record,$work)
   if ($record.version -cnotmatch '^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$' -or [version]$record.version -le [version]$installed) {throw 'Newer signed recovery source required.'}
   $names=@('expand-windows-release.ps1','windows-prepared-fingerprint.ps1','windows-publisher-source.ps1','run-windows-trusted-incident-restore.ps1','windows-detached-signature.ps1','verify-windows-signature.mjs','windows-setup-destination.ps1')
   $source=Join-Path $clean 'scripts'
   $hashes=[ordered]@{}
   foreach ($name in $names) {
    $path=Join-Path $source $name
    Assert-ArsPlainPath $path
    $item=Get-Item -LiteralPath $path -Force
    if ($item.PSIsContainer -or $item.Length -lt 1 -or $item.Length -gt 1048576) {throw 'Invalid signed replacement bootstrap file.'}
    $hashes[$name]=(Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant()
   }
   $receipt=[ordered]@{schema=1;kind='windows-recovery-bootstrap-staged';version=$record.version;archiveDigest=$record.sha256;trustDigest=$trustDigest.ToLowerInvariant();priorGeneration=$prior.generation;priorFiles=$prior.files;files=$hashes;existingToolsRetained=$true;migrationAllowed=$false;activationAllowed=$false}
   $json=$receipt|ConvertTo-Json -Depth 5 -Compress
   $root=Join-Path $State 'recovery-bootstrap-candidates'
   if (-not (Test-Path -LiteralPath $root)) {[void][IO.Directory]::CreateDirectory($root)}
   Assert-ArsPlainPath $root
   if (-not (Test-Path -LiteralPath $root -PathType Container)) {throw 'Invalid recovery candidate directory.'}
   $target=Join-Path $root ($record.version+'-'+$record.sha256)
   function Assert-StagedBootstrap([string]$Folder) {
    Assert-ArsPlainPath $Folder
    if (@(Get-ChildItem -LiteralPath $Folder -Force).Count -ne ($names.Count+1)) {throw 'Unexpected staged bootstrap inventory.'}
    foreach ($name in $names) {
     $file=Join-Path $Folder $name
     Assert-ArsPlainPath $file
     if (-not (Test-Path -LiteralPath $file -PathType Leaf) -or (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ine $hashes[$name]) {throw 'Staged bootstrap mismatch.'}
    }
    $receiptPath=Join-Path $Folder 'receipt.json'
    Assert-ArsPlainPath $receiptPath
    if ((Get-Item -LiteralPath $receiptPath).Length -gt 65536 -or (Get-Content -LiteralPath $receiptPath -Raw) -cne $json) {throw 'Staged bootstrap receipt mismatch.'}
   }
   if (Test-Path -LiteralPath $target) {
    Assert-StagedBootstrap $target
   } else {
    # An interrupted copy never occupies the final name and never changes update-tools.
    $pending=Join-Path $root ('.pending-'+[guid]::NewGuid().ToString('N'))
    [void][IO.Directory]::CreateDirectory($pending)
    foreach ($name in $names) {[IO.File]::Copy((Join-Path $source $name),(Join-Path $pending $name),$false)}
    $stream=[IO.File]::Open((Join-Path $pending 'receipt.json'),'CreateNew','Write','None')
    try {$bytes=[Text.Encoding]::UTF8.GetBytes($json);$stream.Write($bytes,0,$bytes.Length);$stream.Flush($true)} finally {$stream.Dispose()}
    Assert-StagedBootstrap $pending
    if ((Get-FileHash -LiteralPath $trust -Algorithm SHA256).Hash -cne $trustDigest -or ((Get-ArsRecoveryBootstrapReview $InstalledProject $State)|ConvertTo-Json -Depth 5 -Compress) -cne $priorJson) {throw 'Existing bootstrap or trust changed.'}
    [IO.Directory]::Move($pending,$target)
    Assert-StagedBootstrap $target
   }
   if ((Get-FileHash -LiteralPath $trust -Algorithm SHA256).Hash -cne $trustDigest -or ((Get-ArsRecoveryBootstrapReview $InstalledProject $State)|ConvertTo-Json -Depth 5 -Compress) -cne $priorJson) {throw 'Existing bootstrap or trust changed.'}
   [pscustomobject]@{schema=1;kind='windows-recovery-bootstrap-staged';version=$record.version;archiveDigest=$record.sha256;existingToolsRetained=$true;candidateVerified=$true;migrationAllowed=$false;activationAllowed=$false}
  }
 } finally {
  if ($owned) {$mutex.ReleaseMutex()}
  $mutex.Dispose()
 }
}
