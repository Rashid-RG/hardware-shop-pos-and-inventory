# Read-only review by default. Resume only the two exact registered daily
# backup actions, after explicit operator approval. Never replace schedules.
param([switch]$Resume,[string]$Confirmation)
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
$state=Join-Path $env:LOCALAPPDATA 'RS Nextward\ARS Distributor'
$control=Join-Path $state 'desktop-control'
. (Join-Path $PSScriptRoot 'windows-fresh-permanent-runtime.ps1')
. (Join-Path $PSScriptRoot 'windows-installation-identity.ps1')
. (Join-Path $PSScriptRoot 'windows-desktop-registration.ps1')
$mutex=New-Object System.Threading.Mutex($false,'Local\ARSDistributorPOSLauncher')
$owned=$false
$names=[ordered]@{'ARS Daily PostgreSQL Backup'='backup-local.mjs';'ARS Hardware - Daily Drive Backup'='drive-backup.mjs'}
function Get-TaskReview {
 $result=@()
 $tasks=@(Get-ScheduledTask -ErrorAction Stop|Where-Object {$_.TaskName -in @($names.Keys)})
 foreach ($name in $names.Keys) {
  $matches=@($tasks|Where-Object {$_.TaskName -ceq $name})
  if ($matches.Count -eq 0) {continue}
  if ($matches.Count -ne 1 -or $matches[0].TaskPath -cne '\') {throw 'Ambiguous backup task registration.'}
  $task=$matches[0]
  $actions=@($task.Actions)
  $expected=Join-Path $root ('scripts\'+$names[$name])
  Assert-ArsPlainPath $expected
  if ($actions.Count -ne 1 -or $actions[0].Arguments -cne ('"'+$expected+'"') -or $actions[0].WorkingDirectory -ine $root -or $actions[0].Execute -ine $node) {throw 'Outdated or unrecognized backup action. Review the task manually; no replacement performed.'}
  if ($task.Principal.RunLevel -notin @('Limited','LeastPrivilege') -or $task.Principal.LogonType -notin @('Interactive','InteractiveToken')) {throw 'Unexpected scheduled task privileges or logon mode.'}
  $account=$task.Principal.UserId
  if ($account -match '^S-1-') {$taskSid=$account} else {
   $taskSid=(New-Object Security.Principal.NTAccount($account)).Translate([Security.Principal.SecurityIdentifier]).Value
  }
  if ($taskSid -cne $sid -or @($task.Triggers).Count -ne 1 -or $task.Triggers[0].CimClass.CimClassName -cne 'MSFT_TaskDailyTrigger' -or $task.Triggers[0].DaysInterval -ne 1 -or $task.Triggers[0].Enabled -ne $true) {throw 'Unexpected backup account or schedule.'}
  if ($task.State -eq 'Running') {throw 'Backup currently running.'}
  $result+= [pscustomobject]@{name=$name;path=$task.TaskPath;startBoundary=[string]$task.Triggers[0].StartBoundary;enabled=[bool]$task.Settings.Enabled;state=[string]$task.State;xml=(Export-ScheduledTask -TaskName $name -TaskPath $task.TaskPath)}
 }
 return $result
}
try {
 try {$owned=$mutex.WaitOne(0)} catch [System.Threading.AbandonedMutexException] {$owned=$true;throw 'Interrupted maintenance requires review.'}
 if (-not $owned) {throw 'Another maintenance operation is active.'}
 $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
 $node=(Get-Command node.exe -CommandType Application -ErrorAction Stop).Source
 Assert-ArsPlainPath $node
 $null=Review-ArsInstallationIdentity $root $state
 $null=Review-ArsDesktopRegistration $root $state ([Environment]::GetFolderPath('DesktopDirectory')) ([Environment]::GetFolderPath('Programs'))
 $runtime=Get-ArsRegisteredPermanentRuntime $root $state
 # No backup scheduling during maintenance, even if storage is registered.
 $verified=Get-ArsWindowsBackupRuntimeRoot $root
 if ($verified -ine $runtime) {throw 'Permanent backup mapping differs.'}
 foreach ($marker in @('maintenance.json','maintenance-shutdown.json','activation.json','installed-update-pending.json','runtime-switch-intent.json','runtime-switch-journal.json','runtime-active.json','repair-interrupted.json','switch-journal.json')) {
  if (Test-Path -LiteralPath (Join-Path $control $marker)) {throw 'Retained maintenance blocks schedule changes.'}
 }
 if (@(Get-ChildItem -LiteralPath (Join-Path $runtime 'backups') -Force|Where-Object {$_.Name -in @('.ars-local-backup.lock','.ars-drive-backup.lock','.ars-drive-recovery.lock')}).Count) {throw 'Existing backup incident requires review.'}
 # Check the actual script files against the original installed manifest
 # (above), and require the runtime-aware versions.
 foreach ($check in @(@('backup-local-postgres.ps1','Get-ArsWindowsBackupRuntimeRoot'),@('drive-backup.mjs','resolve-windows-backup-directory.ps1'),@('windows-runtime-paths.ps1','runtime-registration.json'))) {
  $source=Get-Content -LiteralPath (Join-Path $PSScriptRoot $check[0]) -Raw
  if (-not $source.Contains($check[1])) {throw 'Installed backup tools do not support permanent runtime.'}
 }
 $review=@(Get-TaskReview)
 if ($Resume) {
  if ($Confirmation -cne 'RESUME VERIFIED BACKUP SCHEDULES') {throw 'Explicit schedule resume approval required.'}
  # Retain original exported settings, including exact times and identities.
  # Do not register replacement tasks or invoke backup automatically.
  $history=Join-Path $state ('backup-schedule-resume-'+[guid]::NewGuid().ToString('N'))
  [void][IO.Directory]::CreateDirectory($history)
  foreach ($entry in $review) {
   $path=Join-Path $history ($names[$entry.name]+'.xml')
   $bytes=[Text.Encoding]::UTF8.GetBytes($entry.xml)
   $stream=[IO.File]::Open($path,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
   try {$stream.Write($bytes,0,$bytes.Length);$stream.Flush($true)} finally {$stream.Dispose()}
  }
  $again=@(Get-TaskReview)
  if (($again|ConvertTo-Json -Depth 5 -Compress) -cne ($review|ConvertTo-Json -Depth 5 -Compress)) {throw 'Schedule changed during review.'}
  foreach ($entry in $review) {
   if (-not $entry.enabled) {Enable-ScheduledTask -TaskName $entry.name -TaskPath $entry.path|Out-Null}
  }
  $after=@(Get-TaskReview)
  foreach ($entry in $review) {
   $current=@($after|Where-Object {$_.name -ceq $entry.name})
   if ($current.Count -ne 1 -or $current[0].enabled -ne $true -or $current[0].startBoundary -cne $entry.startBoundary) {throw 'Schedule resume could not be verified. Original XML retained.'}
  }
  $review=$after
 }
 [ordered]@{schema=1;runtimeVerified=$true;schedules=@($review|Select-Object name,startBoundary,enabled,state);resumeRequested=[bool]$Resume;backupExecuted=$false;activationAllowed=$false}|ConvertTo-Json -Depth 5
} finally {
 if ($owned) {$mutex.ReleaseMutex()}
 $mutex.Dispose()
}
