# Read-only release verification using the installed trust key and exact
# locally prepared build fingerprint. Never authorizes startup by itself.
function Get-ArsInstalledReleaseReview([string]$Project,[string]$Version,[string]$Role,[string]$State) {
 $ErrorActionPreference='Stop'
 . (Join-Path $PSScriptRoot 'windows-publisher-source.ps1')
 . (Join-Path $PSScriptRoot 'windows-prepared-fingerprint.ps1')
 . (Join-Path $PSScriptRoot 'windows-installation-identity.ps1')
 $Project=[IO.Path]::GetFullPath($Project)
 if ($Version -cnotmatch '^[0-9]+\.[0-9]+\.[0-9]+$' -or $Role -cnotin @('previous','candidate')) {throw 'Invalid release identity.'}
 foreach ($name in @('package.json','dist/server.cjs','dist/index.html')) {Assert-ArsPlainPath (Join-Path $Project $name)}
 if ((Get-Content -LiteralPath (Join-Path $Project 'package.json') -Raw|ConvertFrom-Json).version -cne $Version) {throw 'Release package version mismatch.'}
 $server=(Get-FileHash -LiteralPath (Join-Path $Project 'dist/server.cjs') -Algorithm SHA256).Hash.ToLowerInvariant()
 $managed=Join-Path (Join-Path $State 'prepared-releases') $Version
 if ($Role -ceq 'candidate' -or $Project -ieq $managed) {
  if ($Project -ine $managed) {throw 'Candidate outside managed prepared releases.'}
  # A signed source-only candidate is not sufficient for desktop reopening
  # or the next protected backup. All native components must be signed source
  # entries, and are independently checked against the publisher snapshot below.
  foreach ($name in @('installer-runtime/maintenance-supervisor.exe','installer-runtime/desktop-host/ARS-Distributors.exe','installer-runtime/desktop-host/Microsoft.Web.WebView2.Core.dll','installer-runtime/desktop-host/Microsoft.Web.WebView2.WinForms.dll','installer-runtime/desktop-host/WebView2Loader.dll')) {
   $file=Join-Path $Project $name
   Assert-ArsPlainPath $file
   $item=Get-Item -LiteralPath $file -Force
   if ($item.PSIsContainer -or $item.Length -lt 2 -or $item.Length -gt 20MB) {throw 'Prepared Windows native component missing or invalid.'}
  }
  $fingerprint=Assert-ArsPreparedFingerprint $Project
  $trust=Join-Path $State 'release-signing-public.pem'
  # Review every signed source file, not only the recovery scripts.
  Invoke-ArsPublisherSnapshot $Project $trust {
   param($clean,$record,$work)
   if ($record.version -cne $Version) {throw 'Signed version mismatch.'}
   $sourceFiles=@(Get-ChildItem -LiteralPath $clean -Recurse -File -Force)
   $allowed=New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::OrdinalIgnoreCase)
   foreach ($file in $sourceFiles) {
    $rel=$file.FullName.Substring($clean.Length+1)
    $actual=Join-Path $Project $rel
    Assert-ArsPlainPath $actual
    if (-not $allowed.Add($rel) -or (Get-FileHash -LiteralPath $actual -Algorithm SHA256).Hash -cne (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash) {throw 'Signed source file differs.'}
   }
   $reserved=@('.ars-release.zip','.ars-release-manifest.json','.ars-release-manifest.sig','.ars-prepared-fingerprint.json')
   $queue=New-Object 'System.Collections.Generic.Queue[string]'
   $queue.Enqueue($Project)
   while ($queue.Count) {
    foreach ($item in Get-ChildItem -LiteralPath ($queue.Dequeue()) -Force) {
     if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {throw 'Linked prepared release entry.'}
     $rel=$item.FullName.Substring($Project.Length+1)
     if ($item.PSIsContainer) {
      if ($rel -cin @('dist','node_modules')) {continue}
      $queue.Enqueue($item.FullName)
     } elseif ($rel -cnotin $reserved -and -not $allowed.Contains($rel)) {throw 'Unexpected prepared source file.'}
    }
   }
   foreach ($name in @('.ars-release.zip','.ars-release-manifest.json','.ars-release-manifest.sig')) {
    if ((Get-FileHash -LiteralPath (Join-Path $Project $name)).Hash -cne (Get-FileHash -LiteralPath (Join-Path $work $name)).Hash) {throw 'Publisher evidence changed.'}
   }
   if ((Get-FileHash -LiteralPath $trust).Hash -cne (Get-FileHash -LiteralPath (Join-Path $work 'trust.pem')).Hash) {throw 'Publisher key changed.'}
  }
  if ((Assert-ArsPreparedFingerprint $Project).digest -cne $fingerprint.digest) {throw 'Prepared build changed.'}
  $digest=$fingerprint.digest
  $provenance='signed-source-and-local-build'
 } else {
  # Reuse only the full observation just compared to the retained identity.
  # Do not perform a second unbound scan and use its unchecked digest.
  $identity=Review-ArsInstallationIdentity $Project $State -IncludeVerifiedDigest
  if ($identity.installationIdentityMatched -ne $true -or $identity.applicationTreeDigest -cnotmatch '^[a-f0-9]{64}
  $provenance='retained-initial-installation'
 }
 if ((Get-FileHash -LiteralPath (Join-Path $Project 'dist/server.cjs') -Algorithm SHA256).Hash -ine $server) {throw 'Server executable changed.'}
 [ordered]@{schema=1;project=$Project;version=$Version;digest=$digest;serverDigest=$server;provenance=$provenance;activationAllowed=$false}
}

# A read-only preflight for a managed maintenance toolkit. The observation
# must be obtained from the operational release resolver, not a staged
# directory or version typed by an operator. This is NOT launch authority.
function Get-ArsMaintenanceToolkitReview($Observation,[string]$State) {
 $ErrorActionPreference='Stop'
 if ($Observation.schema -ne 1 -or $Observation.kind -cne 'maintenance-release-observation' -or
     $Observation.managed -isnot [bool] -or -not $Observation.managed -or
     $Observation.executionAllowed -isnot [bool] -or $Observation.executionAllowed -or
     $Observation.version -isnot [string] -or $Observation.version -cnotmatch '^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$' -or
     $Observation.digest -cnotmatch '^[a-f0-9]{64}$' -or $Observation.serverDigest -cnotmatch '^[a-f0-9]{64}$' -or
     $Observation.project -isnot [string] -or $Observation.runtime -isnot [string]) {throw 'Invalid maintenance release observation.'}
 if ($State -ine (Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'RS Nextward\ARS Distributor') -or
     $Observation.runtime -ine (Join-Path $State 'runtime') -or
     $Observation.project -ine (Join-Path (Join-Path $State 'prepared-releases') $Observation.version)) {throw 'Maintenance release is outside managed installation paths.'}
 $review=Get-ArsInstalledReleaseReview $Observation.project $Observation.version 'candidate' $State
 if ($review.schema -ne 1 -or $review.activationAllowed -isnot [bool] -or $review.activationAllowed -or
     $review.provenance -cne 'signed-source-and-local-build' -or $review.project -ine $Observation.project -or
     $review.version -cne $Observation.version -or $review.digest -cne $Observation.digest -or
     $review.serverDigest -cne $Observation.serverDigest) {throw 'Maintenance toolkit differs from authorized release.'}
 $entry=Join-Path $review.project 'scripts\windows-maintenance-center.ps1'
 Assert-ArsPlainPath $entry
 if (-not (Test-Path -LiteralPath $entry -PathType Leaf)) {throw 'Maintenance entry unavailable.'}
 [ordered]@{schema=1;kind='maintenance-toolkit-review';project=$review.project;version=$review.version;digest=$review.digest;serverDigest=$review.serverDigest;entry=$entry;publisherVerified=$true;executionAllowed=$false;activationAllowed=$false}
}
) {throw 'Original installation identity differs.'}
  $digest=$identity.applicationTreeDigest
  $provenance='retained-initial-installation'
 }
 if ((Get-FileHash -LiteralPath (Join-Path $Project 'dist/server.cjs') -Algorithm SHA256).Hash -ine $server) {throw 'Server executable changed.'}
 [ordered]@{schema=1;project=$Project;version=$Version;digest=$digest;serverDigest=$server;provenance=$provenance;activationAllowed=$false}
}

# A read-only preflight for a managed maintenance toolkit. The observation
# must be obtained from the operational release resolver, not a staged
# directory or version typed by an operator. This is NOT launch authority.
function Get-ArsMaintenanceToolkitReview($Observation,[string]$State) {
 $ErrorActionPreference='Stop'
 if ($Observation.schema -ne 1 -or $Observation.kind -cne 'maintenance-release-observation' -or
     $Observation.managed -isnot [bool] -or -not $Observation.managed -or
     $Observation.executionAllowed -isnot [bool] -or $Observation.executionAllowed -or
     $Observation.version -isnot [string] -or $Observation.version -cnotmatch '^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$' -or
     $Observation.digest -cnotmatch '^[a-f0-9]{64}$' -or $Observation.serverDigest -cnotmatch '^[a-f0-9]{64}$' -or
     $Observation.project -isnot [string] -or $Observation.runtime -isnot [string]) {throw 'Invalid maintenance release observation.'}
 if ($State -ine (Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'RS Nextward\ARS Distributor') -or
     $Observation.runtime -ine (Join-Path $State 'runtime') -or
     $Observation.project -ine (Join-Path (Join-Path $State 'prepared-releases') $Observation.version)) {throw 'Maintenance release is outside managed installation paths.'}
 $review=Get-ArsInstalledReleaseReview $Observation.project $Observation.version 'candidate' $State
 if ($review.schema -ne 1 -or $review.activationAllowed -isnot [bool] -or $review.activationAllowed -or
     $review.provenance -cne 'signed-source-and-local-build' -or $review.project -ine $Observation.project -or
     $review.version -cne $Observation.version -or $review.digest -cne $Observation.digest -or
     $review.serverDigest -cne $Observation.serverDigest) {throw 'Maintenance toolkit differs from authorized release.'}
 $entry=Join-Path $review.project 'scripts\windows-maintenance-center.ps1'
 Assert-ArsPlainPath $entry
 if (-not (Test-Path -LiteralPath $entry -PathType Leaf)) {throw 'Maintenance entry unavailable.'}
 [ordered]@{schema=1;kind='maintenance-toolkit-review';project=$review.project;version=$review.version;digest=$review.digest;serverDigest=$review.serverDigest;entry=$entry;publisherVerified=$true;executionAllowed=$false;activationAllowed=$false}
}
