# Private synchronous Windows native lifecycle host. The SAME owning
# PowerShell thread holds the existing launcher mutex for every command.
# Never selects releases, restores a database or removes maintenance markers.
param([Parameter(Mandatory=$true)][string]$SessionToken,[switch]$MigrationReviewOnly,[string]$RegisteredOriginalProject,[string]$MigrationToolkitDigest)
$ErrorActionPreference='Stop'
if ($SessionToken -cnotmatch '^[a-f0-9]{64}$' -or -not [Console]::IsInputRedirected -or -not [Console]::IsOutputRedirected) {throw 'Private native lifecycle channel required.'}
$toolkitScripts=$PSScriptRoot
$toolkitProject=Split-Path -Parent $toolkitScripts
$lifecycleScripts=$toolkitScripts
$toolProject=$toolkitProject
if ($MigrationReviewOnly) {
 if ($RegisteredOriginalProject -notmatch '^[A-Za-z]:\\' -or [IO.Path]::GetFullPath($RegisteredOriginalProject) -ine $RegisteredOriginalProject -or $MigrationToolkitDigest -cnotmatch '^[a-f0-9]{64}
$state=Join-Path $env:LOCALAPPDATA 'RS Nextward\ARS Distributor'
$control=Join-Path $state 'desktop-control'
$mutex=New-Object System.Threading.Mutex($false,'Local\ARSDistributorPOSLauncher')
$owned=$false
function Read-NativeRecord([string]$file) {
  Assert-ArsAdapterPlainPath $file
  $item=Get-Item -LiteralPath $file -Force
  if ($item.PSIsContainer -or $item.Length -lt 1 -or $item.Length -gt 65536) {throw 'Invalid native lifecycle record.'}
  Get-Content -LiteralPath $file -Raw | ConvertFrom-Json
}
function Send-NativeResult($id,$value) {
  [Console]::WriteLine(([ordered]@{schema=1;token=$SessionToken;id=$id;result=$value}|ConvertTo-Json -Compress -Depth 5))
}
function Assert-NativeStopped {
  if (Test-Path -LiteralPath (Join-Path $control 'instance.json')) {throw 'Managed instance evidence remains.'}
  if (@(Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue).Count) {throw 'POS port still listening.'}
  $holdPath=Join-Path $control 'maintenance.json'
  $donePath=Join-Path $control 'maintenance-shutdown.json'
  # During terminal marker closure the original proof may have been archived.
  # The shared closure checks the exact archived bytes separately.
  if ((Test-Path -LiteralPath $holdPath) -and (Test-Path -LiteralPath $donePath)) {
    $hold=Read-NativeRecord $holdPath
    $binding=Get-ArsInstalledLifecycleBinding $hold.project $control
    $null=Assert-ArsInstalledLifecycleStopped $binding
  }
  $true
}
function Assert-NativeIncidentStopped($request) {
  if ($request.incidentDigest -cnotmatch '^[a-f0-9]{64}$' -or $request.pid -isnot [long] -and $request.pid -isnot [int] -or $request.pid -lt 1 -or $request.pid -gt [int]::MaxValue) {throw 'Invalid incident identity.'}
  . (Join-Path $lifecycleScripts 'windows-fresh-permanent-runtime.ps1')
  $runtime=Get-ArsRegisteredPermanentRuntime $toolProject $state
  $marker=Join-Path $runtime '.ars-writer-loss.json'
  $drainPath=Join-Path $runtime '.ars-writer-drain.json'
  if (-not (Test-Path -LiteralPath $marker) -or -not (Test-Path -LiteralPath $drainPath)) {
    $hold=Read-NativeRecord (Join-Path $runtime '.ars-writer-recovery-pending.json')
    if ($hold.kind -cne 'writer-loss-closure-pending' -or $hold.incidentDigest -cne $request.incidentDigest -or $hold.startupAllowed -ne $false -or $hold.recoveryAllowed -ne $false) {throw 'Bound closure hold required.'}
    $folder=Join-Path (Join-Path $runtime 'writer-loss-closed') $request.incidentDigest
    $decision=Read-NativeRecord (Join-Path $folder 'closure-decision.json')
    if ($decision.kind -cne 'writer-loss-closure-decision' -or $decision.binding.incidentDigest -cne $request.incidentDigest -or $decision.operationalReady -ne $false) {throw 'Bound closure decision required.'}
    foreach ($name in @('.ars-writer-loss.json','.ars-writer-drain.json')) {
      $copy=Join-Path $folder $name
      $null=Read-NativeRecord $copy
      $wanted=$decision.files.$name
      if ($wanted -cnotmatch '^[a-f0-9]{64}$' -or (Get-FileHash -LiteralPath $copy -Algorithm SHA256).Hash.ToLowerInvariant() -cne $wanted) {throw 'Archived process evidence differs.'}
      $live=Join-Path $runtime $name
      if ((Test-Path -LiteralPath $live) -and (Get-FileHash -LiteralPath $live -Algorithm SHA256).Hash.ToLowerInvariant() -cne $wanted) {throw 'Live process evidence differs.'}
    }
    $marker=Join-Path $folder '.ars-writer-loss.json'
    $drainPath=Join-Path $folder '.ars-writer-drain.json'
  }
  $incident=Read-NativeRecord $marker
  $drain=Read-NativeRecord $drainPath
  $instance=Read-NativeRecord (Join-Path $control 'instance.json')
  if ((Get-FileHash -LiteralPath $marker -Algorithm SHA256).Hash.ToLowerInvariant() -cne $request.incidentDigest -or $incident.schema -ne 1 -or $incident.reconciliationRequired -ne $true -or $incident.pid -ne $request.pid -or $drain.kind -cne 'incident-session-drained' -or $drain.incidentDigest -cne $request.incidentDigest -or $drain.pid -ne $request.pid -or $drain.poolDrained -ne $true -or $drain.writerSessionClosed -ne $true -or $drain.startupAllowed -ne $false -or $drain.recoveryAllowed -ne $false -or $instance.schema -ne 1 -or $instance.project -ine $toolProject -or $instance.pid -ne $request.pid) {throw 'Incident and managed process evidence mismatch.'}
  # Do not infer a normal shutdown, delete the instance record or kill a reused PID.
  if (Get-Process -Id ([int]$request.pid) -ErrorAction SilentlyContinue) {throw 'Original process identifier is still in use.'}
  if (@(Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue).Count) {throw 'POS listener remains.'}
  [ordered]@{stopped=$true;incidentDigest=$request.incidentDigest;pid=$request.pid;startupAllowed=$false;recoveryAllowed=$false}
}
function Assert-NativeHold($request) {
  if ($request.updateId -cnotmatch '^[a-f0-9]{32}$' -or $request.previous -cnotmatch '^[a-f0-9]{64}$' -or $request.candidate -cnotmatch '^[a-f0-9]{64}$' -or $request.previous -ceq $request.candidate) {throw 'Invalid native update binding.'}
  $hold=Read-NativeRecord (Join-Path $control 'installed-update-pending.json')
  if ($hold.schema -ne 1 -or $hold.kind -cne 'installed-update-pending' -or $hold.activationAllowed -isnot [bool] -or $hold.activationAllowed -or $hold.id -cne $request.updateId -or $hold.previous -cne $request.previous -or $hold.candidate -cne $request.candidate) {throw 'Bound durable update hold required.'}
}
function Get-NativeReady($request) {
  $receipt=Read-NativeRecord (Join-Path $control 'installed-operational-release.json')
  if ($receipt.kind -cne 'installed-cold-restart-authorization' -or $receipt.release.project -ine $request.project -or $receipt.release.version -cne $request.version -or $receipt.release.digest -cne $request.digest -or $receipt.release.serverDigest -cne $request.serverDigest) {throw 'Authorized release does not match restart request.'}
  Get-NativeReadyInstance $request
}
function Get-NativeReadyInstance($request) {
  $instancePath=Join-Path $control 'instance.json'
  $record=Read-NativeRecord $instancePath
  $hash=(Get-FileHash -LiteralPath $instancePath -Algorithm SHA256).Hash
  if ($record.schema -ne 1 -or $record.project -ine $request.project -or $record.pid -lt 1) {throw 'Unexpected managed instance.'}
  $process=Get-Process -Id ([int]$record.pid) -ErrorAction Stop
  $listeners=@(Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue)
  if ($process.ProcessName -ine 'node' -or $process.StartTime.ToUniversalTime().Ticks.ToString() -cne $record.startedUtc -or $listeners.Count -ne 1 -or $listeners[0].OwningProcess -ne $process.Id) {throw 'Managed process identity differs.'}
  & node (Join-Path $lifecycleScripts 'verify-installed-release-readiness.mjs') $request.version $process.Id 3000 --business *> $null
  if ($LASTEXITCODE -ne 0) {throw 'Selected POS readiness not verified.'}
  $process.Refresh()
  if ($process.HasExited -or (Get-FileHash -LiteralPath $instancePath -Algorithm SHA256).Hash -cne $hash -or (Get-FileHash -LiteralPath (Join-Path $request.project 'dist/server.cjs') -Algorithm SHA256).Hash -ine $request.serverDigest) {throw 'Selected instance changed during readiness verification.'}
  [ordered]@{verified=$true;pid=$process.Id;version=$request.version;digest=$request.digest}
}
try {
  try {$owned=$mutex.WaitOne(0)} catch [System.Threading.AbandonedMutexException] {$owned=$true;throw 'Abandoned native update requires authenticated recovery.'}
  if (-not $owned) {throw 'Another startup or maintenance operation is active.'}
  if ($MigrationReviewOnly) {
    # The caller must authenticate this worker before launch. Independently
    # recheck registration and original manifest here before loading original
    # lifecycle helpers or using any candidate executor.
    . (Join-Path $toolkitScripts 'windows-installation-identity.ps1')
    . (Join-Path $toolkitScripts 'windows-fresh-permanent-runtime.ps1')
    $null=Get-ArsRegisteredPermanentRuntime $toolProject $state
    $identity=Review-ArsInstallationIdentity $toolProject $state
    if ($identity.installationIdentityMatched -ne $true) {throw 'Original installation identity differs.'}
    $trust=Join-Path $state 'release-signing-public.pem'
    $originalTrust=Join-Path $toolProject 'release-trust\release-signing-public.pem'
    foreach ($path in @($trust,$originalTrust)) {Assert-ArsPlainPath $path}
    if ((Get-FileHash -LiteralPath $trust).Hash -cne (Get-FileHash -LiteralPath $originalTrust).Hash) {throw 'Original publisher trust differs.'}
    $pem=Get-Content -LiteralPath $trust -Raw
    if ($pem -notmatch '\A-----BEGIN PUBLIC KEY-----\r?\n([A-Za-z0-9+/=\r\n]+)-----END PUBLIC KEY-----\s*\z') {throw 'Publisher key invalid.'}
    $sha=[Security.Cryptography.SHA256]::Create()
    try {$pin=[BitConverter]::ToString($sha.ComputeHash([Convert]::FromBase64String($Matches[1]))).Replace('-','').ToLowerInvariant()} finally {$sha.Dispose()}
    if ($pin -cne '5585a52128cf936b283116885a9c6f47555827ea1f092e9e82651ef77a0a9fb6') {throw 'Publisher pin mismatch.'}
    $version=Split-Path -Leaf $toolkitProject
    if ($version -cnotmatch '^1\.0\.(1[5-9]|[2-9][0-9]|[1-9][0-9]{2,8})
  $last=0
  while ($null -ne ($line=[Console]::ReadLine())) {
    if ($line.Length -gt 65536) {throw 'Native request exceeds limit.'}
    $request=$line|ConvertFrom-Json
    if ($request.schema -ne 1 -or $request.token -cne $SessionToken -or $request.id -ne ($last+1)) {throw 'Invalid private native request.'}
    $last=$request.id
    if ($MigrationReviewOnly -and $request.action -cnotin @('assert-mutex','assert-service','database-identity','release-review','compatibility-images')) {throw 'Migration worker is restricted to review and existing image verification.'}
    switch -CaseSensitive ($request.action) {
      'assert-mutex' {$result=[ordered]@{locked=$true}}
      'assert-stopped' {$result=[ordered]@{stopped=(Assert-NativeStopped)}}
      'assert-incident-stopped' {$result=Assert-NativeIncidentStopped $request}
      'assert-service' {
        foreach ($file in @('start-local.ps1','resolve-installed-operational-release.mjs')) {Assert-ArsAdapterPlainPath (Join-Path $lifecycleScripts $file)}
        $source=Get-Content -LiteralPath (Join-Path $lifecycleScripts 'start-local.ps1') -Raw
        foreach ($marker in @('installed-update-pending.json','installed-selected-release.json','resolve-installed-operational-release.mjs')) {
          if (-not $source.Contains($marker)) {throw 'Stable launcher upgrade required.'}
        }
        $result=[ordered]@{verified=$true}
      }
      'compatibility-images' {
        if ($request.prepare -isnot [bool]) {throw 'Explicit preparation mode required.'}
        if ($MigrationReviewOnly) {
          if ($request.prepare -or $request.previous.project -ine $toolProject -or $request.previous.version -cne '1.0.12' -or $request.candidate.project -ine $toolkitProject -or $request.candidate.digest -cne $MigrationToolkitDigest -or $request.candidate.version -cne $toolkit.version) {throw 'Only retained, exact migration compatibility images may be reviewed.'}
          $file=[IO.File]::Open($executor,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
          try {
            $sha=[Security.Cryptography.SHA256]::Create()
            try {$actual=[BitConverter]::ToString($sha.ComputeHash($file)).Replace('-','')} finally {$sha.Dispose()}
            if ($actual -cne $executorDigest) {throw 'Migration executor changed.'}
            . $executor
            $result=Get-ArsCompatibilityImages $request.previous $request.candidate $false $state
          } finally {$file.Dispose()}
        } else {
          . (Join-Path $lifecycleScripts 'windows-compatibility-images.ps1')
          $result=Get-ArsCompatibilityImages $request.previous $request.candidate $request.prepare $state
        }
      }
      'release-review' {
        . (Join-Path $lifecycleScripts 'windows-installed-release-review.ps1')
        $result=Get-ArsInstalledReleaseReview $request.project $request.version $request.role $state
      }
      'repair-plan-review' {
        if ($request.folder -isnot [string] -or $request.folder -cnotmatch '^repair-preparation-[a-f0-9]{32}$') {throw 'Managed repair folder required.'}
        $folder=Join-Path $state $request.folder
        Assert-ArsAdapterPlainPath $folder
        . (Join-Path $lifecycleScripts 'windows-repair-activation-plan.ps1')
        $binding=Get-ArsInstalledLifecycleBinding $toolProject $control
        $before=Assert-ArsPreActivationCancellation $binding
        $plan=Confirm-ArsRepairActivationPlan $toolProject $folder
        if ((Assert-ArsPreActivationCancellation $binding) -cne $before) {throw 'Shutdown evidence changed during repair review.'}
        $result=[ordered]@{plan=$plan;shutdownDigest=$before}
      }
      'repair-staged-review' {
        if ($request.folder -isnot [string] -or $request.folder -cnotmatch '^repair-preparation-[a-f0-9]{32}$' -or $request.recover -isnot [bool] ) {throw 'Explicit managed repair review required.'}
        $null=Assert-NativeStopped
        $folder=Join-Path $state $request.folder
        Assert-ArsAdapterPlainPath $folder
        . (Join-Path $lifecycleScripts 'windows-stage-repair-build.ps1')
        if ($request.recover) {$result=Confirm-ArsInterruptedRepairBuild $toolProject $folder}
        else {$result=Confirm-ArsStagedRepairBuild $toolProject $folder}
        $null=Assert-NativeStopped
        if ($result.plan.repairFolder -cne $request.folder -or $result.nativeStartupVerified -ne $false -or $result.activationAllowed -ne $false) {throw 'Unexpected staged repair result.'}
      }
      'database-identity' {
        $oldRuntime=$env:ARS_RUNTIME_ROOT
        try {
          $env:ARS_RUNTIME_ROOT=Join-Path $state 'runtime'
          $raw=@(& (Join-Path $lifecycleScripts 'preview-windows-docker-binding.ps1'))
          $result=($raw -join [Environment]::NewLine)|ConvertFrom-Json
          if ($result.databaseIdentityVerified -ne $true -or $result.activationAllowed -ne $false) {throw 'Database identity unavailable.'}
        } finally {$env:ARS_RUNTIME_ROOT=$oldRuntime}
      }
      'repair-runtime-identity' {
        if (Test-Path Env:ARS_RUNTIME_ROOT) {throw 'Unexpected repair runtime override.'}
        foreach ($name in @('installed-selected-release.json','installed-operational-release.json','installed-update-pending.json')) {
          if (Test-Path -LiteralPath (Join-Path $control $name)) {throw 'Managed release selection requires dedicated recovery.'}
        }
        if (@(Get-ChildItem -LiteralPath $state -Force | Where-Object {$_.Name -like '.fresh-runtime-*' -or $_.Name -like '.migration-runtime-*'}).Count) {throw 'Incomplete runtime registration.'}
        $registration=Join-Path $state 'runtime-registration.json'
        if (Test-Path -LiteralPath $registration) {
          . (Join-Path $lifecycleScripts 'windows-fresh-permanent-runtime.ps1')
          $runtime=Get-ArsRegisteredPermanentRuntime $toolProject $state
          $result=[ordered]@{schema=1;kind='windows-repair-runtime-observation';mode='permanent';runtime=$runtime;registrationDigest=(Get-FileHash -LiteralPath $registration -Algorithm SHA256).Hash.ToLowerInvariant();installationIdentityDigest=(Get-FileHash -LiteralPath (Join-Path $state 'installation-identity.json') -Algorithm SHA256).Hash.ToLowerInvariant();activationAllowed=$false}
        } else {
          if (Test-Path -LiteralPath (Join-Path $state 'runtime')) {throw 'Incomplete runtime registration.'}
          Assert-ArsAdapterPlainPath (Join-Path $toolProject '.env.local')
          $result=[ordered]@{schema=1;kind='windows-repair-runtime-observation';mode='legacy';runtime=$toolProject;activationAllowed=$false}
        }
      }
      'repair-database-identity' {
        if (Test-Path Env:ARS_RUNTIME_ROOT) {throw 'Unexpected repair runtime override.'}
        $raw=@(& (Join-Path $lifecycleScripts 'preview-windows-docker-binding.ps1'))
        $result=($raw -join [Environment]::NewLine)|ConvertFrom-Json
        if ($result.databaseIdentityVerified -ne $true -or $result.activationAllowed -ne $false) {throw 'Database identity unavailable.'}
      }
      'shutdown' {
        Assert-NativeHold $request
        $binding=New-ArsInstalledLifecycle $request.project $control $request.version
        if ($request.recover -eq $true) {
          $null=Assert-ArsInstalledLifecycleStopped $binding
        } else {
          if ($request.recover -ne $false) {throw 'Explicit shutdown mode required.'}
          # The existing DPAPI/named-pipe helper independently validates exact
          # process and port ownership and drains the running POS. It prompts
          # for operator consent; no forced termination or database shutdown.
          & (Join-Path $binding.project 'scripts/stop-local.ps1') -DesktopLaunch -Maintenance *> $null
          $null=Assert-ArsInstalledLifecycleStopped $binding
        }
        Assert-NativeHold $request
        $result=[ordered]@{stopped=(Assert-NativeStopped)}
      }
      'restart-incident' {
        if ($request.incidentDigest -cnotmatch '^[a-f0-9]{64}$' -or $request.authorizationDigest -cnotmatch '^[a-f0-9]{64}$' -or $request.digest -cnotmatch '^[a-f0-9]{64}$' -or $request.serverDigest -cnotmatch '^[a-f0-9]{64}$') {throw 'Invalid incident restart binding.'}
        . (Join-Path $lifecycleScripts 'windows-fresh-permanent-runtime.ps1')
        $runtime=Get-ArsRegisteredPermanentRuntime $request.project $state
        $folder=Join-Path (Join-Path $runtime 'writer-loss-closed') $request.incidentDigest
        $receiptPath=Join-Path $folder 'restart-authorization.json'
        $receipt=Read-NativeRecord $receiptPath
        if ((Get-FileHash -LiteralPath $receiptPath -Algorithm SHA256).Hash.ToLowerInvariant() -cne $request.authorizationDigest -or $receipt.kind -cne 'writer-loss-restart-authorization' -or $receipt.binding.incidentDigest -cne $request.incidentDigest -or $receipt.binding.releaseDigest -cne $request.digest -or $receipt.project -ine $request.project -or $receipt.version -cne $request.version -or $receipt.serverDigest -cne $request.serverDigest -or $receipt.operationalReady -ne $false -or $receipt.liveRestorePerformed -ne $false) {throw 'Incident restart authorization mismatch.'}
        $cold=Read-NativeRecord (Join-Path $runtime '.ars-writer-cold-start.json')
        if ($cold.kind -cne 'writer-loss-cold-start' -or $cold.incidentDigest -cne $request.incidentDigest -or $cold.authorizationDigest -cne $request.authorizationDigest -or $cold.releaseDigest -cne $request.digest -or $cold.businessTrafficAllowed -ne $false) {throw 'Cold-start authorization mismatch.'}
        foreach ($name in @('.ars-writer-loss.json','.ars-writer-drain.json','.ars-writer-drain-request.json','.ars-writer-recovery-pending.json','.ars-writer-restart-pending.json')) {if (Test-Path -LiteralPath (Join-Path $runtime $name)) {throw 'Recovery still blocked.'}}
        $instancePath=Join-Path $folder 'previous-instance.json'
        $null=Read-NativeRecord $instancePath
        if ($receipt.instanceDigest -cnotmatch '^[a-f0-9]{64}$' -or (Get-FileHash -LiteralPath $instancePath -Algorithm SHA256).Hash.ToLowerInvariant() -cne $receipt.instanceDigest) {throw 'Archived process evidence mismatch.'}
        if ((Get-FileHash -LiteralPath (Join-Path $request.project 'dist/server.cjs') -Algorithm SHA256).Hash.ToLowerInvariant() -cne $request.serverDigest) {throw 'Authorized executable changed.'}
        if ($request.observeOnly -eq $true) {
          if ($request.observeOnly -isnot [bool]) {throw 'Invalid observation mode.'}
          if ($null -ne $request.preparationDigest) {
            if ($request.preparationDigest -cnotmatch '^[a-f0-9]{64}$') {throw 'Invalid readiness preparation digest.'}
            $preparedPath=Join-Path $folder 'interrupted-restart-prepared.json'
            if ((Get-FileHash -LiteralPath $preparedPath -Algorithm SHA256).Hash.ToLowerInvariant() -cne $request.preparationDigest) {throw 'Readiness preparation changed.'}
            $initialized=Read-NativeRecord (Join-Path $folder 'interrupted-readiness-initialized.json')
            if ($initialized.kind -cne 'writer-loss-interrupted-readiness-initialized' -or $initialized.preparationDigest -cne $request.preparationDigest -or $initialized.businessTrafficAllowed -ne $false -or $initialized.schemaReplayAllowed -ne $false -or $initialized.releaseDigest -cne $request.digest -or $initialized.version -cne $request.version) {throw 'Readiness-only initialized process required.'}
          } else {
            $initialized=Read-NativeRecord (Join-Path $folder 'cold-start-initialized.json')
            if ($initialized.kind -cne 'writer-loss-cold-start-initialized' -or $initialized.businessTrafficAllowed -ne $false) {throw 'Initialized process required.'}
          }
        } else {
          $null=Assert-NativeStopped
          if ($null -ne $request.preparationDigest) {
            if ($request.preparationDigest -cnotmatch '^[a-f0-9]{64}$') {throw 'Invalid readiness preparation digest.'}
            & (Join-Path $lifecycleScripts 'start-local.ps1') -DesktopLaunch -RecoveryAuthorizationDigest $request.authorizationDigest -InterruptedReadinessPreparationDigest $request.preparationDigest *> $null
          } else {
            foreach ($name in @('cold-start-attempt.json','cold-start-initialized.json','restart-result.json')) {if (Test-Path -LiteralPath (Join-Path $folder $name)) {throw 'Interrupted startup requires review.'}}
            & (Join-Path $lifecycleScripts 'start-local.ps1') -DesktopLaunch -RecoveryAuthorizationDigest $request.authorizationDigest *> $null
          }
        }
        $currentInstancePath=Join-Path $control 'instance.json'
        $currentInstanceDigest=(Get-FileHash -LiteralPath $currentInstancePath -Algorithm SHA256).Hash.ToLowerInvariant()
        $record=Read-NativeRecord $currentInstancePath
        $process=Get-Process -Id ([int]$record.pid) -ErrorAction Stop
        $listeners=@(Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue)
        if ($record.project -ine $request.project -or $record.pid -eq $receipt.previousPid -or $process.ProcessName -ine 'node' -or $process.StartTime.ToUniversalTime().Ticks.ToString() -cne $record.startedUtc -or $listeners.Count -ne 1 -or $listeners[0].OwningProcess -ne $process.Id) {throw 'Restart process identity mismatch.'}
        & node (Join-Path $lifecycleScripts 'verify-installed-release-readiness.mjs') $request.version $process.Id *> $null
        if ($LASTEXITCODE -ne 0 -or $process.HasExited -or ($request.observeOnly -eq $true -and $initialized.processId -ne $process.Id)) {throw 'Incident restart readiness not verified.'}
        if ($request.observeOnly -eq $true -and $null -ne $request.preparationDigest) {
          $process.Refresh()
          if ($process.HasExited -or $listeners[0].LocalAddress -cne '127.0.0.1' -or $process.StartTime.ToUniversalTime().Ticks.ToString() -cne $record.startedUtc -or (Get-FileHash -LiteralPath $currentInstancePath -Algorithm SHA256).Hash.ToLowerInvariant() -cne $currentInstanceDigest) {throw 'Readiness-only listener or process changed.'}
          $result=[ordered]@{verified=$true;pid=$process.Id;version=$request.version;digest=$request.digest;readinessOnly=$true;instanceDigest=$currentInstanceDigest;startedUtc=$record.startedUtc}
        } else {$result=[ordered]@{verified=$true;pid=$process.Id;version=$request.version;digest=$request.digest}}
      }
      'restart' {
        if ($request.digest -cnotmatch '^[a-f0-9]{64}$' -or $request.serverDigest -cnotmatch '^[a-f0-9]{64}$') {throw 'Invalid selected release.'}
        $null=New-ArsInstalledLifecycle $request.project $control $request.version
        $receipt=Read-NativeRecord (Join-Path $control 'installed-operational-release.json')
        if ($receipt.release.digest -cne $request.digest -or $receipt.release.project -ine $request.project -or $receipt.release.serverDigest -cne $request.serverDigest -or $receipt.release.version -cne $request.version) {throw 'Restart receipt mismatch.'}
        # Re-enter the existing mutex on this SAME thread. The ordinary
        # launcher checks retained markers, pointer and permanent runtime.
        # A recovered already-running instance must pass exact verification.
        if (-not (Test-Path -LiteralPath (Join-Path $control 'instance.json'))) {
          $null=Assert-NativeStopped
          & (Join-Path $lifecycleScripts 'start-local.ps1') -DesktopLaunch *> $null
        }
        $result=Get-NativeReady $request
      }
      'restart-cloud' {
        if ($request.digest -cnotmatch '^[a-f0-9]{64}$' -or $request.serverDigest -cnotmatch '^[a-f0-9]{64}$' -or $request.authorizationDigest -cnotmatch '^[a-f0-9]{64}$') {throw 'Invalid cloud restart identity.'}
        $null=New-ArsInstalledLifecycle $request.project $control $request.version
        $receipt=Read-NativeRecord (Join-Path $control 'cloud-operational-restart.json')
        if ($receipt.schema -ne 1 -or $receipt.kind -cne 'windows-cloud-operational-restart' -or $receipt.project -ine $request.project -or $receipt.version -cne $request.version -or $receipt.serverDigest -cne $request.serverDigest -or $receipt.authorizationDigest -cne $request.authorizationDigest -or $receipt.operationalReady -isnot [bool] -or $receipt.operationalReady) {throw 'Cloud restart receipt mismatch.'}
        foreach ($name in @('cloud-recovery-pending.json','maintenance.json','maintenance-shutdown.json','installed-update-pending.json')) {
          if (Test-Path -LiteralPath (Join-Path $control $name)) {throw 'Recovery closure incomplete.'}
        }
        $resolved=@(& node (Join-Path $lifecycleScripts 'resolve-installed-operational-release.mjs'))
        if ($LASTEXITCODE -ne 0) {throw 'Cloud release authorization could not be verified.'}
        $selected=($resolved -join "`n") | ConvertFrom-Json
        if ($selected.managed -ne $true -or $selected.project -ine $request.project -or $selected.version -cne $request.version -or $selected.serverDigest -cne $request.serverDigest) {throw 'Cloud selected release differs.'}
        if (-not (Test-Path -LiteralPath (Join-Path $control 'instance.json'))) {
          $null=Assert-NativeStopped
          & (Join-Path $lifecycleScripts 'start-local.ps1') -DesktopLaunch *> $null
        }
        $result=Get-NativeReadyInstance $request
      }
      default {throw 'Unknown native lifecycle operation.'}
    }
    Send-NativeResult $last $result
  }
} catch {
  [Console]::Error.WriteLine('Windows native lifecycle operation blocked. Retained maintenance evidence was not cleared by this host.')
  exit 1
} finally {
  if ($owned) {$mutex.ReleaseMutex()}
  $mutex.Dispose()
}
) {throw 'Bound migration toolkit review required.'}
 $toolProject=$RegisteredOriginalProject
 $lifecycleScripts=Join-Path $toolProject 'scripts'
} elseif ($RegisteredOriginalProject -or $MigrationToolkitDigest) {throw 'Unexpected migration toolkit parameters.'}
$state=Join-Path $env:LOCALAPPDATA 'RS Nextward\ARS Distributor'
$control=Join-Path $state 'desktop-control'
. (Join-Path $lifecycleScripts 'windows-installed-lifecycle.ps1')
. (Join-Path $lifecycleScripts 'windows-runtime-paths.ps1')
Assert-ArsAdapterPlainPath $toolProject
Assert-ArsAdapterPlainPath $control
$mutex=New-Object System.Threading.Mutex($false,'Local\ARSDistributorPOSLauncher')
$owned=$false
function Read-NativeRecord([string]$file) {
  Assert-ArsAdapterPlainPath $file
  $item=Get-Item -LiteralPath $file -Force
  if ($item.PSIsContainer -or $item.Length -lt 1 -or $item.Length -gt 65536) {throw 'Invalid native lifecycle record.'}
  Get-Content -LiteralPath $file -Raw | ConvertFrom-Json
}
function Send-NativeResult($id,$value) {
  [Console]::WriteLine(([ordered]@{schema=1;token=$SessionToken;id=$id;result=$value}|ConvertTo-Json -Compress -Depth 5))
}
function Assert-NativeStopped {
  if (Test-Path -LiteralPath (Join-Path $control 'instance.json')) {throw 'Managed instance evidence remains.'}
  if (@(Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue).Count) {throw 'POS port still listening.'}
  $holdPath=Join-Path $control 'maintenance.json'
  $donePath=Join-Path $control 'maintenance-shutdown.json'
  # During terminal marker closure the original proof may have been archived.
  # The shared closure checks the exact archived bytes separately.
  if ((Test-Path -LiteralPath $holdPath) -and (Test-Path -LiteralPath $donePath)) {
    $hold=Read-NativeRecord $holdPath
    $binding=Get-ArsInstalledLifecycleBinding $hold.project $control
    $null=Assert-ArsInstalledLifecycleStopped $binding
  }
  $true
}
function Assert-NativeIncidentStopped($request) {
  if ($request.incidentDigest -cnotmatch '^[a-f0-9]{64}$' -or $request.pid -isnot [long] -and $request.pid -isnot [int] -or $request.pid -lt 1 -or $request.pid -gt [int]::MaxValue) {throw 'Invalid incident identity.'}
  . (Join-Path $lifecycleScripts 'windows-fresh-permanent-runtime.ps1')
  $runtime=Get-ArsRegisteredPermanentRuntime $toolProject $state
  $marker=Join-Path $runtime '.ars-writer-loss.json'
  $drainPath=Join-Path $runtime '.ars-writer-drain.json'
  if (-not (Test-Path -LiteralPath $marker) -or -not (Test-Path -LiteralPath $drainPath)) {
    $hold=Read-NativeRecord (Join-Path $runtime '.ars-writer-recovery-pending.json')
    if ($hold.kind -cne 'writer-loss-closure-pending' -or $hold.incidentDigest -cne $request.incidentDigest -or $hold.startupAllowed -ne $false -or $hold.recoveryAllowed -ne $false) {throw 'Bound closure hold required.'}
    $folder=Join-Path (Join-Path $runtime 'writer-loss-closed') $request.incidentDigest
    $decision=Read-NativeRecord (Join-Path $folder 'closure-decision.json')
    if ($decision.kind -cne 'writer-loss-closure-decision' -or $decision.binding.incidentDigest -cne $request.incidentDigest -or $decision.operationalReady -ne $false) {throw 'Bound closure decision required.'}
    foreach ($name in @('.ars-writer-loss.json','.ars-writer-drain.json')) {
      $copy=Join-Path $folder $name
      $null=Read-NativeRecord $copy
      $wanted=$decision.files.$name
      if ($wanted -cnotmatch '^[a-f0-9]{64}$' -or (Get-FileHash -LiteralPath $copy -Algorithm SHA256).Hash.ToLowerInvariant() -cne $wanted) {throw 'Archived process evidence differs.'}
      $live=Join-Path $runtime $name
      if ((Test-Path -LiteralPath $live) -and (Get-FileHash -LiteralPath $live -Algorithm SHA256).Hash.ToLowerInvariant() -cne $wanted) {throw 'Live process evidence differs.'}
    }
    $marker=Join-Path $folder '.ars-writer-loss.json'
    $drainPath=Join-Path $folder '.ars-writer-drain.json'
  }
  $incident=Read-NativeRecord $marker
  $drain=Read-NativeRecord $drainPath
  $instance=Read-NativeRecord (Join-Path $control 'instance.json')
  if ((Get-FileHash -LiteralPath $marker -Algorithm SHA256).Hash.ToLowerInvariant() -cne $request.incidentDigest -or $incident.schema -ne 1 -or $incident.reconciliationRequired -ne $true -or $incident.pid -ne $request.pid -or $drain.kind -cne 'incident-session-drained' -or $drain.incidentDigest -cne $request.incidentDigest -or $drain.pid -ne $request.pid -or $drain.poolDrained -ne $true -or $drain.writerSessionClosed -ne $true -or $drain.startupAllowed -ne $false -or $drain.recoveryAllowed -ne $false -or $instance.schema -ne 1 -or $instance.project -ine $toolProject -or $instance.pid -ne $request.pid) {throw 'Incident and managed process evidence mismatch.'}
  # Do not infer a normal shutdown, delete the instance record or kill a reused PID.
  if (Get-Process -Id ([int]$request.pid) -ErrorAction SilentlyContinue) {throw 'Original process identifier is still in use.'}
  if (@(Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue).Count) {throw 'POS listener remains.'}
  [ordered]@{stopped=$true;incidentDigest=$request.incidentDigest;pid=$request.pid;startupAllowed=$false;recoveryAllowed=$false}
}
function Assert-NativeHold($request) {
  if ($request.updateId -cnotmatch '^[a-f0-9]{32}$' -or $request.previous -cnotmatch '^[a-f0-9]{64}$' -or $request.candidate -cnotmatch '^[a-f0-9]{64}$' -or $request.previous -ceq $request.candidate) {throw 'Invalid native update binding.'}
  $hold=Read-NativeRecord (Join-Path $control 'installed-update-pending.json')
  if ($hold.schema -ne 1 -or $hold.kind -cne 'installed-update-pending' -or $hold.activationAllowed -isnot [bool] -or $hold.activationAllowed -or $hold.id -cne $request.updateId -or $hold.previous -cne $request.previous -or $hold.candidate -cne $request.candidate) {throw 'Bound durable update hold required.'}
}
function Get-NativeReady($request) {
  $receipt=Read-NativeRecord (Join-Path $control 'installed-operational-release.json')
  if ($receipt.kind -cne 'installed-cold-restart-authorization' -or $receipt.release.project -ine $request.project -or $receipt.release.version -cne $request.version -or $receipt.release.digest -cne $request.digest -or $receipt.release.serverDigest -cne $request.serverDigest) {throw 'Authorized release does not match restart request.'}
  Get-NativeReadyInstance $request
}
function Get-NativeReadyInstance($request) {
  $instancePath=Join-Path $control 'instance.json'
  $record=Read-NativeRecord $instancePath
  $hash=(Get-FileHash -LiteralPath $instancePath -Algorithm SHA256).Hash
  if ($record.schema -ne 1 -or $record.project -ine $request.project -or $record.pid -lt 1) {throw 'Unexpected managed instance.'}
  $process=Get-Process -Id ([int]$record.pid) -ErrorAction Stop
  $listeners=@(Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue)
  if ($process.ProcessName -ine 'node' -or $process.StartTime.ToUniversalTime().Ticks.ToString() -cne $record.startedUtc -or $listeners.Count -ne 1 -or $listeners[0].OwningProcess -ne $process.Id) {throw 'Managed process identity differs.'}
  & node (Join-Path $lifecycleScripts 'verify-installed-release-readiness.mjs') $request.version $process.Id 3000 --business *> $null
  if ($LASTEXITCODE -ne 0) {throw 'Selected POS readiness not verified.'}
  $process.Refresh()
  if ($process.HasExited -or (Get-FileHash -LiteralPath $instancePath -Algorithm SHA256).Hash -cne $hash -or (Get-FileHash -LiteralPath (Join-Path $request.project 'dist/server.cjs') -Algorithm SHA256).Hash -ine $request.serverDigest) {throw 'Selected instance changed during readiness verification.'}
  [ordered]@{verified=$true;pid=$process.Id;version=$request.version;digest=$request.digest}
}
try {
  try {$owned=$mutex.WaitOne(0)} catch [System.Threading.AbandonedMutexException] {$owned=$true;throw 'Abandoned native update requires authenticated recovery.'}
  if (-not $owned) {throw 'Another startup or maintenance operation is active.'}
  Send-NativeResult 0 ([ordered]@{locked=$true})
  $last=0
  while ($null -ne ($line=[Console]::ReadLine())) {
    if ($line.Length -gt 65536) {throw 'Native request exceeds limit.'}
    $request=$line|ConvertFrom-Json
    if ($request.schema -ne 1 -or $request.token -cne $SessionToken -or $request.id -ne ($last+1)) {throw 'Invalid private native request.'}
    $last=$request.id
    switch -CaseSensitive ($request.action) {
      'assert-mutex' {$result=[ordered]@{locked=$true}}
      'assert-stopped' {$result=[ordered]@{stopped=(Assert-NativeStopped)}}
      'assert-incident-stopped' {$result=Assert-NativeIncidentStopped $request}
      'assert-service' {
        foreach ($file in @('start-local.ps1','resolve-installed-operational-release.mjs')) {Assert-ArsAdapterPlainPath (Join-Path $lifecycleScripts $file)}
        $source=Get-Content -LiteralPath (Join-Path $lifecycleScripts 'start-local.ps1') -Raw
        foreach ($marker in @('installed-update-pending.json','installed-selected-release.json','resolve-installed-operational-release.mjs')) {
          if (-not $source.Contains($marker)) {throw 'Stable launcher upgrade required.'}
        }
        $result=[ordered]@{verified=$true}
      }
      'compatibility-images' {
        if ($request.prepare -isnot [bool]) {throw 'Explicit preparation mode required.'}
        . (Join-Path $lifecycleScripts 'windows-compatibility-images.ps1')
        $result=Get-ArsCompatibilityImages $request.previous $request.candidate $request.prepare $state
      }
      'release-review' {
        . (Join-Path $lifecycleScripts 'windows-installed-release-review.ps1')
        $result=Get-ArsInstalledReleaseReview $request.project $request.version $request.role $state
      }
      'repair-plan-review' {
        if ($request.folder -isnot [string] -or $request.folder -cnotmatch '^repair-preparation-[a-f0-9]{32}$') {throw 'Managed repair folder required.'}
        $folder=Join-Path $state $request.folder
        Assert-ArsAdapterPlainPath $folder
        . (Join-Path $lifecycleScripts 'windows-repair-activation-plan.ps1')
        $binding=Get-ArsInstalledLifecycleBinding $toolProject $control
        $before=Assert-ArsPreActivationCancellation $binding
        $plan=Confirm-ArsRepairActivationPlan $toolProject $folder
        if ((Assert-ArsPreActivationCancellation $binding) -cne $before) {throw 'Shutdown evidence changed during repair review.'}
        $result=[ordered]@{plan=$plan;shutdownDigest=$before}
      }
      'repair-staged-review' {
        if ($request.folder -isnot [string] -or $request.folder -cnotmatch '^repair-preparation-[a-f0-9]{32}$' -or $request.recover -isnot [bool] ) {throw 'Explicit managed repair review required.'}
        $null=Assert-NativeStopped
        $folder=Join-Path $state $request.folder
        Assert-ArsAdapterPlainPath $folder
        . (Join-Path $lifecycleScripts 'windows-stage-repair-build.ps1')
        if ($request.recover) {$result=Confirm-ArsInterruptedRepairBuild $toolProject $folder}
        else {$result=Confirm-ArsStagedRepairBuild $toolProject $folder}
        $null=Assert-NativeStopped
        if ($result.plan.repairFolder -cne $request.folder -or $result.nativeStartupVerified -ne $false -or $result.activationAllowed -ne $false) {throw 'Unexpected staged repair result.'}
      }
      'database-identity' {
        $oldRuntime=$env:ARS_RUNTIME_ROOT
        try {
          $env:ARS_RUNTIME_ROOT=Join-Path $state 'runtime'
          $raw=@(& (Join-Path $lifecycleScripts 'preview-windows-docker-binding.ps1'))
          $result=($raw -join [Environment]::NewLine)|ConvertFrom-Json
          if ($result.databaseIdentityVerified -ne $true -or $result.activationAllowed -ne $false) {throw 'Database identity unavailable.'}
        } finally {$env:ARS_RUNTIME_ROOT=$oldRuntime}
      }
      'repair-runtime-identity' {
        if (Test-Path Env:ARS_RUNTIME_ROOT) {throw 'Unexpected repair runtime override.'}
        foreach ($name in @('installed-selected-release.json','installed-operational-release.json','installed-update-pending.json')) {
          if (Test-Path -LiteralPath (Join-Path $control $name)) {throw 'Managed release selection requires dedicated recovery.'}
        }
        if (@(Get-ChildItem -LiteralPath $state -Force | Where-Object {$_.Name -like '.fresh-runtime-*' -or $_.Name -like '.migration-runtime-*'}).Count) {throw 'Incomplete runtime registration.'}
        $registration=Join-Path $state 'runtime-registration.json'
        if (Test-Path -LiteralPath $registration) {
          . (Join-Path $lifecycleScripts 'windows-fresh-permanent-runtime.ps1')
          $runtime=Get-ArsRegisteredPermanentRuntime $toolProject $state
          $result=[ordered]@{schema=1;kind='windows-repair-runtime-observation';mode='permanent';runtime=$runtime;registrationDigest=(Get-FileHash -LiteralPath $registration -Algorithm SHA256).Hash.ToLowerInvariant();installationIdentityDigest=(Get-FileHash -LiteralPath (Join-Path $state 'installation-identity.json') -Algorithm SHA256).Hash.ToLowerInvariant();activationAllowed=$false}
        } else {
          if (Test-Path -LiteralPath (Join-Path $state 'runtime')) {throw 'Incomplete runtime registration.'}
          Assert-ArsAdapterPlainPath (Join-Path $toolProject '.env.local')
          $result=[ordered]@{schema=1;kind='windows-repair-runtime-observation';mode='legacy';runtime=$toolProject;activationAllowed=$false}
        }
      }
      'repair-database-identity' {
        if (Test-Path Env:ARS_RUNTIME_ROOT) {throw 'Unexpected repair runtime override.'}
        $raw=@(& (Join-Path $lifecycleScripts 'preview-windows-docker-binding.ps1'))
        $result=($raw -join [Environment]::NewLine)|ConvertFrom-Json
        if ($result.databaseIdentityVerified -ne $true -or $result.activationAllowed -ne $false) {throw 'Database identity unavailable.'}
      }
      'shutdown' {
        Assert-NativeHold $request
        $binding=New-ArsInstalledLifecycle $request.project $control $request.version
        if ($request.recover -eq $true) {
          $null=Assert-ArsInstalledLifecycleStopped $binding
        } else {
          if ($request.recover -ne $false) {throw 'Explicit shutdown mode required.'}
          # The existing DPAPI/named-pipe helper independently validates exact
          # process and port ownership and drains the running POS. It prompts
          # for operator consent; no forced termination or database shutdown.
          & (Join-Path $binding.project 'scripts/stop-local.ps1') -DesktopLaunch -Maintenance *> $null
          $null=Assert-ArsInstalledLifecycleStopped $binding
        }
        Assert-NativeHold $request
        $result=[ordered]@{stopped=(Assert-NativeStopped)}
      }
      'restart-incident' {
        if ($request.incidentDigest -cnotmatch '^[a-f0-9]{64}$' -or $request.authorizationDigest -cnotmatch '^[a-f0-9]{64}$' -or $request.digest -cnotmatch '^[a-f0-9]{64}$' -or $request.serverDigest -cnotmatch '^[a-f0-9]{64}$') {throw 'Invalid incident restart binding.'}
        . (Join-Path $lifecycleScripts 'windows-fresh-permanent-runtime.ps1')
        $runtime=Get-ArsRegisteredPermanentRuntime $request.project $state
        $folder=Join-Path (Join-Path $runtime 'writer-loss-closed') $request.incidentDigest
        $receiptPath=Join-Path $folder 'restart-authorization.json'
        $receipt=Read-NativeRecord $receiptPath
        if ((Get-FileHash -LiteralPath $receiptPath -Algorithm SHA256).Hash.ToLowerInvariant() -cne $request.authorizationDigest -or $receipt.kind -cne 'writer-loss-restart-authorization' -or $receipt.binding.incidentDigest -cne $request.incidentDigest -or $receipt.binding.releaseDigest -cne $request.digest -or $receipt.project -ine $request.project -or $receipt.version -cne $request.version -or $receipt.serverDigest -cne $request.serverDigest -or $receipt.operationalReady -ne $false -or $receipt.liveRestorePerformed -ne $false) {throw 'Incident restart authorization mismatch.'}
        $cold=Read-NativeRecord (Join-Path $runtime '.ars-writer-cold-start.json')
        if ($cold.kind -cne 'writer-loss-cold-start' -or $cold.incidentDigest -cne $request.incidentDigest -or $cold.authorizationDigest -cne $request.authorizationDigest -or $cold.releaseDigest -cne $request.digest -or $cold.businessTrafficAllowed -ne $false) {throw 'Cold-start authorization mismatch.'}
        foreach ($name in @('.ars-writer-loss.json','.ars-writer-drain.json','.ars-writer-drain-request.json','.ars-writer-recovery-pending.json','.ars-writer-restart-pending.json')) {if (Test-Path -LiteralPath (Join-Path $runtime $name)) {throw 'Recovery still blocked.'}}
        $instancePath=Join-Path $folder 'previous-instance.json'
        $null=Read-NativeRecord $instancePath
        if ($receipt.instanceDigest -cnotmatch '^[a-f0-9]{64}$' -or (Get-FileHash -LiteralPath $instancePath -Algorithm SHA256).Hash.ToLowerInvariant() -cne $receipt.instanceDigest) {throw 'Archived process evidence mismatch.'}
        if ((Get-FileHash -LiteralPath (Join-Path $request.project 'dist/server.cjs') -Algorithm SHA256).Hash.ToLowerInvariant() -cne $request.serverDigest) {throw 'Authorized executable changed.'}
        if ($request.observeOnly -eq $true) {
          if ($request.observeOnly -isnot [bool]) {throw 'Invalid observation mode.'}
          if ($null -ne $request.preparationDigest) {
            if ($request.preparationDigest -cnotmatch '^[a-f0-9]{64}$') {throw 'Invalid readiness preparation digest.'}
            $preparedPath=Join-Path $folder 'interrupted-restart-prepared.json'
            if ((Get-FileHash -LiteralPath $preparedPath -Algorithm SHA256).Hash.ToLowerInvariant() -cne $request.preparationDigest) {throw 'Readiness preparation changed.'}
            $initialized=Read-NativeRecord (Join-Path $folder 'interrupted-readiness-initialized.json')
            if ($initialized.kind -cne 'writer-loss-interrupted-readiness-initialized' -or $initialized.preparationDigest -cne $request.preparationDigest -or $initialized.businessTrafficAllowed -ne $false -or $initialized.schemaReplayAllowed -ne $false -or $initialized.releaseDigest -cne $request.digest -or $initialized.version -cne $request.version) {throw 'Readiness-only initialized process required.'}
          } else {
            $initialized=Read-NativeRecord (Join-Path $folder 'cold-start-initialized.json')
            if ($initialized.kind -cne 'writer-loss-cold-start-initialized' -or $initialized.businessTrafficAllowed -ne $false) {throw 'Initialized process required.'}
          }
        } else {
          $null=Assert-NativeStopped
          if ($null -ne $request.preparationDigest) {
            if ($request.preparationDigest -cnotmatch '^[a-f0-9]{64}$') {throw 'Invalid readiness preparation digest.'}
            & (Join-Path $lifecycleScripts 'start-local.ps1') -DesktopLaunch -RecoveryAuthorizationDigest $request.authorizationDigest -InterruptedReadinessPreparationDigest $request.preparationDigest *> $null
          } else {
            foreach ($name in @('cold-start-attempt.json','cold-start-initialized.json','restart-result.json')) {if (Test-Path -LiteralPath (Join-Path $folder $name)) {throw 'Interrupted startup requires review.'}}
            & (Join-Path $lifecycleScripts 'start-local.ps1') -DesktopLaunch -RecoveryAuthorizationDigest $request.authorizationDigest *> $null
          }
        }
        $currentInstancePath=Join-Path $control 'instance.json'
        $currentInstanceDigest=(Get-FileHash -LiteralPath $currentInstancePath -Algorithm SHA256).Hash.ToLowerInvariant()
        $record=Read-NativeRecord $currentInstancePath
        $process=Get-Process -Id ([int]$record.pid) -ErrorAction Stop
        $listeners=@(Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue)
        if ($record.project -ine $request.project -or $record.pid -eq $receipt.previousPid -or $process.ProcessName -ine 'node' -or $process.StartTime.ToUniversalTime().Ticks.ToString() -cne $record.startedUtc -or $listeners.Count -ne 1 -or $listeners[0].OwningProcess -ne $process.Id) {throw 'Restart process identity mismatch.'}
        & node (Join-Path $lifecycleScripts 'verify-installed-release-readiness.mjs') $request.version $process.Id *> $null
        if ($LASTEXITCODE -ne 0 -or $process.HasExited -or ($request.observeOnly -eq $true -and $initialized.processId -ne $process.Id)) {throw 'Incident restart readiness not verified.'}
        if ($request.observeOnly -eq $true -and $null -ne $request.preparationDigest) {
          $process.Refresh()
          if ($process.HasExited -or $listeners[0].LocalAddress -cne '127.0.0.1' -or $process.StartTime.ToUniversalTime().Ticks.ToString() -cne $record.startedUtc -or (Get-FileHash -LiteralPath $currentInstancePath -Algorithm SHA256).Hash.ToLowerInvariant() -cne $currentInstanceDigest) {throw 'Readiness-only listener or process changed.'}
          $result=[ordered]@{verified=$true;pid=$process.Id;version=$request.version;digest=$request.digest;readinessOnly=$true;instanceDigest=$currentInstanceDigest;startedUtc=$record.startedUtc}
        } else {$result=[ordered]@{verified=$true;pid=$process.Id;version=$request.version;digest=$request.digest}}
      }
      'restart' {
        if ($request.digest -cnotmatch '^[a-f0-9]{64}$' -or $request.serverDigest -cnotmatch '^[a-f0-9]{64}$') {throw 'Invalid selected release.'}
        $null=New-ArsInstalledLifecycle $request.project $control $request.version
        $receipt=Read-NativeRecord (Join-Path $control 'installed-operational-release.json')
        if ($receipt.release.digest -cne $request.digest -or $receipt.release.project -ine $request.project -or $receipt.release.serverDigest -cne $request.serverDigest -or $receipt.release.version -cne $request.version) {throw 'Restart receipt mismatch.'}
        # Re-enter the existing mutex on this SAME thread. The ordinary
        # launcher checks retained markers, pointer and permanent runtime.
        # A recovered already-running instance must pass exact verification.
        if (-not (Test-Path -LiteralPath (Join-Path $control 'instance.json'))) {
          $null=Assert-NativeStopped
          & (Join-Path $lifecycleScripts 'start-local.ps1') -DesktopLaunch *> $null
        }
        $result=Get-NativeReady $request
      }
      'restart-cloud' {
        if ($request.digest -cnotmatch '^[a-f0-9]{64}$' -or $request.serverDigest -cnotmatch '^[a-f0-9]{64}$' -or $request.authorizationDigest -cnotmatch '^[a-f0-9]{64}$') {throw 'Invalid cloud restart identity.'}
        $null=New-ArsInstalledLifecycle $request.project $control $request.version
        $receipt=Read-NativeRecord (Join-Path $control 'cloud-operational-restart.json')
        if ($receipt.schema -ne 1 -or $receipt.kind -cne 'windows-cloud-operational-restart' -or $receipt.project -ine $request.project -or $receipt.version -cne $request.version -or $receipt.serverDigest -cne $request.serverDigest -or $receipt.authorizationDigest -cne $request.authorizationDigest -or $receipt.operationalReady -isnot [bool] -or $receipt.operationalReady) {throw 'Cloud restart receipt mismatch.'}
        foreach ($name in @('cloud-recovery-pending.json','maintenance.json','maintenance-shutdown.json','installed-update-pending.json')) {
          if (Test-Path -LiteralPath (Join-Path $control $name)) {throw 'Recovery closure incomplete.'}
        }
        $resolved=@(& node (Join-Path $lifecycleScripts 'resolve-installed-operational-release.mjs'))
        if ($LASTEXITCODE -ne 0) {throw 'Cloud release authorization could not be verified.'}
        $selected=($resolved -join "`n") | ConvertFrom-Json
        if ($selected.managed -ne $true -or $selected.project -ine $request.project -or $selected.version -cne $request.version -or $selected.serverDigest -cne $request.serverDigest) {throw 'Cloud selected release differs.'}
        if (-not (Test-Path -LiteralPath (Join-Path $control 'instance.json'))) {
          $null=Assert-NativeStopped
          & (Join-Path $lifecycleScripts 'start-local.ps1') -DesktopLaunch *> $null
        }
        $result=Get-NativeReadyInstance $request
      }
      default {throw 'Unknown native lifecycle operation.'}
    }
    Send-NativeResult $last $result
  }
} catch {
  [Console]::Error.WriteLine('Windows native lifecycle operation blocked. Retained maintenance evidence was not cleared by this host.')
  exit 1
} finally {
  if ($owned) {$mutex.ReleaseMutex()}
  $mutex.Dispose()
}
 -or $toolkitProject -ine (Join-Path (Join-Path $state 'prepared-releases') $version)) {throw 'Managed corrected toolkit required.'}
    . (Join-Path $lifecycleScripts 'windows-installed-release-review.ps1')
    $toolkit=Get-ArsInstalledReleaseReview $toolkitProject $version 'candidate' $state
    if ($toolkit.digest -cne $MigrationToolkitDigest -or $toolkit.activationAllowed -ne $false) {throw 'Signed migration toolkit differs.'}
    $executor=Join-Path $toolkitScripts 'windows-compatibility-images.ps1'
    $executorDigest=(Get-FileHash -LiteralPath $executor -Algorithm SHA256).Hash
  }
  . (Join-Path $lifecycleScripts 'windows-installed-lifecycle.ps1')
  . (Join-Path $lifecycleScripts 'windows-runtime-paths.ps1')
  Assert-ArsAdapterPlainPath $toolProject
  Assert-ArsAdapterPlainPath $control
  Send-NativeResult 0 ([ordered]@{locked=$true})
  $last=0
  while ($null -ne ($line=[Console]::ReadLine())) {
    if ($line.Length -gt 65536) {throw 'Native request exceeds limit.'}
    $request=$line|ConvertFrom-Json
    if ($request.schema -ne 1 -or $request.token -cne $SessionToken -or $request.id -ne ($last+1)) {throw 'Invalid private native request.'}
    $last=$request.id
    switch -CaseSensitive ($request.action) {
      'assert-mutex' {$result=[ordered]@{locked=$true}}
      'assert-stopped' {$result=[ordered]@{stopped=(Assert-NativeStopped)}}
      'assert-incident-stopped' {$result=Assert-NativeIncidentStopped $request}
      'assert-service' {
        foreach ($file in @('start-local.ps1','resolve-installed-operational-release.mjs')) {Assert-ArsAdapterPlainPath (Join-Path $lifecycleScripts $file)}
        $source=Get-Content -LiteralPath (Join-Path $lifecycleScripts 'start-local.ps1') -Raw
        foreach ($marker in @('installed-update-pending.json','installed-selected-release.json','resolve-installed-operational-release.mjs')) {
          if (-not $source.Contains($marker)) {throw 'Stable launcher upgrade required.'}
        }
        $result=[ordered]@{verified=$true}
      }
      'compatibility-images' {
        if ($request.prepare -isnot [bool]) {throw 'Explicit preparation mode required.'}
        . (Join-Path $lifecycleScripts 'windows-compatibility-images.ps1')
        $result=Get-ArsCompatibilityImages $request.previous $request.candidate $request.prepare $state
      }
      'release-review' {
        . (Join-Path $lifecycleScripts 'windows-installed-release-review.ps1')
        $result=Get-ArsInstalledReleaseReview $request.project $request.version $request.role $state
      }
      'repair-plan-review' {
        if ($request.folder -isnot [string] -or $request.folder -cnotmatch '^repair-preparation-[a-f0-9]{32}$') {throw 'Managed repair folder required.'}
        $folder=Join-Path $state $request.folder
        Assert-ArsAdapterPlainPath $folder
        . (Join-Path $lifecycleScripts 'windows-repair-activation-plan.ps1')
        $binding=Get-ArsInstalledLifecycleBinding $toolProject $control
        $before=Assert-ArsPreActivationCancellation $binding
        $plan=Confirm-ArsRepairActivationPlan $toolProject $folder
        if ((Assert-ArsPreActivationCancellation $binding) -cne $before) {throw 'Shutdown evidence changed during repair review.'}
        $result=[ordered]@{plan=$plan;shutdownDigest=$before}
      }
      'repair-staged-review' {
        if ($request.folder -isnot [string] -or $request.folder -cnotmatch '^repair-preparation-[a-f0-9]{32}$' -or $request.recover -isnot [bool] ) {throw 'Explicit managed repair review required.'}
        $null=Assert-NativeStopped
        $folder=Join-Path $state $request.folder
        Assert-ArsAdapterPlainPath $folder
        . (Join-Path $lifecycleScripts 'windows-stage-repair-build.ps1')
        if ($request.recover) {$result=Confirm-ArsInterruptedRepairBuild $toolProject $folder}
        else {$result=Confirm-ArsStagedRepairBuild $toolProject $folder}
        $null=Assert-NativeStopped
        if ($result.plan.repairFolder -cne $request.folder -or $result.nativeStartupVerified -ne $false -or $result.activationAllowed -ne $false) {throw 'Unexpected staged repair result.'}
      }
      'database-identity' {
        $oldRuntime=$env:ARS_RUNTIME_ROOT
        try {
          $env:ARS_RUNTIME_ROOT=Join-Path $state 'runtime'
          $raw=@(& (Join-Path $lifecycleScripts 'preview-windows-docker-binding.ps1'))
          $result=($raw -join [Environment]::NewLine)|ConvertFrom-Json
          if ($result.databaseIdentityVerified -ne $true -or $result.activationAllowed -ne $false) {throw 'Database identity unavailable.'}
        } finally {$env:ARS_RUNTIME_ROOT=$oldRuntime}
      }
      'repair-runtime-identity' {
        if (Test-Path Env:ARS_RUNTIME_ROOT) {throw 'Unexpected repair runtime override.'}
        foreach ($name in @('installed-selected-release.json','installed-operational-release.json','installed-update-pending.json')) {
          if (Test-Path -LiteralPath (Join-Path $control $name)) {throw 'Managed release selection requires dedicated recovery.'}
        }
        if (@(Get-ChildItem -LiteralPath $state -Force | Where-Object {$_.Name -like '.fresh-runtime-*' -or $_.Name -like '.migration-runtime-*'}).Count) {throw 'Incomplete runtime registration.'}
        $registration=Join-Path $state 'runtime-registration.json'
        if (Test-Path -LiteralPath $registration) {
          . (Join-Path $lifecycleScripts 'windows-fresh-permanent-runtime.ps1')
          $runtime=Get-ArsRegisteredPermanentRuntime $toolProject $state
          $result=[ordered]@{schema=1;kind='windows-repair-runtime-observation';mode='permanent';runtime=$runtime;registrationDigest=(Get-FileHash -LiteralPath $registration -Algorithm SHA256).Hash.ToLowerInvariant();installationIdentityDigest=(Get-FileHash -LiteralPath (Join-Path $state 'installation-identity.json') -Algorithm SHA256).Hash.ToLowerInvariant();activationAllowed=$false}
        } else {
          if (Test-Path -LiteralPath (Join-Path $state 'runtime')) {throw 'Incomplete runtime registration.'}
          Assert-ArsAdapterPlainPath (Join-Path $toolProject '.env.local')
          $result=[ordered]@{schema=1;kind='windows-repair-runtime-observation';mode='legacy';runtime=$toolProject;activationAllowed=$false}
        }
      }
      'repair-database-identity' {
        if (Test-Path Env:ARS_RUNTIME_ROOT) {throw 'Unexpected repair runtime override.'}
        $raw=@(& (Join-Path $lifecycleScripts 'preview-windows-docker-binding.ps1'))
        $result=($raw -join [Environment]::NewLine)|ConvertFrom-Json
        if ($result.databaseIdentityVerified -ne $true -or $result.activationAllowed -ne $false) {throw 'Database identity unavailable.'}
      }
      'shutdown' {
        Assert-NativeHold $request
        $binding=New-ArsInstalledLifecycle $request.project $control $request.version
        if ($request.recover -eq $true) {
          $null=Assert-ArsInstalledLifecycleStopped $binding
        } else {
          if ($request.recover -ne $false) {throw 'Explicit shutdown mode required.'}
          # The existing DPAPI/named-pipe helper independently validates exact
          # process and port ownership and drains the running POS. It prompts
          # for operator consent; no forced termination or database shutdown.
          & (Join-Path $binding.project 'scripts/stop-local.ps1') -DesktopLaunch -Maintenance *> $null
          $null=Assert-ArsInstalledLifecycleStopped $binding
        }
        Assert-NativeHold $request
        $result=[ordered]@{stopped=(Assert-NativeStopped)}
      }
      'restart-incident' {
        if ($request.incidentDigest -cnotmatch '^[a-f0-9]{64}$' -or $request.authorizationDigest -cnotmatch '^[a-f0-9]{64}$' -or $request.digest -cnotmatch '^[a-f0-9]{64}$' -or $request.serverDigest -cnotmatch '^[a-f0-9]{64}$') {throw 'Invalid incident restart binding.'}
        . (Join-Path $lifecycleScripts 'windows-fresh-permanent-runtime.ps1')
        $runtime=Get-ArsRegisteredPermanentRuntime $request.project $state
        $folder=Join-Path (Join-Path $runtime 'writer-loss-closed') $request.incidentDigest
        $receiptPath=Join-Path $folder 'restart-authorization.json'
        $receipt=Read-NativeRecord $receiptPath
        if ((Get-FileHash -LiteralPath $receiptPath -Algorithm SHA256).Hash.ToLowerInvariant() -cne $request.authorizationDigest -or $receipt.kind -cne 'writer-loss-restart-authorization' -or $receipt.binding.incidentDigest -cne $request.incidentDigest -or $receipt.binding.releaseDigest -cne $request.digest -or $receipt.project -ine $request.project -or $receipt.version -cne $request.version -or $receipt.serverDigest -cne $request.serverDigest -or $receipt.operationalReady -ne $false -or $receipt.liveRestorePerformed -ne $false) {throw 'Incident restart authorization mismatch.'}
        $cold=Read-NativeRecord (Join-Path $runtime '.ars-writer-cold-start.json')
        if ($cold.kind -cne 'writer-loss-cold-start' -or $cold.incidentDigest -cne $request.incidentDigest -or $cold.authorizationDigest -cne $request.authorizationDigest -or $cold.releaseDigest -cne $request.digest -or $cold.businessTrafficAllowed -ne $false) {throw 'Cold-start authorization mismatch.'}
        foreach ($name in @('.ars-writer-loss.json','.ars-writer-drain.json','.ars-writer-drain-request.json','.ars-writer-recovery-pending.json','.ars-writer-restart-pending.json')) {if (Test-Path -LiteralPath (Join-Path $runtime $name)) {throw 'Recovery still blocked.'}}
        $instancePath=Join-Path $folder 'previous-instance.json'
        $null=Read-NativeRecord $instancePath
        if ($receipt.instanceDigest -cnotmatch '^[a-f0-9]{64}$' -or (Get-FileHash -LiteralPath $instancePath -Algorithm SHA256).Hash.ToLowerInvariant() -cne $receipt.instanceDigest) {throw 'Archived process evidence mismatch.'}
        if ((Get-FileHash -LiteralPath (Join-Path $request.project 'dist/server.cjs') -Algorithm SHA256).Hash.ToLowerInvariant() -cne $request.serverDigest) {throw 'Authorized executable changed.'}
        if ($request.observeOnly -eq $true) {
          if ($request.observeOnly -isnot [bool]) {throw 'Invalid observation mode.'}
          if ($null -ne $request.preparationDigest) {
            if ($request.preparationDigest -cnotmatch '^[a-f0-9]{64}$') {throw 'Invalid readiness preparation digest.'}
            $preparedPath=Join-Path $folder 'interrupted-restart-prepared.json'
            if ((Get-FileHash -LiteralPath $preparedPath -Algorithm SHA256).Hash.ToLowerInvariant() -cne $request.preparationDigest) {throw 'Readiness preparation changed.'}
            $initialized=Read-NativeRecord (Join-Path $folder 'interrupted-readiness-initialized.json')
            if ($initialized.kind -cne 'writer-loss-interrupted-readiness-initialized' -or $initialized.preparationDigest -cne $request.preparationDigest -or $initialized.businessTrafficAllowed -ne $false -or $initialized.schemaReplayAllowed -ne $false -or $initialized.releaseDigest -cne $request.digest -or $initialized.version -cne $request.version) {throw 'Readiness-only initialized process required.'}
          } else {
            $initialized=Read-NativeRecord (Join-Path $folder 'cold-start-initialized.json')
            if ($initialized.kind -cne 'writer-loss-cold-start-initialized' -or $initialized.businessTrafficAllowed -ne $false) {throw 'Initialized process required.'}
          }
        } else {
          $null=Assert-NativeStopped
          if ($null -ne $request.preparationDigest) {
            if ($request.preparationDigest -cnotmatch '^[a-f0-9]{64}$') {throw 'Invalid readiness preparation digest.'}
            & (Join-Path $lifecycleScripts 'start-local.ps1') -DesktopLaunch -RecoveryAuthorizationDigest $request.authorizationDigest -InterruptedReadinessPreparationDigest $request.preparationDigest *> $null
          } else {
            foreach ($name in @('cold-start-attempt.json','cold-start-initialized.json','restart-result.json')) {if (Test-Path -LiteralPath (Join-Path $folder $name)) {throw 'Interrupted startup requires review.'}}
            & (Join-Path $lifecycleScripts 'start-local.ps1') -DesktopLaunch -RecoveryAuthorizationDigest $request.authorizationDigest *> $null
          }
        }
        $currentInstancePath=Join-Path $control 'instance.json'
        $currentInstanceDigest=(Get-FileHash -LiteralPath $currentInstancePath -Algorithm SHA256).Hash.ToLowerInvariant()
        $record=Read-NativeRecord $currentInstancePath
        $process=Get-Process -Id ([int]$record.pid) -ErrorAction Stop
        $listeners=@(Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue)
        if ($record.project -ine $request.project -or $record.pid -eq $receipt.previousPid -or $process.ProcessName -ine 'node' -or $process.StartTime.ToUniversalTime().Ticks.ToString() -cne $record.startedUtc -or $listeners.Count -ne 1 -or $listeners[0].OwningProcess -ne $process.Id) {throw 'Restart process identity mismatch.'}
        & node (Join-Path $lifecycleScripts 'verify-installed-release-readiness.mjs') $request.version $process.Id *> $null
        if ($LASTEXITCODE -ne 0 -or $process.HasExited -or ($request.observeOnly -eq $true -and $initialized.processId -ne $process.Id)) {throw 'Incident restart readiness not verified.'}
        if ($request.observeOnly -eq $true -and $null -ne $request.preparationDigest) {
          $process.Refresh()
          if ($process.HasExited -or $listeners[0].LocalAddress -cne '127.0.0.1' -or $process.StartTime.ToUniversalTime().Ticks.ToString() -cne $record.startedUtc -or (Get-FileHash -LiteralPath $currentInstancePath -Algorithm SHA256).Hash.ToLowerInvariant() -cne $currentInstanceDigest) {throw 'Readiness-only listener or process changed.'}
          $result=[ordered]@{verified=$true;pid=$process.Id;version=$request.version;digest=$request.digest;readinessOnly=$true;instanceDigest=$currentInstanceDigest;startedUtc=$record.startedUtc}
        } else {$result=[ordered]@{verified=$true;pid=$process.Id;version=$request.version;digest=$request.digest}}
      }
      'restart' {
        if ($request.digest -cnotmatch '^[a-f0-9]{64}$' -or $request.serverDigest -cnotmatch '^[a-f0-9]{64}$') {throw 'Invalid selected release.'}
        $null=New-ArsInstalledLifecycle $request.project $control $request.version
        $receipt=Read-NativeRecord (Join-Path $control 'installed-operational-release.json')
        if ($receipt.release.digest -cne $request.digest -or $receipt.release.project -ine $request.project -or $receipt.release.serverDigest -cne $request.serverDigest -or $receipt.release.version -cne $request.version) {throw 'Restart receipt mismatch.'}
        # Re-enter the existing mutex on this SAME thread. The ordinary
        # launcher checks retained markers, pointer and permanent runtime.
        # A recovered already-running instance must pass exact verification.
        if (-not (Test-Path -LiteralPath (Join-Path $control 'instance.json'))) {
          $null=Assert-NativeStopped
          & (Join-Path $lifecycleScripts 'start-local.ps1') -DesktopLaunch *> $null
        }
        $result=Get-NativeReady $request
      }
      'restart-cloud' {
        if ($request.digest -cnotmatch '^[a-f0-9]{64}$' -or $request.serverDigest -cnotmatch '^[a-f0-9]{64}$' -or $request.authorizationDigest -cnotmatch '^[a-f0-9]{64}$') {throw 'Invalid cloud restart identity.'}
        $null=New-ArsInstalledLifecycle $request.project $control $request.version
        $receipt=Read-NativeRecord (Join-Path $control 'cloud-operational-restart.json')
        if ($receipt.schema -ne 1 -or $receipt.kind -cne 'windows-cloud-operational-restart' -or $receipt.project -ine $request.project -or $receipt.version -cne $request.version -or $receipt.serverDigest -cne $request.serverDigest -or $receipt.authorizationDigest -cne $request.authorizationDigest -or $receipt.operationalReady -isnot [bool] -or $receipt.operationalReady) {throw 'Cloud restart receipt mismatch.'}
        foreach ($name in @('cloud-recovery-pending.json','maintenance.json','maintenance-shutdown.json','installed-update-pending.json')) {
          if (Test-Path -LiteralPath (Join-Path $control $name)) {throw 'Recovery closure incomplete.'}
        }
        $resolved=@(& node (Join-Path $lifecycleScripts 'resolve-installed-operational-release.mjs'))
        if ($LASTEXITCODE -ne 0) {throw 'Cloud release authorization could not be verified.'}
        $selected=($resolved -join "`n") | ConvertFrom-Json
        if ($selected.managed -ne $true -or $selected.project -ine $request.project -or $selected.version -cne $request.version -or $selected.serverDigest -cne $request.serverDigest) {throw 'Cloud selected release differs.'}
        if (-not (Test-Path -LiteralPath (Join-Path $control 'instance.json'))) {
          $null=Assert-NativeStopped
          & (Join-Path $lifecycleScripts 'start-local.ps1') -DesktopLaunch *> $null
        }
        $result=Get-NativeReadyInstance $request
      }
      default {throw 'Unknown native lifecycle operation.'}
    }
    Send-NativeResult $last $result
  }
} catch {
  [Console]::Error.WriteLine('Windows native lifecycle operation blocked. Retained maintenance evidence was not cleared by this host.')
  exit 1
} finally {
  if ($owned) {$mutex.ReleaseMutex()}
  $mutex.Dispose()
}
) {throw 'Bound migration toolkit review required.'}
 $toolProject=$RegisteredOriginalProject
 $lifecycleScripts=Join-Path $toolProject 'scripts'
} elseif ($RegisteredOriginalProject -or $MigrationToolkitDigest) {throw 'Unexpected migration toolkit parameters.'}
$state=Join-Path $env:LOCALAPPDATA 'RS Nextward\ARS Distributor'
$control=Join-Path $state 'desktop-control'
. (Join-Path $lifecycleScripts 'windows-installed-lifecycle.ps1')
. (Join-Path $lifecycleScripts 'windows-runtime-paths.ps1')
Assert-ArsAdapterPlainPath $toolProject
Assert-ArsAdapterPlainPath $control
$mutex=New-Object System.Threading.Mutex($false,'Local\ARSDistributorPOSLauncher')
$owned=$false
function Read-NativeRecord([string]$file) {
  Assert-ArsAdapterPlainPath $file
  $item=Get-Item -LiteralPath $file -Force
  if ($item.PSIsContainer -or $item.Length -lt 1 -or $item.Length -gt 65536) {throw 'Invalid native lifecycle record.'}
  Get-Content -LiteralPath $file -Raw | ConvertFrom-Json
}
function Send-NativeResult($id,$value) {
  [Console]::WriteLine(([ordered]@{schema=1;token=$SessionToken;id=$id;result=$value}|ConvertTo-Json -Compress -Depth 5))
}
function Assert-NativeStopped {
  if (Test-Path -LiteralPath (Join-Path $control 'instance.json')) {throw 'Managed instance evidence remains.'}
  if (@(Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue).Count) {throw 'POS port still listening.'}
  $holdPath=Join-Path $control 'maintenance.json'
  $donePath=Join-Path $control 'maintenance-shutdown.json'
  # During terminal marker closure the original proof may have been archived.
  # The shared closure checks the exact archived bytes separately.
  if ((Test-Path -LiteralPath $holdPath) -and (Test-Path -LiteralPath $donePath)) {
    $hold=Read-NativeRecord $holdPath
    $binding=Get-ArsInstalledLifecycleBinding $hold.project $control
    $null=Assert-ArsInstalledLifecycleStopped $binding
  }
  $true
}
function Assert-NativeIncidentStopped($request) {
  if ($request.incidentDigest -cnotmatch '^[a-f0-9]{64}$' -or $request.pid -isnot [long] -and $request.pid -isnot [int] -or $request.pid -lt 1 -or $request.pid -gt [int]::MaxValue) {throw 'Invalid incident identity.'}
  . (Join-Path $lifecycleScripts 'windows-fresh-permanent-runtime.ps1')
  $runtime=Get-ArsRegisteredPermanentRuntime $toolProject $state
  $marker=Join-Path $runtime '.ars-writer-loss.json'
  $drainPath=Join-Path $runtime '.ars-writer-drain.json'
  if (-not (Test-Path -LiteralPath $marker) -or -not (Test-Path -LiteralPath $drainPath)) {
    $hold=Read-NativeRecord (Join-Path $runtime '.ars-writer-recovery-pending.json')
    if ($hold.kind -cne 'writer-loss-closure-pending' -or $hold.incidentDigest -cne $request.incidentDigest -or $hold.startupAllowed -ne $false -or $hold.recoveryAllowed -ne $false) {throw 'Bound closure hold required.'}
    $folder=Join-Path (Join-Path $runtime 'writer-loss-closed') $request.incidentDigest
    $decision=Read-NativeRecord (Join-Path $folder 'closure-decision.json')
    if ($decision.kind -cne 'writer-loss-closure-decision' -or $decision.binding.incidentDigest -cne $request.incidentDigest -or $decision.operationalReady -ne $false) {throw 'Bound closure decision required.'}
    foreach ($name in @('.ars-writer-loss.json','.ars-writer-drain.json')) {
      $copy=Join-Path $folder $name
      $null=Read-NativeRecord $copy
      $wanted=$decision.files.$name
      if ($wanted -cnotmatch '^[a-f0-9]{64}$' -or (Get-FileHash -LiteralPath $copy -Algorithm SHA256).Hash.ToLowerInvariant() -cne $wanted) {throw 'Archived process evidence differs.'}
      $live=Join-Path $runtime $name
      if ((Test-Path -LiteralPath $live) -and (Get-FileHash -LiteralPath $live -Algorithm SHA256).Hash.ToLowerInvariant() -cne $wanted) {throw 'Live process evidence differs.'}
    }
    $marker=Join-Path $folder '.ars-writer-loss.json'
    $drainPath=Join-Path $folder '.ars-writer-drain.json'
  }
  $incident=Read-NativeRecord $marker
  $drain=Read-NativeRecord $drainPath
  $instance=Read-NativeRecord (Join-Path $control 'instance.json')
  if ((Get-FileHash -LiteralPath $marker -Algorithm SHA256).Hash.ToLowerInvariant() -cne $request.incidentDigest -or $incident.schema -ne 1 -or $incident.reconciliationRequired -ne $true -or $incident.pid -ne $request.pid -or $drain.kind -cne 'incident-session-drained' -or $drain.incidentDigest -cne $request.incidentDigest -or $drain.pid -ne $request.pid -or $drain.poolDrained -ne $true -or $drain.writerSessionClosed -ne $true -or $drain.startupAllowed -ne $false -or $drain.recoveryAllowed -ne $false -or $instance.schema -ne 1 -or $instance.project -ine $toolProject -or $instance.pid -ne $request.pid) {throw 'Incident and managed process evidence mismatch.'}
  # Do not infer a normal shutdown, delete the instance record or kill a reused PID.
  if (Get-Process -Id ([int]$request.pid) -ErrorAction SilentlyContinue) {throw 'Original process identifier is still in use.'}
  if (@(Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue).Count) {throw 'POS listener remains.'}
  [ordered]@{stopped=$true;incidentDigest=$request.incidentDigest;pid=$request.pid;startupAllowed=$false;recoveryAllowed=$false}
}
function Assert-NativeHold($request) {
  if ($request.updateId -cnotmatch '^[a-f0-9]{32}$' -or $request.previous -cnotmatch '^[a-f0-9]{64}$' -or $request.candidate -cnotmatch '^[a-f0-9]{64}$' -or $request.previous -ceq $request.candidate) {throw 'Invalid native update binding.'}
  $hold=Read-NativeRecord (Join-Path $control 'installed-update-pending.json')
  if ($hold.schema -ne 1 -or $hold.kind -cne 'installed-update-pending' -or $hold.activationAllowed -isnot [bool] -or $hold.activationAllowed -or $hold.id -cne $request.updateId -or $hold.previous -cne $request.previous -or $hold.candidate -cne $request.candidate) {throw 'Bound durable update hold required.'}
}
function Get-NativeReady($request) {
  $receipt=Read-NativeRecord (Join-Path $control 'installed-operational-release.json')
  if ($receipt.kind -cne 'installed-cold-restart-authorization' -or $receipt.release.project -ine $request.project -or $receipt.release.version -cne $request.version -or $receipt.release.digest -cne $request.digest -or $receipt.release.serverDigest -cne $request.serverDigest) {throw 'Authorized release does not match restart request.'}
  Get-NativeReadyInstance $request
}
function Get-NativeReadyInstance($request) {
  $instancePath=Join-Path $control 'instance.json'
  $record=Read-NativeRecord $instancePath
  $hash=(Get-FileHash -LiteralPath $instancePath -Algorithm SHA256).Hash
  if ($record.schema -ne 1 -or $record.project -ine $request.project -or $record.pid -lt 1) {throw 'Unexpected managed instance.'}
  $process=Get-Process -Id ([int]$record.pid) -ErrorAction Stop
  $listeners=@(Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue)
  if ($process.ProcessName -ine 'node' -or $process.StartTime.ToUniversalTime().Ticks.ToString() -cne $record.startedUtc -or $listeners.Count -ne 1 -or $listeners[0].OwningProcess -ne $process.Id) {throw 'Managed process identity differs.'}
  & node (Join-Path $lifecycleScripts 'verify-installed-release-readiness.mjs') $request.version $process.Id 3000 --business *> $null
  if ($LASTEXITCODE -ne 0) {throw 'Selected POS readiness not verified.'}
  $process.Refresh()
  if ($process.HasExited -or (Get-FileHash -LiteralPath $instancePath -Algorithm SHA256).Hash -cne $hash -or (Get-FileHash -LiteralPath (Join-Path $request.project 'dist/server.cjs') -Algorithm SHA256).Hash -ine $request.serverDigest) {throw 'Selected instance changed during readiness verification.'}
  [ordered]@{verified=$true;pid=$process.Id;version=$request.version;digest=$request.digest}
}
try {
  try {$owned=$mutex.WaitOne(0)} catch [System.Threading.AbandonedMutexException] {$owned=$true;throw 'Abandoned native update requires authenticated recovery.'}
  if (-not $owned) {throw 'Another startup or maintenance operation is active.'}
  Send-NativeResult 0 ([ordered]@{locked=$true})
  $last=0
  while ($null -ne ($line=[Console]::ReadLine())) {
    if ($line.Length -gt 65536) {throw 'Native request exceeds limit.'}
    $request=$line|ConvertFrom-Json
    if ($request.schema -ne 1 -or $request.token -cne $SessionToken -or $request.id -ne ($last+1)) {throw 'Invalid private native request.'}
    $last=$request.id
    switch -CaseSensitive ($request.action) {
      'assert-mutex' {$result=[ordered]@{locked=$true}}
      'assert-stopped' {$result=[ordered]@{stopped=(Assert-NativeStopped)}}
      'assert-incident-stopped' {$result=Assert-NativeIncidentStopped $request}
      'assert-service' {
        foreach ($file in @('start-local.ps1','resolve-installed-operational-release.mjs')) {Assert-ArsAdapterPlainPath (Join-Path $lifecycleScripts $file)}
        $source=Get-Content -LiteralPath (Join-Path $lifecycleScripts 'start-local.ps1') -Raw
        foreach ($marker in @('installed-update-pending.json','installed-selected-release.json','resolve-installed-operational-release.mjs')) {
          if (-not $source.Contains($marker)) {throw 'Stable launcher upgrade required.'}
        }
        $result=[ordered]@{verified=$true}
      }
      'compatibility-images' {
        if ($request.prepare -isnot [bool]) {throw 'Explicit preparation mode required.'}
        . (Join-Path $lifecycleScripts 'windows-compatibility-images.ps1')
        $result=Get-ArsCompatibilityImages $request.previous $request.candidate $request.prepare $state
      }
      'release-review' {
        . (Join-Path $lifecycleScripts 'windows-installed-release-review.ps1')
        $result=Get-ArsInstalledReleaseReview $request.project $request.version $request.role $state
      }
      'repair-plan-review' {
        if ($request.folder -isnot [string] -or $request.folder -cnotmatch '^repair-preparation-[a-f0-9]{32}$') {throw 'Managed repair folder required.'}
        $folder=Join-Path $state $request.folder
        Assert-ArsAdapterPlainPath $folder
        . (Join-Path $lifecycleScripts 'windows-repair-activation-plan.ps1')
        $binding=Get-ArsInstalledLifecycleBinding $toolProject $control
        $before=Assert-ArsPreActivationCancellation $binding
        $plan=Confirm-ArsRepairActivationPlan $toolProject $folder
        if ((Assert-ArsPreActivationCancellation $binding) -cne $before) {throw 'Shutdown evidence changed during repair review.'}
        $result=[ordered]@{plan=$plan;shutdownDigest=$before}
      }
      'repair-staged-review' {
        if ($request.folder -isnot [string] -or $request.folder -cnotmatch '^repair-preparation-[a-f0-9]{32}$' -or $request.recover -isnot [bool] ) {throw 'Explicit managed repair review required.'}
        $null=Assert-NativeStopped
        $folder=Join-Path $state $request.folder
        Assert-ArsAdapterPlainPath $folder
        . (Join-Path $lifecycleScripts 'windows-stage-repair-build.ps1')
        if ($request.recover) {$result=Confirm-ArsInterruptedRepairBuild $toolProject $folder}
        else {$result=Confirm-ArsStagedRepairBuild $toolProject $folder}
        $null=Assert-NativeStopped
        if ($result.plan.repairFolder -cne $request.folder -or $result.nativeStartupVerified -ne $false -or $result.activationAllowed -ne $false) {throw 'Unexpected staged repair result.'}
      }
      'database-identity' {
        $oldRuntime=$env:ARS_RUNTIME_ROOT
        try {
          $env:ARS_RUNTIME_ROOT=Join-Path $state 'runtime'
          $raw=@(& (Join-Path $lifecycleScripts 'preview-windows-docker-binding.ps1'))
          $result=($raw -join [Environment]::NewLine)|ConvertFrom-Json
          if ($result.databaseIdentityVerified -ne $true -or $result.activationAllowed -ne $false) {throw 'Database identity unavailable.'}
        } finally {$env:ARS_RUNTIME_ROOT=$oldRuntime}
      }
      'repair-runtime-identity' {
        if (Test-Path Env:ARS_RUNTIME_ROOT) {throw 'Unexpected repair runtime override.'}
        foreach ($name in @('installed-selected-release.json','installed-operational-release.json','installed-update-pending.json')) {
          if (Test-Path -LiteralPath (Join-Path $control $name)) {throw 'Managed release selection requires dedicated recovery.'}
        }
        if (@(Get-ChildItem -LiteralPath $state -Force | Where-Object {$_.Name -like '.fresh-runtime-*' -or $_.Name -like '.migration-runtime-*'}).Count) {throw 'Incomplete runtime registration.'}
        $registration=Join-Path $state 'runtime-registration.json'
        if (Test-Path -LiteralPath $registration) {
          . (Join-Path $lifecycleScripts 'windows-fresh-permanent-runtime.ps1')
          $runtime=Get-ArsRegisteredPermanentRuntime $toolProject $state
          $result=[ordered]@{schema=1;kind='windows-repair-runtime-observation';mode='permanent';runtime=$runtime;registrationDigest=(Get-FileHash -LiteralPath $registration -Algorithm SHA256).Hash.ToLowerInvariant();installationIdentityDigest=(Get-FileHash -LiteralPath (Join-Path $state 'installation-identity.json') -Algorithm SHA256).Hash.ToLowerInvariant();activationAllowed=$false}
        } else {
          if (Test-Path -LiteralPath (Join-Path $state 'runtime')) {throw 'Incomplete runtime registration.'}
          Assert-ArsAdapterPlainPath (Join-Path $toolProject '.env.local')
          $result=[ordered]@{schema=1;kind='windows-repair-runtime-observation';mode='legacy';runtime=$toolProject;activationAllowed=$false}
        }
      }
      'repair-database-identity' {
        if (Test-Path Env:ARS_RUNTIME_ROOT) {throw 'Unexpected repair runtime override.'}
        $raw=@(& (Join-Path $lifecycleScripts 'preview-windows-docker-binding.ps1'))
        $result=($raw -join [Environment]::NewLine)|ConvertFrom-Json
        if ($result.databaseIdentityVerified -ne $true -or $result.activationAllowed -ne $false) {throw 'Database identity unavailable.'}
      }
      'shutdown' {
        Assert-NativeHold $request
        $binding=New-ArsInstalledLifecycle $request.project $control $request.version
        if ($request.recover -eq $true) {
          $null=Assert-ArsInstalledLifecycleStopped $binding
        } else {
          if ($request.recover -ne $false) {throw 'Explicit shutdown mode required.'}
          # The existing DPAPI/named-pipe helper independently validates exact
          # process and port ownership and drains the running POS. It prompts
          # for operator consent; no forced termination or database shutdown.
          & (Join-Path $binding.project 'scripts/stop-local.ps1') -DesktopLaunch -Maintenance *> $null
          $null=Assert-ArsInstalledLifecycleStopped $binding
        }
        Assert-NativeHold $request
        $result=[ordered]@{stopped=(Assert-NativeStopped)}
      }
      'restart-incident' {
        if ($request.incidentDigest -cnotmatch '^[a-f0-9]{64}$' -or $request.authorizationDigest -cnotmatch '^[a-f0-9]{64}$' -or $request.digest -cnotmatch '^[a-f0-9]{64}$' -or $request.serverDigest -cnotmatch '^[a-f0-9]{64}$') {throw 'Invalid incident restart binding.'}
        . (Join-Path $lifecycleScripts 'windows-fresh-permanent-runtime.ps1')
        $runtime=Get-ArsRegisteredPermanentRuntime $request.project $state
        $folder=Join-Path (Join-Path $runtime 'writer-loss-closed') $request.incidentDigest
        $receiptPath=Join-Path $folder 'restart-authorization.json'
        $receipt=Read-NativeRecord $receiptPath
        if ((Get-FileHash -LiteralPath $receiptPath -Algorithm SHA256).Hash.ToLowerInvariant() -cne $request.authorizationDigest -or $receipt.kind -cne 'writer-loss-restart-authorization' -or $receipt.binding.incidentDigest -cne $request.incidentDigest -or $receipt.binding.releaseDigest -cne $request.digest -or $receipt.project -ine $request.project -or $receipt.version -cne $request.version -or $receipt.serverDigest -cne $request.serverDigest -or $receipt.operationalReady -ne $false -or $receipt.liveRestorePerformed -ne $false) {throw 'Incident restart authorization mismatch.'}
        $cold=Read-NativeRecord (Join-Path $runtime '.ars-writer-cold-start.json')
        if ($cold.kind -cne 'writer-loss-cold-start' -or $cold.incidentDigest -cne $request.incidentDigest -or $cold.authorizationDigest -cne $request.authorizationDigest -or $cold.releaseDigest -cne $request.digest -or $cold.businessTrafficAllowed -ne $false) {throw 'Cold-start authorization mismatch.'}
        foreach ($name in @('.ars-writer-loss.json','.ars-writer-drain.json','.ars-writer-drain-request.json','.ars-writer-recovery-pending.json','.ars-writer-restart-pending.json')) {if (Test-Path -LiteralPath (Join-Path $runtime $name)) {throw 'Recovery still blocked.'}}
        $instancePath=Join-Path $folder 'previous-instance.json'
        $null=Read-NativeRecord $instancePath
        if ($receipt.instanceDigest -cnotmatch '^[a-f0-9]{64}$' -or (Get-FileHash -LiteralPath $instancePath -Algorithm SHA256).Hash.ToLowerInvariant() -cne $receipt.instanceDigest) {throw 'Archived process evidence mismatch.'}
        if ((Get-FileHash -LiteralPath (Join-Path $request.project 'dist/server.cjs') -Algorithm SHA256).Hash.ToLowerInvariant() -cne $request.serverDigest) {throw 'Authorized executable changed.'}
        if ($request.observeOnly -eq $true) {
          if ($request.observeOnly -isnot [bool]) {throw 'Invalid observation mode.'}
          if ($null -ne $request.preparationDigest) {
            if ($request.preparationDigest -cnotmatch '^[a-f0-9]{64}$') {throw 'Invalid readiness preparation digest.'}
            $preparedPath=Join-Path $folder 'interrupted-restart-prepared.json'
            if ((Get-FileHash -LiteralPath $preparedPath -Algorithm SHA256).Hash.ToLowerInvariant() -cne $request.preparationDigest) {throw 'Readiness preparation changed.'}
            $initialized=Read-NativeRecord (Join-Path $folder 'interrupted-readiness-initialized.json')
            if ($initialized.kind -cne 'writer-loss-interrupted-readiness-initialized' -or $initialized.preparationDigest -cne $request.preparationDigest -or $initialized.businessTrafficAllowed -ne $false -or $initialized.schemaReplayAllowed -ne $false -or $initialized.releaseDigest -cne $request.digest -or $initialized.version -cne $request.version) {throw 'Readiness-only initialized process required.'}
          } else {
            $initialized=Read-NativeRecord (Join-Path $folder 'cold-start-initialized.json')
            if ($initialized.kind -cne 'writer-loss-cold-start-initialized' -or $initialized.businessTrafficAllowed -ne $false) {throw 'Initialized process required.'}
          }
        } else {
          $null=Assert-NativeStopped
          if ($null -ne $request.preparationDigest) {
            if ($request.preparationDigest -cnotmatch '^[a-f0-9]{64}$') {throw 'Invalid readiness preparation digest.'}
            & (Join-Path $lifecycleScripts 'start-local.ps1') -DesktopLaunch -RecoveryAuthorizationDigest $request.authorizationDigest -InterruptedReadinessPreparationDigest $request.preparationDigest *> $null
          } else {
            foreach ($name in @('cold-start-attempt.json','cold-start-initialized.json','restart-result.json')) {if (Test-Path -LiteralPath (Join-Path $folder $name)) {throw 'Interrupted startup requires review.'}}
            & (Join-Path $lifecycleScripts 'start-local.ps1') -DesktopLaunch -RecoveryAuthorizationDigest $request.authorizationDigest *> $null
          }
        }
        $currentInstancePath=Join-Path $control 'instance.json'
        $currentInstanceDigest=(Get-FileHash -LiteralPath $currentInstancePath -Algorithm SHA256).Hash.ToLowerInvariant()
        $record=Read-NativeRecord $currentInstancePath
        $process=Get-Process -Id ([int]$record.pid) -ErrorAction Stop
        $listeners=@(Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue)
        if ($record.project -ine $request.project -or $record.pid -eq $receipt.previousPid -or $process.ProcessName -ine 'node' -or $process.StartTime.ToUniversalTime().Ticks.ToString() -cne $record.startedUtc -or $listeners.Count -ne 1 -or $listeners[0].OwningProcess -ne $process.Id) {throw 'Restart process identity mismatch.'}
        & node (Join-Path $lifecycleScripts 'verify-installed-release-readiness.mjs') $request.version $process.Id *> $null
        if ($LASTEXITCODE -ne 0 -or $process.HasExited -or ($request.observeOnly -eq $true -and $initialized.processId -ne $process.Id)) {throw 'Incident restart readiness not verified.'}
        if ($request.observeOnly -eq $true -and $null -ne $request.preparationDigest) {
          $process.Refresh()
          if ($process.HasExited -or $listeners[0].LocalAddress -cne '127.0.0.1' -or $process.StartTime.ToUniversalTime().Ticks.ToString() -cne $record.startedUtc -or (Get-FileHash -LiteralPath $currentInstancePath -Algorithm SHA256).Hash.ToLowerInvariant() -cne $currentInstanceDigest) {throw 'Readiness-only listener or process changed.'}
          $result=[ordered]@{verified=$true;pid=$process.Id;version=$request.version;digest=$request.digest;readinessOnly=$true;instanceDigest=$currentInstanceDigest;startedUtc=$record.startedUtc}
        } else {$result=[ordered]@{verified=$true;pid=$process.Id;version=$request.version;digest=$request.digest}}
      }
      'restart' {
        if ($request.digest -cnotmatch '^[a-f0-9]{64}$' -or $request.serverDigest -cnotmatch '^[a-f0-9]{64}$') {throw 'Invalid selected release.'}
        $null=New-ArsInstalledLifecycle $request.project $control $request.version
        $receipt=Read-NativeRecord (Join-Path $control 'installed-operational-release.json')
        if ($receipt.release.digest -cne $request.digest -or $receipt.release.project -ine $request.project -or $receipt.release.serverDigest -cne $request.serverDigest -or $receipt.release.version -cne $request.version) {throw 'Restart receipt mismatch.'}
        # Re-enter the existing mutex on this SAME thread. The ordinary
        # launcher checks retained markers, pointer and permanent runtime.
        # A recovered already-running instance must pass exact verification.
        if (-not (Test-Path -LiteralPath (Join-Path $control 'instance.json'))) {
          $null=Assert-NativeStopped
          & (Join-Path $lifecycleScripts 'start-local.ps1') -DesktopLaunch *> $null
        }
        $result=Get-NativeReady $request
      }
      'restart-cloud' {
        if ($request.digest -cnotmatch '^[a-f0-9]{64}$' -or $request.serverDigest -cnotmatch '^[a-f0-9]{64}$' -or $request.authorizationDigest -cnotmatch '^[a-f0-9]{64}$') {throw 'Invalid cloud restart identity.'}
        $null=New-ArsInstalledLifecycle $request.project $control $request.version
        $receipt=Read-NativeRecord (Join-Path $control 'cloud-operational-restart.json')
        if ($receipt.schema -ne 1 -or $receipt.kind -cne 'windows-cloud-operational-restart' -or $receipt.project -ine $request.project -or $receipt.version -cne $request.version -or $receipt.serverDigest -cne $request.serverDigest -or $receipt.authorizationDigest -cne $request.authorizationDigest -or $receipt.operationalReady -isnot [bool] -or $receipt.operationalReady) {throw 'Cloud restart receipt mismatch.'}
        foreach ($name in @('cloud-recovery-pending.json','maintenance.json','maintenance-shutdown.json','installed-update-pending.json')) {
          if (Test-Path -LiteralPath (Join-Path $control $name)) {throw 'Recovery closure incomplete.'}
        }
        $resolved=@(& node (Join-Path $lifecycleScripts 'resolve-installed-operational-release.mjs'))
        if ($LASTEXITCODE -ne 0) {throw 'Cloud release authorization could not be verified.'}
        $selected=($resolved -join "`n") | ConvertFrom-Json
        if ($selected.managed -ne $true -or $selected.project -ine $request.project -or $selected.version -cne $request.version -or $selected.serverDigest -cne $request.serverDigest) {throw 'Cloud selected release differs.'}
        if (-not (Test-Path -LiteralPath (Join-Path $control 'instance.json'))) {
          $null=Assert-NativeStopped
          & (Join-Path $lifecycleScripts 'start-local.ps1') -DesktopLaunch *> $null
        }
        $result=Get-NativeReadyInstance $request
      }
      default {throw 'Unknown native lifecycle operation.'}
    }
    Send-NativeResult $last $result
  }
} catch {
  [Console]::Error.WriteLine('Windows native lifecycle operation blocked. Retained maintenance evidence was not cleared by this host.')
  exit 1
} finally {
  if ($owned) {$mutex.ReleaseMutex()}
  $mutex.Dispose()
}
