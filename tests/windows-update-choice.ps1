# Exercise only the two presentation functions. Never source the operational script.
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$path=Join-Path (Split-Path -Parent $PSScriptRoot) 'scripts/show-windows-installed-update.ps1'
$tokens=$null
$parseErrors=$null
$tree=[Management.Automation.Language.Parser]::ParseFile($path,[ref]$tokens,[ref]$parseErrors)
if ($parseErrors) {throw 'Invalid update script'}
foreach ($name in @('Show-ArsUpdateChoice','Test-ArsUpdateOutcome')) {
 $defs=@($tree.EndBlock.Statements | Where-Object {$_ -is [Management.Automation.Language.FunctionDefinitionAst] -and $_.Name -ceq $name})
 if ($defs.Count -ne 1) {throw "Missing function: $name"}
 . ([scriptblock]::Create($defs[0].Extent.Text))
}
foreach ($case in @('Later','Update now','Close')) {
 $script:problem='Timer did not run'
 $timer=New-Object Windows.Forms.Timer
 $timer.Interval=200
 $timer.Add_Tick({
  $timer.Stop()
  $form=[Windows.Forms.Application]::OpenForms[0]
  try {
   $panel=$form.Controls[0]
   $row=$panel.Controls[2]
   if ($panel.Controls[0].Text -notlike '*1.0.31*' -or $form.CancelButton.Text -cne 'Later' -or $row.Controls.Count -ne 2) {throw 'Unclear update dialog'}
   if ($case -eq 'Close') {$form.Close()} else {
    $button=@($row.Controls | Where-Object {$_.Text -ceq $case})
    if ($button.Count -ne 1 -or -not $button[0].Enabled) {throw 'Button unavailable'}
    $button[0].PerformClick()
   }
   $script:problem=$null
  } catch {$script:problem=$_.Exception.Message;$form.Close()}
 })
 try {
  $timer.Start()
  $approved=Show-ArsUpdateChoice '1.0.31' ($case -ne 'Close')
  if ($script:problem -or $approved -isnot [bool] -or $approved -ne ($case -eq 'Update now')) {throw "Dialog failed: $case $script:problem"}
 } finally {$timer.Dispose()}
}
$r=[pscustomobject]@{schema=1;type='result';mode='install';status='completed';version='1.0.31';operationalReady=$true}
$worker=[pscustomobject]@{exitCode=0;failure=$null;result=$r}
function Check-Result([bool]$expected) {
 if ((Test-ArsUpdateOutcome $worker '1.0.31' '1.0.30') -ne $expected) {throw 'Unexpected update outcome'}
}
Check-Result $true
$r.status='rolled-back'
Check-Result $false
$r.version='1.0.30'
Check-Result $true
$r.operationalReady='false'
Check-Result $false
$r.operationalReady=$true
$r.status='completed'
Check-Result $false
$r.version='1.0.31'
$worker.exitCode=1
Check-Result $false
$worker.exitCode=0
$worker.failure='failed'
Check-Result $false
