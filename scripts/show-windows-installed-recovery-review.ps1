# Read-only installed-update recovery diagnosis for the original launcher.
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
$title='RS Nextward | ARS Distributors Update Recovery'
try {
 . (Join-Path $PSScriptRoot 'windows-setup-destination.ps1')
 $entry=Join-Path $PSScriptRoot 'installed-recovery-review-cli.mjs'
 Assert-ArsPlainPath $entry
 $node=(Resolve-ArsPlainNodeExecutable)
 Assert-ArsPlainPath $node
 $info=New-Object Diagnostics.ProcessStartInfo
 $info.FileName=$node
 $info.Arguments='"'+$entry+'"'
 $info.WorkingDirectory=Split-Path -Parent $PSScriptRoot
 $info.UseShellExecute=$false
 $info.CreateNoWindow=$true
 $info.RedirectStandardOutput=$true
 foreach ($key in @('NODE_OPTIONS','NODE_PATH','NODE_CHANNEL_FD','NODE_UNIQUE_ID')) {$info.EnvironmentVariables.Remove($key)}
 $child=[Diagnostics.Process]::Start($info)
 try {
  $raw=$child.StandardOutput.ReadToEndAsync()
  if (-not $child.WaitForExit(90000)) {throw 'Recovery review timed out. No termination requested.'}
  $output=$raw.GetAwaiter().GetResult()
  if ($child.ExitCode -ne 0 -or $output.Length -gt 65536) {throw 'Recovery review unavailable.'}
 } finally {$child.Dispose()}
 $report=$output|ConvertFrom-Json
 if ($report.schema -ne 1 -or $report.kind -cne 'installed-recovery-review' -or $report.recoveryAuthorized -isnot [bool] -or $report.recoveryAuthorized -or $report.activationAllowed -isnot [bool] -or $report.activationAllowed -or $report.operationalReady -isnot [bool] -or $report.operationalReady) {throw 'Invalid recovery review.'}
 $text=switch -CaseSensitive ($report.state) {
  'preparation-retry-review' {'Retained preparation can be reviewed for a fresh protected backup. Incomplete backup evidence will be retained.'}
  'preparation-interrupted' {'Update preparation was interrupted before a verified switch. Retain the original release and backup evidence.'}
  'protected-rollback-review' {'A pre-commit release switch was interrupted. Verify exact process exit, backup, release identities and database protection before rollback.'}
  'restart-closure-review' {'A terminal journal and restart receipt are retained. Verify the exact authorized release before completing closure.'}
  'published-restart-review' {'A restart receipt was published. Current operational readiness has not been verified.'}
  'manual-review' {'Recovery evidence requires RS Nextward support. Automatic restart and rollback are not authorized.'}
  'no-pending-update' {'No pending installed update was found. This is not a billing readiness check.'}
  default {throw 'Unknown recovery state.'}
 }
 if ($report.state -cin @('preparation-retry-review','protected-rollback-review','restart-closure-review') -and $report.id -cmatch '^[a-f0-9]{32}
} catch {
 [void][Windows.Forms.MessageBox]::Show('Installed update recovery review unavailable. Retain maintenance evidence and contact RS Nextward support.',$title,'OK','Warning')
}
) {
  # Present the diagnosis inside the existing approval, not a separate OK dialog.
  & (Join-Path $PSScriptRoot 'show-windows-installed-recovery.ps1') -RecoveryId $report.id -ReviewState $report.state
 } else {
  [void][Windows.Forms.MessageBox]::Show(($text+[Environment]::NewLine+[Environment]::NewLine+'Journal phase: '+$report.phase+[Environment]::NewLine+'No release, database or maintenance evidence was changed.'),$title,'OK','Information')
 }
} catch {
 [void][Windows.Forms.MessageBox]::Show('Installed update recovery review unavailable. Retain maintenance evidence and contact RS Nextward support.',$title,'OK','Warning')
}
