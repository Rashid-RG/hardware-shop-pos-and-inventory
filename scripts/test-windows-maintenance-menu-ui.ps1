# Construct and display the actual normal and stopped maintenance menus in an isolated
# Windows PowerShell STA process. No operational entry or registered runtime is loaded.
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[Windows.Forms.Application]::EnableVisualStyles()
if ([Threading.Thread]::CurrentThread.GetApartmentState() -ne [Threading.ApartmentState]::STA) {throw 'STA required.'}
$root=Split-Path -Parent $PSScriptRoot
$title='ARS isolated maintenance menu smoke'
. (Join-Path $PSScriptRoot 'windows-setup-ui.ps1')
. (Join-Path $PSScriptRoot 'windows-maintenance-viewport.ps1')
$script:originalSetupForm=(Get-Command New-ArsSetupForm -CommandType Function).ScriptBlock
$script:smokeForm=$null
$script:smokeTimer=$null
$script:smokeResult=$null
$script:smokeFailure=$null
function Get-ArsMaintenanceSummary { 'POS is responding and the database reports ready. No repair is recommended by this check.' }
function New-ArsSetupForm([string]$heading) {
 $form=& $script:originalSetupForm $heading
 $script:smokeForm=$form
 $script:smokeTimer=New-Object Windows.Forms.Timer
 $script:smokeTimer.Interval=100
 $script:smokeTimer.Add_Tick({
  $script:smokeTimer.Stop()
  try {
   $tabs=@($script:smokeForm.Controls|Where-Object {$_ -is [Windows.Forms.TabControl]})
   if ($tabs.Count -ne 1 -or $tabs[0].TabPages.Count -ne 3) {throw 'Missing maintenance tabs.'}
   if ($tabs[0].TabPages[0].Text -cne 'Quick actions' -or $tabs[0].TabPages[1].Text -cne 'Advanced tools' -or $tabs[0].TabPages[2].Text -cne 'Diagnostics') {throw 'Unexpected maintenance tab labels.'}
   $tags=@($tabs[0].TabPages[0].Controls|Where-Object {$_ -is [Windows.Forms.Button]}|ForEach-Object {[string]$_.Tag})
   if ($tags.Count -ne 2 -or $tags[0] -cne $script:expectedTags[0] -or $tags[1] -cne $script:expectedTags[1]) {throw 'Quick action routing differs.'}
   $script:smokeResult=$true
  } catch {$script:smokeFailure=$_.Exception.Message}
  finally {$script:smokeForm.DialogResult=[Windows.Forms.DialogResult]::Cancel}
 })
 $script:smokeTimer.Start()
 return $form
}
$tokens=$null;$parseErrors=$null
$ast=[System.Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot 'windows-maintenance-center.ps1'),[ref]$tokens,[ref]$parseErrors)
if ($parseErrors.Count) {throw 'Maintenance script parse failed.'}
$functions=@($ast.FindAll({param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -ceq 'Show-ArsMaintenanceMenu'},$true))
if ($functions.Count -ne 1) {throw 'Expected exactly one maintenance menu function.'}
# Load only the actual menu function, never the top-level maintenance dispatcher.
. ([scriptblock]::Create($functions[0].Extent.Text))
$originalHome=$HOME
foreach ($stopped in @($false,$true)) {
 $script:expectedTags=if ($stopped) {@('backup','cancel-preparation')} else {@('update','database-recovery')}
 $script:smokeResult=$null;$script:smokeFailure=$null
 try {
  $result=Show-ArsMaintenanceMenu -Stopped:$stopped
  if ($script:smokeFailure) {throw $script:smokeFailure}
  if ($result -cne 'close' -or $script:smokeResult -ne $true -or $HOME -cne $originalHome) {throw 'Maintenance menu smoke did not complete safely.'}
 } finally {
  if ($script:smokeTimer) {$script:smokeTimer.Stop();$script:smokeTimer.Dispose();$script:smokeTimer=$null}
  if ($script:smokeForm) {$script:smokeForm.Dispose();$script:smokeForm=$null}
 }
}
Write-Host 'NORMAL AND STOPPED MAINTENANCE MENUS VERIFIED'
