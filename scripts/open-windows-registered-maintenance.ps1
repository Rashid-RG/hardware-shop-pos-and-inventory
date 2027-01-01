# Graphical access to the registered original maintenance toolkit from a
# selected signed POS release. Does not replace shortcuts, scripts or receipts.
param([string]$InstallPreparedVersion='',[switch]$OwnerReview)
if ($OwnerReview -and $InstallPreparedVersion) {exit 1}
$ErrorActionPreference='Stop'
if ($InstallPreparedVersion -and $InstallPreparedVersion -cnotmatch '^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$') {exit 1}
$title='RS Nextward | ARS Distributors Maintenance Center'
$form=$null
$windowMutex=$null
$ownsWindow=$false
$maintenanceStarted=$false
try {
 Add-Type -AssemblyName System.Windows.Forms
 Add-Type -AssemblyName System.Drawing
 if ([Threading.Thread]::CurrentThread.GetApartmentState() -ne [Threading.ApartmentState]::STA) {throw 'STA required.'}
 $windowMutex=New-Object Threading.Mutex($false,'Local\ARSDistributorMaintenanceBridge')
 try {$ownsWindow=$windowMutex.WaitOne(0)} catch [Threading.AbandonedMutexException] {$ownsWindow=$true}
 if (-not $ownsWindow) {
  [void][Windows.Forms.MessageBox]::Show('Maintenance Center is already opening. Select it from the taskbar.',$title,'OK','Information')
  if ($InstallPreparedVersion) {exit 1}
  return
 }
 $form=New-Object Windows.Forms.Form
 $form.Text=$title;$form.ClientSize=New-Object Drawing.Size(510,182)
 $form.BackColor=[Drawing.Color]::White
 $form.Font=New-Object Drawing.Font('Segoe UI',10)
 $heading=New-Object Windows.Forms.Label
 $heading.SetBounds(0,0,510,56)
 $heading.BackColor=[Drawing.Color]::FromArgb(16,39,69)
 $heading.ForeColor=[Drawing.Color]::FromArgb(255,200,49)
 $heading.Font=New-Object Drawing.Font('Segoe UI',13,[Drawing.FontStyle]::Bold)
 $heading.TextAlign='MiddleLeft'
 $heading.Text='    ARS Distributors    /    Maintenance Center'
 $form.StartPosition='CenterScreen';$form.FormBorderStyle='FixedDialog';$form.ControlBox=$false
 $label=New-Object Windows.Forms.Label
 $label.SetBounds(20,72,470,60)
 $label.Text='Opening the registered Maintenance Center. Verifying the original maintenance tools; billing data will not be changed.'
 $bar=New-Object Windows.Forms.ProgressBar;$bar.SetBounds(20,144,470,12);$bar.Style='Marquee'
 $form.Controls.AddRange(@($heading,$label,$bar))
 $form.Show();$form.Refresh()
 . (Join-Path $PSScriptRoot 'windows-fresh-permanent-runtime.ps1')
 . (Join-Path $PSScriptRoot 'windows-installation-identity.ps1')
 $state=Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'RS Nextward\ARS Distributor'
 $registration=Join-Path $state 'runtime-registration.json'
 Assert-ArsPlainPath $registration
 $item=Get-Item -LiteralPath $registration -Force
 if ($item.PSIsContainer -or $item.Length -lt 1 -or $item.Length -gt 65536) {throw 'Invalid registration.'}
 $registrationDigest=(Get-FileHash -LiteralPath $registration -Algorithm SHA256).Hash
 $r=Get-Content -LiteralPath $registration -Raw|ConvertFrom-Json
 if ($r.project -isnot [string] -or $r.project -notmatch '^[A-Za-z]:\\' -or [IO.Path]::GetFullPath($r.project) -ine $r.project) {throw 'Invalid registered installation path.'}
 $original=$r.project
 Assert-ArsPlainPath $original
 $runtime=Get-ArsRegisteredPermanentRuntime $original $state
 # Use the independent existing installation-identity verifier. The old
 # coordinator's trust root remains the original registered project.
 $null=Review-ArsInstallationIdentity $original $state
 $entry=Join-Path $original 'scripts\windows-maintenance-center.ps1'
 Assert-ArsPlainPath $entry
 $manifest=Get-Content -LiteralPath (Join-Path $original 'PILOT-FILES.json') -Raw|ConvertFrom-Json
 $entryProof=$manifest.PSObject.Properties['scripts/windows-maintenance-center.ps1']
 if (-not $entryProof -or $entryProof.Value.sha256 -notmatch '^[a-fA-F0-9]{64}$' -or (Get-FileHash -LiteralPath $entry -Algorithm SHA256).Hash -ine $entryProof.Value.sha256) {throw 'Original maintenance entry differs.'}
 if ((Get-FileHash -LiteralPath $registration -Algorithm SHA256).Hash -cne $registrationDigest -or (Get-ArsRegisteredPermanentRuntime $original $state) -ine $runtime) {throw 'Registration changed.'}
 # Prefer a compatible, verified selected presentation. The original
 # registered toolkit remains the only operational dispatch root.
 # Never retry another toolkit after a child has begun an operation.
 $launchEntry=$entry
 $launchArguments=''
 $bridgeProject=Split-Path -Parent $PSScriptRoot
 # The ordinary launch resolver must reject writer-loss markers. For a
 # held session use the independent original publisher verifier instead.
 # This entry cannot start the POS or install a release. The owner worker
 # rechecks the complete held terminal binding under its native mutex.
 $held112=(-not $InstallPreparedVersion -and $bridgeProject -ine $original -and
   $bridgeProject -ieq (Join-Path $state 'prepared-releases\1.1.20') -and
   (Test-Path -LiteralPath (Join-Path $runtime '.ars-writer-loss.json') -PathType Leaf))
 if ($OwnerReview -and -not $held112) {throw 'Owner review unavailable.'}
 if ($held112 -and ($OwnerReview -or [Windows.Forms.MessageBox]::Show($form,'Billing is paused. Open the owner recovery check? Choose No to continue to Maintenance Center.','ARS Distributors | TEST','YesNo','Question','Button2') -eq 'Yes')) {
  $label.Text='Checking the signed owner recovery tools. Keep ARS closed.'
  $form.Refresh()
  $proof112=@{}
  $files112=@('scripts\windows-owner-review.ps1','scripts\windows-owner-entry.mjs','scripts\windows-held-review-request.mjs')
  foreach ($name in $files112) {
   $path=Join-Path $bridgeProject $name
   Assert-ArsPlainPath $path
   $proof112[$path]=(Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash
  }
  foreach ($name in @('installed-selected-release.json','installed-operational-release.json')) {
   $path=Join-Path (Join-Path $state 'desktop-control') $name
   Assert-ArsPlainPath $path
   $recordFile=Get-Item -LiteralPath $path -Force
   if ($recordFile.PSIsContainer -or $recordFile.Length -lt 1 -or $recordFile.Length -gt 65536) {throw 'Invalid selection.'}
   $proof112[$path]=(Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash
  }
  $pointer=Get-Content -LiteralPath (Join-Path $state 'desktop-control\installed-selected-release.json') -Raw|ConvertFrom-Json
  $terminal=Get-Content -LiteralPath (Join-Path $state 'desktop-control\installed-operational-release.json') -Raw|ConvertFrom-Json
  if ($pointer.schema -ne 1 -or $pointer.kind -cne 'installed-release-pointer' -or $pointer.activationAllowed -isnot [bool] -or $pointer.activationAllowed -or $terminal.journal.phase -cne 'completed') {throw 'Held owner selection required.'}
  . (Join-Path $original 'scripts\windows-installed-release-review.ps1')
  $ownerProof=Get-ArsInstalledReleaseReview $bridgeProject '1.1.20' 'candidate' $state
  if ($ownerProof.schema -ne 1 -or $ownerProof.activationAllowed -isnot [bool] -or $ownerProof.activationAllowed -or $ownerProof.provenance -cne 'signed-source-and-local-build' -or $ownerProof.digest -cnotmatch '^[a-f0-9]{64}$' -or $ownerProof.serverDigest -cnotmatch '^[a-f0-9]{64}$') {throw 'Owner tools unavailable.'}
  foreach ($record in @($pointer,$terminal.release,$ownerProof)) {
   if ($record.project -ine $bridgeProject -or $record.version -cne '1.1.20' -or $record.digest -cne $ownerProof.digest -or $record.serverDigest -cne $ownerProof.serverDigest) {throw 'Held release mismatch.'}
  }
  foreach ($path in $proof112.Keys) {
   Assert-ArsPlainPath $path
   if ((Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -cne $proof112[$path]) {throw 'Owner review changed.'}
  }
  $launchEntry=Join-Path $bridgeProject 'scripts\windows-owner-review.ps1'
 } elseif ($bridgeProject -ine $original) {
  try {
   $label.Text='Verifying updated Maintenance Center. Original recovery tools remain protected.'
   $form.Refresh()
   $receiptPath=Join-Path $state 'desktop-control\installed-operational-release.json'
   Assert-ArsPlainPath $receiptPath
   $receiptFile=Get-Item -LiteralPath $receiptPath -Force
   if ($receiptFile.PSIsContainer -or $receiptFile.Length -lt 1 -or $receiptFile.Length -gt 65536) {throw 'Invalid operational receipt.'}
   $receiptDigest=(Get-FileHash -LiteralPath $receiptPath -Algorithm SHA256).Hash
   $receipt=Get-Content -LiteralPath $receiptPath -Raw|ConvertFrom-Json
   # The original, already identity-verified resolver must authorize the
   # selection. Do not execute an unverified candidate resolver.
   . (Join-Path $original 'scripts\windows-detached-signature.ps1')
   $node=Resolve-ArsPlainNodeExecutable
   $resolver=Join-Path $original 'scripts\resolve-installed-operational-release.mjs'
   Assert-ArsPlainPath $resolver
   $probe=New-Object Diagnostics.ProcessStartInfo
   $probe.FileName=$node;$probe.Arguments='"'+$resolver+'"'
   $probe.WorkingDirectory=$original;$probe.UseShellExecute=$false;$probe.CreateNoWindow=$true;$probe.RedirectStandardOutput=$true
   foreach ($key in @('NODE_OPTIONS','NODE_PATH','NODE_CHANNEL_FD','NODE_UNIQUE_ID','ARS_RUNTIME_ROOT')) {$probe.EnvironmentVariables.Remove($key)}
   $observer=[Diagnostics.Process]::Start($probe)
   if (-not $observer) {throw 'Release observation unavailable.'}
   try {
    $raw=$observer.StandardOutput.ReadToEndAsync()
    if (-not $observer.WaitForExit(30000)) {throw 'Release observation timed out.'}
    $output=$raw.GetAwaiter().GetResult()
    if ($observer.ExitCode -ne 0 -or $output.Length -gt 65536) {throw 'Release observation failed.'}
   } finally {$observer.Dispose()}
   $selected=$output|ConvertFrom-Json
   if ($selected.managed -isnot [bool] -or -not $selected.managed -or $selected.project -ine $bridgeProject -or $selected.runtime -ine $runtime -or $selected.project -ine $receipt.release.project -or $selected.version -cne $receipt.release.version -or $selected.serverDigest -cne $receipt.release.serverDigest -or (Get-FileHash -LiteralPath $receiptPath -Algorithm SHA256).Hash -cne $receiptDigest) {throw 'Operational release selection differs.'}
   $candidateEntry=Join-Path $selected.project 'scripts\windows-maintenance-center.ps1'
   Assert-ArsPlainPath $candidateEntry
   $presentationProof=@{}
   foreach ($name in @('windows-maintenance-center.ps1','windows-setup-ui.ps1','windows-maintenance-viewport.ps1','windows-fresh-permanent-runtime.ps1','windows-runtime-paths.ps1','windows-setup-destination.ps1','show-windows-installed-update.ps1')) {
    $file=Join-Path (Join-Path $selected.project 'scripts') $name
    Assert-ArsPlainPath $file
    $presentationProof[$name]=(Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash
   }
   # The independent original reviewer authenticates the candidate, including
   # its signed source, prepared build and exact authorized digest.
   . (Join-Path $original 'scripts\windows-installed-release-review.ps1')
   $review=Get-ArsInstalledReleaseReview $selected.project $selected.version 'candidate' $state
   if ($review.schema -ne 1 -or $review.activationAllowed -isnot [bool] -or $review.activationAllowed -or $review.provenance -cne 'signed-source-and-local-build' -or $review.project -ine $selected.project -or $review.version -cne $selected.version -or $review.digest -cne $receipt.release.digest -or $review.serverDigest -cne $selected.serverDigest) {throw 'Updated toolkit provenance differs.'}
   foreach ($name in $presentationProof.Keys) {
    $file=Join-Path (Join-Path $selected.project 'scripts') $name
    Assert-ArsPlainPath $file
    if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -cne $presentationProof[$name]) {throw 'Maintenance entry changed during review.'}
   }
   $candidateText=Get-Content -LiteralPath $candidateEntry -Raw
   if (-not $candidateText.Contains('# Compatibility contract v1: newer presentation, original registered operations.') -or -not $candidateText.Contains("param([string]`$RegisteredOriginalProject='')")) {throw 'Updated toolkit compatibility unavailable.'}
   if ((Get-FileHash -LiteralPath $receiptPath -Algorithm SHA256).Hash -cne $receiptDigest -or (Get-FileHash -LiteralPath $registration -Algorithm SHA256).Hash -cne $registrationDigest -or (Get-ArsRegisteredPermanentRuntime $original $state) -ine $runtime) {throw 'Maintenance binding changed.'}
   # Re-observe terminal release selection after the potentially long review.
   $observer=[Diagnostics.Process]::Start($probe)
   if (-not $observer) {throw 'Release observation unavailable.'}
   try {
    $raw=$observer.StandardOutput.ReadToEndAsync()
    if (-not $observer.WaitForExit(30000)) {throw 'Release observation timed out.'}
    $output=$raw.GetAwaiter().GetResult()
    if ($observer.ExitCode -ne 0 -or $output.Length -gt 65536) {throw 'Release observation failed.'}
   } finally {$observer.Dispose()}
   $again=$output|ConvertFrom-Json
   if ($again.managed -ne $true -or $again.project -ine $selected.project -or $again.runtime -ine $runtime -or $again.version -cne $selected.version -or $again.serverDigest -cne $selected.serverDigest -or (Get-FileHash -LiteralPath $receiptPath -Algorithm SHA256).Hash -cne $receiptDigest) {throw 'Release changed before maintenance launch.'}
   foreach ($name in $presentationProof.Keys) {
    $file=Join-Path (Join-Path $selected.project 'scripts') $name
    Assert-ArsPlainPath $file
    if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -cne $presentationProof[$name]) {throw 'Maintenance entry changed before launch.'}
   }
   $launchEntry=$candidateEntry
   $launchArguments=' -RegisteredOriginalProject "'+$original+'"'
  } catch {
   # A missing, incompatible, interrupted or unverifiable selected toolkit
   # must never prevent access to the independently verified original.
   if ($InstallPreparedVersion) {throw 'Prepared update presentation could not be verified.'}
   $label.Text='Using the original protected Maintenance Center.'
   $form.Refresh()
  }
 }
 # No selected-release or recovery markers are removed.
 if ((Get-FileHash -LiteralPath $registration -Algorithm SHA256).Hash -cne $registrationDigest -or (Get-ArsRegisteredPermanentRuntime $original $state) -ine $runtime -or (Get-FileHash -LiteralPath $entry -Algorithm SHA256).Hash -ine $entryProof.Value.sha256) {throw 'Original maintenance binding changed.'}
 if ($InstallPreparedVersion) {
  # Reuse the verified original/selected graphical installer, not a new
  # activation path. The signed offer and operator confirmation are repeated.
  $updateEntry=Join-Path (Split-Path -Parent $launchEntry) 'show-windows-installed-update.ps1'
  Assert-ArsPlainPath $updateEntry
  if ($bridgeProject -ieq $original) {
   $proof=$manifest.PSObject.Properties['scripts/show-windows-installed-update.ps1']
   if (-not $proof -or $proof.Value.sha256 -notmatch '^[a-fA-F0-9]{64}$' -or (Get-FileHash -LiteralPath $updateEntry -Algorithm SHA256).Hash -ine $proof.Value.sha256) {throw 'Original update entry differs.'}
  } elseif ((Get-FileHash -LiteralPath $updateEntry -Algorithm SHA256).Hash -cne $presentationProof['show-windows-installed-update.ps1']) {throw 'Selected update entry differs.'}
  $launchEntry=$updateEntry
  $launchArguments+=' -ExpectedPreparedVersion '+$InstallPreparedVersion
 }
 $form.Close();$form.Dispose();$form=$null
 $exe=Join-Path ([Environment]::SystemDirectory) 'WindowsPowerShell\v1.0\powershell.exe'
 Assert-ArsPlainPath $exe
 $info=New-Object Diagnostics.ProcessStartInfo
 $info.FileName=$exe;$info.Arguments='-NoProfile -STA -WindowStyle Hidden -ExecutionPolicy Bypass -File "'+$launchEntry+'"'+$launchArguments
 $info.WorkingDirectory=$original;$info.UseShellExecute=$false;$info.CreateNoWindow=$true
 # The original toolkit independently resolves its registered runtime.
 $info.EnvironmentVariables.Remove('ARS_RUNTIME_ROOT')
 $info.EnvironmentVariables.Remove('NODE_OPTIONS')
 $info.EnvironmentVariables.Remove('NODE_PATH')
 $info.EnvironmentVariables.Remove('NODE_CHANNEL_FD')
 $info.EnvironmentVariables.Remove('NODE_UNIQUE_ID')
 $child=[Diagnostics.Process]::Start($info)
 if (-not $child) {throw 'Maintenance Center launch failed.'}
 $maintenanceStarted=$true
 try {
  $child.WaitForExit()
  if ($InstallPreparedVersion -and $child.ExitCode -eq 10) {exit 10}
  if ($child.ExitCode -ne 0) {throw 'Maintenance Center did not complete.'}
 } finally {$child.Dispose()}
} catch {
 if ($form) {$form.Close();$form.Dispose();$form=$null}
 $warning=if ($maintenanceStarted) {'Maintenance Center did not complete normally. If an update was requested, retain its evidence and contact RS Nextward support before retrying. Do not reinstall or reset the database.'} else {'The registered Maintenance Center could not be verified or opened. Contact RS Nextward support. Do not reinstall or reset the database. No update was requested.'}
 [void][Windows.Forms.MessageBox]::Show($warning,$title,'OK','Warning')
 if ($InstallPreparedVersion) {exit 1}
} finally {
 if ($form) {$form.Dispose()}
 if ($ownsWindow -and $windowMutex) {$windowMutex.ReleaseMutex()}
 if ($windowMutex) {$windowMutex.Dispose()}
}
