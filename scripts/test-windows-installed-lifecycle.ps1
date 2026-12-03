$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'windows-installed-lifecycle.ps1')
$root=Join-Path ([IO.Path]::GetTempPath()) ('ars-lifecycle-'+[guid]::NewGuid().ToString('N'))
try {
  $project=Join-Path $root 'project'
  $control=Join-Path $root 'control'
  [void][IO.Directory]::CreateDirectory($project)
  [void][IO.Directory]::CreateDirectory($control)
  [IO.File]::WriteAllText((Join-Path $project 'package.json'),'{"version":"1.2.3"}')
  $binding=Get-ArsInstalledLifecycleBinding $project $control
  if ($binding.version -cne '1.2.3') {throw 'Installed package binding failed.'}
  $rejected=$false
  try {$null=New-ArsInstalledLifecycle $project $control '1.2.4'} catch {$rejected=$true}
  if (-not $rejected) {throw 'Wrong installed version accepted.'}
  $hold=Join-Path $control 'maintenance.json'
  $done=Join-Path $control 'maintenance-shutdown.json'
  $record=@{schema=1;project=$project;pid=123;startedUtc='12345';requestedAt='2026-01-01T00:00:00.0000000+00:00';shutdownVerified=$false;activationApproved=$false}
  [IO.File]::WriteAllText($hold,($record|ConvertTo-Json))
  $rejected=$false
  try {Assert-ArsInstalledLifecycleStart $binding} catch {if ($_.Exception.Message -like '*Retained evidence*') {$rejected=$true}}
  if (-not $rejected) {throw 'Maintenance startup protection failed.'}
  $record.shutdownVerified=$true
  $record.completedAt='2026-01-01T00:01:00.0000000+00:00'
  $record.pid=124
  [IO.File]::WriteAllText($done,($record|ConvertTo-Json))
  $rejected=$false
  try {$null=Assert-ArsInstalledLifecycleStopped $binding} catch {if ($_.Exception.Message -like '*evidence mismatch*') {$rejected=$true}}
  if (-not $rejected) {throw 'Conflicting shutdown identity accepted.'}
  $record.pid=123
  [IO.File]::WriteAllText($done,($record|ConvertTo-Json))
  foreach ($change in @('requestedAt','completedAt')) {
    $original=$record[$change]
    $record[$change]='2025-01-01T00:00:00.0000000+00:00'
    [IO.File]::WriteAllText($done,($record|ConvertTo-Json))
    $rejected=$false
    try {$null=Assert-ArsInstalledLifecycleStopped $binding} catch {if ($_.Exception.Message -like '*evidence mismatch*') {$rejected=$true}}
    if (-not $rejected) {throw "Conflicting shutdown timestamp accepted: $change"}
    $record[$change]=$original
  }
  [IO.File]::WriteAllText($done,($record|ConvertTo-Json))
  # JSON coercion must never authorize shutdown evidence.
  foreach ($field in @('shutdownVerified','activationApproved','pid')) {
    $original=$record[$field]
    $record[$field]=[string]$original
    [IO.File]::WriteAllText($done,($record|ConvertTo-Json))
    $rejected=$false
    try {$null=Assert-ArsInstalledLifecycleStopped $binding} catch {if ($_.Exception.Message -like '*invalid field types*') {$rejected=$true}}
    if (-not $rejected) {throw "Coerced shutdown evidence accepted: $field"}
    $record[$field]=$original
  }
  [IO.File]::WriteAllText($done,($record|ConvertTo-Json))
  # Use a real, currently running process only as read-only identity evidence.
  $active=Get-Process -Id $PID
  $activeRecord=@{schema=1;project=$project;pid=$PID;startedUtc=$active.StartTime.ToUniversalTime().Ticks.ToString();requestedAt=$record.requestedAt;shutdownVerified=$false;activationApproved=$false}
  [IO.File]::WriteAllText($hold,($activeRecord|ConvertTo-Json))
  $activeRecord.shutdownVerified=$true
  $activeRecord.completedAt=$record.completedAt
  [IO.File]::WriteAllText($done,($activeRecord|ConvertTo-Json))
  $rejected=$false
  try {$null=Assert-ArsInstalledLifecycleStopped $binding} catch {if ($_.Exception.Message -like '*process still active*') {$rejected=$true}}
  if (-not $rejected) {throw 'Still-running process accepted as stopped.'}
  # Restore the original fixture and confirm that matching evidence is accepted.
  $record.shutdownVerified=$false
  $record.Remove('completedAt')
  [IO.File]::WriteAllText($hold,($record|ConvertTo-Json))
  $record.shutdownVerified=$true
  $record.completedAt='2026-01-01T00:01:00.0000000+00:00'
  [IO.File]::WriteAllText($done,($record|ConvertTo-Json))
  if ((Assert-ArsInstalledLifecycleStopped $binding) -ne $true) {throw 'Matching shutdown evidence rejected.'}
  [void][IO.Directory]::CreateDirectory((Join-Path $project 'dist'))
  [void][IO.Directory]::CreateDirectory((Join-Path $project 'scripts'))
  foreach ($name in @('.env.local','dist/server.cjs','dist/index.html','scripts/start-local.ps1')) {
    [IO.File]::WriteAllText((Join-Path $project $name),'disposable fixture')
  }
  $digest=Assert-ArsPreActivationCancellation $binding
  if ($digest -cnotmatch '^[A-F0-9]{64}:[A-F0-9]{64}$') {throw 'Ordinary maintenance cancellation evidence invalid.'}
  foreach ($name in @('activation.json','handoff-pending.json','runtime-switch-intent.json','runtime-switch-journal.json','runtime-migration-interrupted.json','repair-interrupted.json','runtime-switch-pending-test.json','journal-history-0001.json','handoff-stage-0001.json')) {
    $blocker=Join-Path $control $name
    [IO.File]::WriteAllText($blocker,'{}')
    $rejected=$false
    try {$null=Assert-ArsPreActivationCancellation $binding} catch {if ($_.Exception.Message -like '*Activation evidence*') {$rejected=$true}}
    if (-not $rejected) {throw "Unsafe cancellation accepted with $name"}
    [IO.File]::Delete($blocker)
  }
  # Simulate power loss after cancellation removed the verified shutdown proof.
  $archive=Join-Path $control ('cancelled-'+[guid]::NewGuid().ToString('N'))
  [void][IO.Directory]::CreateDirectory($archive)
  Copy-Item -LiteralPath $hold -Destination (Join-Path $archive 'maintenance.json')
  $archivedProof=Join-Path $archive 'maintenance-shutdown.json'
  Copy-Item -LiteralPath $done -Destination $archivedProof
  $receipt=[ordered]@{schema=1;project=$project;holdDigest=$digest.Split(':')[0];proofDigest=$digest.Split(':')[1];activationApproved=$false;databaseRestored=$false;releaseSwitched=$false}
  [IO.File]::WriteAllText((Join-Path $archive 'cancellation.json'),($receipt|ConvertTo-Json))
  [IO.File]::Delete($done)
  $review=Get-ArsCancellationProofRecovery $binding
  if ($review.digest -cne $digest) {throw 'Interrupted cancellation review mismatch.'}
  $rejected=$false
  try {$null=Restore-ArsCancellationProof $binding $review 'WRONG'} catch {$rejected=$true}
  if (-not $rejected -or (Test-Path -LiteralPath $done)) {throw 'Proof restored without consent.'}
  $rejected=$false
  [IO.File]::WriteAllText((Join-Path $control 'handoff-pending.json'),'{}')
  try {$null=Restore-ArsCancellationProof $binding $review 'RESTORE SHUTDOWN PROOF'} catch {$rejected=$true}
  if (-not $rejected -or (Test-Path -LiteralPath $done)) {throw 'Proof restored despite handoff evidence.'}
  [IO.File]::Delete((Join-Path $control 'handoff-pending.json'))
  $originalProof=[IO.File]::ReadAllBytes($archivedProof)
  [IO.File]::AppendAllText($archivedProof,' ')
  $rejected=$false
  try {$null=Restore-ArsCancellationProof $binding $review 'RESTORE SHUTDOWN PROOF'} catch {$rejected=$true}
  if (-not $rejected -or (Test-Path -LiteralPath $done)) {throw 'Changed archived proof accepted.'}
  [IO.File]::WriteAllBytes($archivedProof,$originalProof)
  if ((Restore-ArsCancellationProof $binding $review 'RESTORE SHUTDOWN PROOF') -ne $true) {throw 'Proof recovery failed.'}
  if ((Assert-ArsPreActivationCancellation $binding) -cne $digest -or -not (Test-Path -LiteralPath $hold) -or -not (Test-Path -LiteralPath $archivedProof)) {throw 'Recovery changed hold or archive.'}
  $rejected=$false
  try {Assert-ArsInstalledLifecycleStart $binding} catch {if ($_.Exception.Message -like '*Retained evidence*') {$rejected=$true}}
  if (-not $rejected) {throw 'Recovered proof authorized startup.'}
  [IO.File]::WriteAllText((Join-Path $control 'instance.json'),'{}')
  $rejected=$false
  try {$null=Assert-ArsInstalledLifecycleStopped $binding} catch {if ($_.Exception.Message -like '*Instance evidence*') {$rejected=$true}}
  if (-not $rejected) {throw 'Retained instance accepted.'}
} finally {if(Test-Path -LiteralPath $root){Remove-Item -LiteralPath $root -Recurse -Force}}
